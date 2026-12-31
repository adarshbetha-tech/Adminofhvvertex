import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/server/db";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import * as orderRepo from "@/server/db/repositories/orderRepository";
import * as paymentRepo from "@/server/db/repositories/paymentRepository";
import * as refundRepo from "@/server/db/repositories/refundRepository";
import * as claimsRepo from "@/server/db/repositories/claimsRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as cashfreeClient from "@/server/payments/cashfreeClient";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";

describe("Admin Phase 2 Closure Parity (Timeout Safety, Monotonicity & Lock-First Guards)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm_p2" } as any,
      user: { id: "usr_adm_p2", email: "admin@hvvertex.in", role: "ADMIN" } as any,
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValue({
      id: "usr_adm_p2",
      email: "admin@hvvertex.in",
      role: "ADMIN",
      status: "ACTIVE",
    } as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces monotonic refund status transition rules (never downgrades terminal statuses to PENDING)", () => {
    expect(refundRepo.isRefundTransitionAllowed("REQUESTED", "PENDING")).toBe(true);
    expect(refundRepo.isRefundTransitionAllowed("REQUESTED", "SUCCESS")).toBe(true);
    expect(refundRepo.isRefundTransitionAllowed("PENDING", "SUCCESS")).toBe(true);
    expect(refundRepo.isRefundTransitionAllowed("PENDING", "FAILED")).toBe(true);
    expect(refundRepo.isRefundTransitionAllowed("PENDING", "CANCELLED")).toBe(true);

    expect(refundRepo.isRefundTransitionAllowed("SUCCESS", "PENDING")).toBe(false);
    expect(refundRepo.isRefundTransitionAllowed("SUCCESS", "FAILED")).toBe(false);
    expect(refundRepo.isRefundTransitionAllowed("FAILED", "PENDING")).toBe(false);
    expect(refundRepo.isRefundTransitionAllowed("FAILED", "SUCCESS")).toBe(false);
    expect(refundRepo.isRefundTransitionAllowed("CANCELLED", "PENDING")).toBe(false);
  });

  it("keeps Cashfree refund PENDING (never marks FAILED) on gateway timeout across cancellations, damage-claims, and refunds approve", async () => {
    const mockTxClient = (orderRow: any) => ({
      query: vi.fn(async (sql: string) => {
        if (/FROM orders .* FOR UPDATE/i.test(sql)) {
          return { rowCount: 1, rows: [orderRow] };
        }
        if (/FROM order_items WHERE id = \$1/i.test(sql)) {
          return { rowCount: 1, rows: [{ quantity: 5 }] };
        }
        if (/COALESCE\(SUM\(quantity\), 0\)/i.test(sql)) {
          return { rowCount: 1, rows: [{ total_qty: 1 }] };
        }
        return { rowCount: 0, rows: [] };
      }),
    });

    // 1. Cancellation approval timeout -> 504 + status='PENDING'
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) =>
      fn(
        mockTxClient({
          id: "ord_to_c",
          order_status: "CONFIRMED",
          payment_status: "PAID",
          payment_method: "CASHFREE",
          total_amount: 450,
        }),
      ),
    );
    vi.spyOn(claimsRepo, "findCancellationById").mockResolvedValueOnce({
      id: "cnc_to_c",
      orderId: "ord_to_c",
      reason: "Customer request",
      status: "PENDING",
    } as any);
    vi.spyOn(orderRepo, "findOrderById").mockResolvedValueOnce({
      order: {
        id: "ord_to_c",
        orderStatus: "CONFIRMED",
        paymentStatus: "PAID",
        paymentMethod: "CASHFREE",
        totalAmount: 450,
      } as any,
    });
    vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValue({
      id: "pay_to_c",
      cfOrderId: "CF-TO-C",
      method: "CASHFREE",
      gatewayName: "CASHFREE",
    } as any);
    vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValue(450);
    vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValue(0);
    vi.spyOn(refundRepo, "findRefundByIdempotencyKey").mockResolvedValueOnce(null);
    vi.spyOn(refundRepo, "createRefundRecord").mockResolvedValueOnce({
      id: "rfnd_to_c",
      orderId: "ord_to_c",
      amount: 450,
      status: "PENDING",
    } as any);
    const updCancelRefSpy = vi
      .spyOn(refundRepo, "updateRefundStatus")
      .mockResolvedValue({ id: "rfnd_to_c", status: "PENDING" } as any);
    vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
      success: false,
      timedOut: true,
      error: "Gateway read timeout",
    });

    const cancelTimeoutRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/cancellations/cnc_to_c/approve", {
        method: "POST",
      }),
    );
    expect(cancelTimeoutRes?.status).toBe(504);
    expect(await cancelTimeoutRes!.json()).toMatchObject({ timedOut: true, refundFailed: false });
    expect(updCancelRefSpy).toHaveBeenCalledWith(
      "rfnd_to_c",
      expect.objectContaining({ status: "PENDING" }),
      expect.anything(),
    );

    // 2. Damage claim REFUND_EXCEPTION timeout -> 504 + status='PENDING'
    vi.spyOn(claimsRepo, "findDamageClaimById").mockResolvedValueOnce({
      id: "clm_to_1",
      orderId: "ord_to_c",
      orderItemId: "oi_to_1",
      quantity: 1,
      status: "PENDING",
    } as any);
    vi.spyOn(orderRepo, "findOrderById").mockResolvedValueOnce({
      order: { id: "ord_to_c", paymentMethod: "CASHFREE", totalAmount: 450, items: [] } as any,
    });
    vi.spyOn(refundRepo, "findRefundByIdempotencyKey").mockResolvedValueOnce(null);
    vi.spyOn(refundRepo, "createRefundRecord").mockResolvedValueOnce({
      id: "rfnd_to_clm",
      orderId: "ord_to_c",
      amount: 200,
      status: "PENDING",
    } as any);
    const updClaimRefSpy = vi
      .spyOn(refundRepo, "updateRefundStatus")
      .mockResolvedValue({ id: "rfnd_to_clm", status: "PENDING" } as any);
    const claimUpdateSpy = vi.spyOn(claimsRepo, "updateDamageClaimStatus");
    vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
      success: false,
      timedOut: true,
      error: "Gateway read timeout",
    });

    const claimTimeoutRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/damage-claims/clm_to_1/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolutionType: "REFUND_EXCEPTION", refundAmount: 200 }),
      }),
    );
    expect(claimTimeoutRes?.status).toBe(504);
    expect(await claimTimeoutRes!.json()).toMatchObject({ timedOut: true, refundFailed: false });
    expect(updClaimRefSpy).toHaveBeenCalledWith(
      "rfnd_to_clm",
      expect.objectContaining({ status: "PENDING" }),
      expect.anything(),
    );
    expect(claimUpdateSpy).not.toHaveBeenCalled();

    // 3. Standalone refund approval timeout -> 504 + status='PENDING'
    vi.spyOn(refundRepo, "findRefundById").mockResolvedValue({
      id: "rfnd_to_std",
      orderId: "ord_to_c",
      amount: 250,
      status: "REQUESTED",
      reason: "Partial refund",
    } as any);
    const updStdRefSpy = vi
      .spyOn(refundRepo, "updateRefundStatus")
      .mockResolvedValue({ id: "rfnd_to_std", status: "PENDING" } as any);
    vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
      success: false,
      timedOut: true,
      error: "Gateway read timeout",
    });

    const stdTimeoutRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/refunds/rfnd_to_std/approve", {
        method: "POST",
      }),
    );
    expect(stdTimeoutRes?.status).toBe(504);
    expect(await stdTimeoutRes!.json()).toMatchObject({ timedOut: true, refundFailed: false });
    expect(updStdRefSpy).toHaveBeenLastCalledWith(
      "rfnd_to_std",
      expect.objectContaining({ status: "PENDING" }),
      expect.anything(),
    );
  });
});
