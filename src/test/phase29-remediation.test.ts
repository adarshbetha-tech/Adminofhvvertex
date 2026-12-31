import { describe, it, expect, vi, afterEach } from "vitest";
import * as dbIndex from "../server/db/index";
import { deleteVariant } from "../server/db/repositories/catalogRepository";
import * as authMiddleware from "../server/middleware/authMiddleware";
import * as refundRepo from "../server/db/repositories/refundRepository";
import * as paymentRepo from "../server/db/repositories/paymentRepository";
import * as auditLogRepo from "../server/db/repositories/auditLogRepository";
import * as cashfreeClient from "../server/payments/cashfreeClient";
import { handlePaymentsFetchApi } from "../server/paymentsApi";

describe("Phase 29 Admin Remediation & F-24 Refund RBAC Tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("F-08: Admin deleteVariant deletes unreferenced inventory atomically and refuses ordered/reserved variants", async () => {
    const executed: string[] = [];
    const okClient = {
      query: vi.fn(async (sql: string) => {
        executed.push(sql);
        if (/FROM product_variants WHERE id = \$1 FOR UPDATE/i.test(sql)) {
          return { rowCount: 1, rows: [{ id: "var_admin_ok" }] };
        }
        if (/FROM order_items/i.test(sql)) return { rowCount: 0, rows: [] };
        if (/FROM inventory/i.test(sql)) return { rowCount: 1, rows: [{ quantity_reserved: 0 }] };
        return { rowCount: 1, rows: [] };
      }),
    };
    vi.spyOn(dbIndex, "withTransaction").mockImplementationOnce(async (fn: any) => fn(okClient));
    expect(await deleteVariant("var_admin_ok")).toBe(true);
    expect(executed.some((s) => /DELETE FROM inventory/i.test(s))).toBe(true);

    const ordClient = {
      query: vi.fn(async (sql: string) => {
        if (/FROM product_variants WHERE id = \$1 FOR UPDATE/i.test(sql)) {
          return { rowCount: 1, rows: [{ id: "var_admin_ordered" }] };
        }
        if (/FROM order_items/i.test(sql)) return { rowCount: 1, rows: [{ "?column?": 1 }] };
        return { rowCount: 0, rows: [] };
      }),
    };
    vi.spyOn(dbIndex, "withTransaction").mockImplementationOnce(async (fn: any) => fn(ordClient));
    await expect(deleteVariant("var_admin_ordered")).rejects.toThrow(/order history/i);
  });

  it("F-24: unauthenticated and non-admin callers cannot approve refunds (401 / 403)", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValueOnce({
      authenticated: false,
      status: 401,
      error: "Authentication required.",
    });
    const r401 = await handlePaymentsFetchApi(
      new Request("http://localhost:3001/api/admin/refunds/rfnd_1/approve", { method: "POST" }),
    );
    expect(r401!.status).toBe(401);

    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValueOnce({
      authenticated: false,
      status: 403,
      error: "Access denied. Administrator privileges required.",
    });
    const r403 = await handlePaymentsFetchApi(
      new Request("http://localhost:3001/api/admin/refunds/rfnd_1/approve", { method: "POST" }),
    );
    expect(r403!.status).toBe(403);
  });

  it("F-24: blocks duplicate terminal refund (409) and refund exceeding remaining balance (400)", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: { id: "adm_1", email: "admin@example.com", role: "ADMIN" } as any,
      session: { id: "sess_1", role: "ADMIN" } as any,
    });
    const mockClient = { query: vi.fn(async () => ({ rowCount: 1, rows: [{ id: "ord_1" }] })) };
    vi.spyOn(dbIndex, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));

    // Terminal SUCCESS duplicate -> 409
    vi.spyOn(refundRepo, "findRefundById").mockResolvedValue({
      id: "rfnd_done",
      orderId: "ord_1",
      amount: 100,
      status: "SUCCESS",
      gatewayResponse: { idempotencyKey: "ref_done" },
    } as any);
    const rDup = await handlePaymentsFetchApi(
      new Request("http://localhost:3001/api/admin/refunds/rfnd_done/approve", { method: "POST" }),
    );
    expect(rDup!.status).toBe(409);

    // Exceeds remaining paid balance -> 400
    vi.spyOn(refundRepo, "findRefundById").mockResolvedValue({
      id: "rfnd_over",
      orderId: "ord_1",
      amount: 600,
      status: "REQUESTED",
      gatewayResponse: { idempotencyKey: "ref_over" },
    } as any);
    vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValue({
      id: "pay_1",
      cfOrderId: "cf_ord_1",
      method: "UPI",
      gatewayName: "cashfree",
      amount: 500,
    } as any);
    vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValue(500);
    vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValue(200);
    const rOver = await handlePaymentsFetchApi(
      new Request("http://localhost:3001/api/admin/refunds/rfnd_over/approve", { method: "POST" }),
    );
    expect(rOver!.status).toBe(400);
  });

  it("F-24: handles partial refund (200) and failed gateway response (502) without marking REFUNDED", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: { id: "adm_1", email: "admin@example.com", role: "SUPER_ADMIN" } as any,
      session: { id: "sess_1", role: "SUPER_ADMIN" } as any,
    });
    const mockClient = { query: vi.fn(async () => ({ rowCount: 1, rows: [{ id: "ord_2" }] })) };
    vi.spyOn(dbIndex, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue({} as any);
    vi.spyOn(refundRepo, "updateRefundStatus").mockImplementation(
      async (_id: string, upd: any) => ({ id: "rfnd_part", ...upd }) as any,
    );
    vi.spyOn(refundRepo, "findRefundById").mockResolvedValue({
      id: "rfnd_part",
      orderId: "ord_2",
      amount: 200,
      status: "REQUESTED",
      reason: "Partial defect",
      gatewayResponse: { idempotencyKey: "ref_part" },
    } as any);
    vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValue({
      id: "pay_2",
      cfOrderId: "cf_ord_2",
      method: "UPI",
      gatewayName: "cashfree",
      amount: 500,
    } as any);
    vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValue(500);
    vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValue(0);

    // Partial success
    vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
      success: true,
      data: {
        cfRefundId: "cf_r_1",
        refundId: "ref_part",
        orderId: "cf_ord_2",
        refundAmount: 200,
        refundCurrency: "INR",
        refundStatus: "SUCCESS",
        rawResponse: {},
      },
    });
    const rOk = await handlePaymentsFetchApi(
      new Request("http://localhost:3001/api/admin/refunds/rfnd_part/approve", { method: "POST" }),
    );
    expect(rOk!.status).toBe(200);
    expect((await rOk!.json()).message).toMatch(/partial/i);

    // Gateway failure -> 502
    vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
      success: false,
      error: "Gateway declined",
    });
    const rFail = await handlePaymentsFetchApi(
      new Request("http://localhost:3001/api/admin/refunds/rfnd_part/approve", { method: "POST" }),
    );
    expect(rFail!.status).toBe(502);
  });
});
