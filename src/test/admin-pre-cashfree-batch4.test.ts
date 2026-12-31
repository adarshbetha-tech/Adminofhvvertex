import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as dbModule from "@/server/db";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import * as paymentRepo from "@/server/db/repositories/paymentRepository";
import * as refundRepo from "@/server/db/repositories/refundRepository";
import * as claimsRepo from "@/server/db/repositories/claimsRepository";
import * as orderRepo from "@/server/db/repositories/orderRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as otpRepo from "@/server/db/repositories/otpRepository";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as inventoryRepo from "@/server/db/repositories/inventoryRepository";
import * as couponRepo from "@/server/db/repositories/couponRepository";
import * as cashfreeClient from "@/server/payments/cashfreeClient";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";
import { handleAdminModulesFetchApi } from "@/server/adminModulesApi";
import { handleInventoryFetchApi } from "@/server/inventoryApi";
import { handleVerify2Fa } from "@/server/authServerApi";
import { sha256 } from "@/server/crypto";

describe("Pre-Cashfree Phase 4 & 6 Admin Payment, Refund, Auth & Hardening Remediation", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function mockAdmin() {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm_1", role: "ADMIN" } as any,
      user: { id: "usr_adm_1", email: "admin@hvvertex.in", role: "ADMIN" } as any,
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValue({
      id: "usr_adm_1",
      email: "admin@hvvertex.in",
      role: "ADMIN",
    } as any);
  }

  describe("1. Cashfree HTTP AbortController timeouts", () => {
    it("aborts slow Admin Cashfree lookup/refund HTTP requests with timedOut=true", async () => {
      process.env["CF_LIVE_TEST"] = "true";
      process.env["CASHFREE_ENV"] = "production";
      process.env["CASHFREE_PROD_CLIENT_ID"] = "prod_adm_id";
      process.env["CASHFREE_PROD_CLIENT_SECRET"] = "cfsk_ma_prod_secret_adm";

      globalThis.fetch = vi.fn((_url: any, init: any) => {
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        return Promise.reject(Object.assign(new Error("timed out"), { name: "TimeoutError" }));
      }) as any;

      const payLookup = await cashfreeClient.getCashfreeOrderPayments("CF-ORD-99");
      expect(payLookup.success).toBe(false);
      expect(payLookup.timedOut).toBe(true);
      expect(payLookup.error).not.toContain("cfsk_ma_prod_secret_adm");

      const refRes = await cashfreeClient.createCashfreeRefund({
        orderId: "CF-ORD-99",
        refundId: "ref_adm_to",
        refundAmount: 100,
      });
      expect(refRes.success).toBe(false);
      expect(refRes.timedOut).toBe(true);
    });
  });

  describe("2. Gateway-backed Reconciliation (POST /api/admin/payments/:id/reconcile)", () => {
    it("rejects offline settlement override on Cashfree payments, checks gateway on RETRY_RECONCILIATION, and sends payment attempt ID from UI", async () => {
      mockAdmin();
      vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockResolvedValue({
        id: "pay_cf_1",
        paymentId: "pay_cf_1",
        orderId: "ord_cf_1",
        cfOrderId: "CF-ORD-1",
        paymentMethod: "CASHFREE",
        gateway: "Cashfree",
        paymentStatus: "PENDING",
        amount: 499,
        currency: "INR",
      } as any);

      let currentPaymentStatus = "PENDING";
      let currentOrderPaymentStatus = "PENDING";
      const executedSql: string[] = [];
      const fakeClient = {
        query: vi.fn(async (sql: string, params: any[] = []) => {
          executedSql.push(sql);
          if (/FROM orders WHERE id = \$1 FOR UPDATE/i.test(sql)) {
            return {
              rowCount: 1,
              rows: [
                {
                  id: "ord_cf_1",
                  order_status: "PENDING",
                  payment_status: currentOrderPaymentStatus,
                  total_amount: 499,
                  order_number: "ORD-1",
                  customer_id: null,
                  customer_email: "c@example.com",
                  coupon_code: null,
                  discount_amount: 0,
                  payment_method: "CASHFREE",
                  cf_order_id: "CF-ORD-1",
                  transaction_reference: null,
                },
              ],
            };
          }
          if (/FROM payments WHERE order_id = \$1 ORDER BY id ASC FOR UPDATE/i.test(sql)) {
            return {
              rowCount: 1,
              rows: [
                {
                  id: "pay_cf_1",
                  order_id: "ord_cf_1",
                  customer_id: null,
                  method: "CASHFREE",
                  amount: 499,
                  status: currentPaymentStatus,
                  transaction_ref: null,
                  cf_order_id: "CF-ORD-1",
                  cf_payment_id: null,
                  currency: "INR",
                  gateway_name: "CASHFREE",
                  environment: "sandbox",
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (/SELECT id, order_id FROM payments WHERE cf_payment_id/i.test(sql)) {
            return { rowCount: 0, rows: [] };
          }
          if (/UPDATE payments SET/i.test(sql)) {
            if (/status = 'PAID'/i.test(sql)) {
              currentPaymentStatus = "PAID";
              return {
                rowCount: 1,
                rows: [
                  {
                    id: "pay_cf_1",
                    order_id: "ord_cf_1",
                    method: "CASHFREE",
                    amount: 499,
                    status: "PAID",
                    transaction_ref: params[1],
                    cf_order_id: "CF-ORD-1",
                    cf_payment_id: params[0],
                    currency: "INR",
                    gateway_name: "CASHFREE",
                    environment: "sandbox",
                    created_at: new Date(),
                    updated_at: new Date(),
                  },
                ],
              };
            }
            currentPaymentStatus = String(params[0] || "FAILED");
            return {
              rowCount: 1,
              rows: [
                {
                  id: "pay_cf_1",
                  order_id: "ord_cf_1",
                  method: "CASHFREE",
                  amount: 499,
                  status: currentPaymentStatus,
                  currency: "INR",
                  gateway_name: "CASHFREE",
                  environment: "sandbox",
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (/UPDATE orders SET/i.test(sql)) {
            if (/payment_status = 'PAID'/i.test(sql)) {
              currentOrderPaymentStatus = "PAID";
            } else if (params.length >= 3) {
              currentOrderPaymentStatus = String(params[0] || currentOrderPaymentStatus);
            }
            return { rowCount: 1, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        }),
      } as any;
      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));

      const offlineOverrideRes = await handlePaymentsFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/payments/pay_cf_1/reconcile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "VERIFY_OFFLINE_SETTLEMENT",
            notes: "Manual override attempt",
          }),
        }),
      );
      expect(offlineOverrideRes?.status).toBe(400);

      // Mismatched amount from gateway is rejected 409 and records forensic evidence
      vi.spyOn(cashfreeClient, "getCashfreeOrderPayments").mockResolvedValueOnce({
        success: true,
        payments: [
          {
            cfPaymentId: "cf_p_mismatch",
            orderId: "CF-ORD-1",
            paymentAmount: 100,
            paymentCurrency: "INR",
            paymentStatus: "SUCCESS",
            paymentMethod: "UPI",
            rawResponse: {},
          },
        ],
      });
      const mismatchRes = await handlePaymentsFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/payments/pay_cf_1/reconcile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "RETRY_RECONCILIATION", notes: "Verify with Cashfree" }),
        }),
      );
      expect(mismatchRes?.status).toBe(409);
      expect(currentPaymentStatus).toBe("FAILED");
      expect(currentOrderPaymentStatus).toBe("FAILED");

      // Matching verified gateway payment reconciles transactionally to PAID via capturePaymentWithRowLock
      executedSql.length = 0;
      vi.spyOn(cashfreeClient, "getCashfreeOrderPayments").mockResolvedValueOnce({
        success: true,
        payments: [
          {
            cfPaymentId: "cf_p_valid",
            orderId: "CF-ORD-1",
            paymentAmount: 499,
            paymentCurrency: "INR",
            paymentStatus: "SUCCESS",
            paymentMethod: "UPI",
            bankReference: "UTR777",
            rawResponse: { verified: true },
          },
        ],
      });

      const okRes = await handlePaymentsFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/payments/pay_cf_1/reconcile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "RETRY_RECONCILIATION", notes: "Gateway verified" }),
        }),
      );
      expect(okRes?.status).toBe(200);
      expect(currentPaymentStatus).toBe("PAID");
      expect(currentOrderPaymentStatus).toBe("PAID");
      const ordLockIdx = executedSql.findIndex((s) =>
        /FROM orders WHERE id = \$1 FOR UPDATE/i.test(s),
      );
      const payLockIdx = executedSql.findIndex((s) =>
        /FROM payments WHERE order_id = \$1 ORDER BY id ASC FOR UPDATE/i.test(s),
      );
      expect(ordLockIdx).toBeGreaterThanOrEqual(0);
      expect(payLockIdx).toBeGreaterThan(ordLockIdx);

      // Payments.tsx must pass selectedPayment.id before selectedPayment.orderId
      const paymentsPageSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/admin/pages/Payments.tsx"),
        "utf8",
      );
      expect(paymentsPageSrc).toContain("selectedPayment.id || selectedPayment.orderId");
    });
  });

  describe("3. Refund Approval Validation & Gateway Status Mapping", () => {
    it("blocks refunds without paid balance, accurately rejects FAILED/CANCELLED gateway statuses, and marks full vs partial refunds cleanly", async () => {
      mockAdmin();
      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) =>
        fn({ query: vi.fn().mockResolvedValue({ rowCount: 0, rows: [] }) }),
      );

      // Over-balance refund blocked
      vi.spyOn(refundRepo, "findRefundById").mockResolvedValueOnce({
        id: "rf_over",
        orderId: "ord_1",
        amount: 600,
        status: "REQUESTED",
        reason: "Partial",
      } as any);
      vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValueOnce({
        id: "pay_1",
        cfOrderId: "CF-1",
        method: "CASHFREE",
        gatewayName: "CASHFREE",
      } as any);
      vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValueOnce(500);
      vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValueOnce(600);

      const overRes = await handlePaymentsFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/refunds/rf_over/approve", {
          method: "POST",
        }),
      );
      expect(overRes?.status).toBe(400);

      // Gateway CANCELLED status must NOT coerce to PENDING
      vi.spyOn(refundRepo, "findRefundById").mockResolvedValueOnce({
        id: "rf_canc",
        orderId: "ord_1",
        amount: 200,
        status: "REQUESTED",
        reason: "Defect",
      } as any);
      vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValueOnce({
        id: "pay_1",
        cfOrderId: "CF-1",
        method: "CASHFREE",
        gatewayName: "CASHFREE",
      } as any);
      vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValueOnce(500);
      vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValueOnce(200);
      vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
        success: true,
        data: {
          cfRefundId: "cf_ref_c",
          refundId: "ref_rf_canc",
          orderId: "CF-1",
          refundAmount: 200,
          refundCurrency: "INR",
          refundStatus: "CANCELLED",
          rawResponse: {},
        },
      });
      const updRefundSpy = vi.spyOn(refundRepo, "updateRefundStatus").mockResolvedValue({
        id: "rf_canc",
        status: "CANCELLED",
      } as any);

      const cancRes = await handlePaymentsFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/refunds/rf_canc/approve", {
          method: "POST",
        }),
      );
      expect(cancRes?.status).toBe(502);
      expect(updRefundSpy).toHaveBeenCalledWith(
        "rf_canc",
        expect.objectContaining({ status: "CANCELLED" }),
        expect.anything(),
      );

      // Partial refund SUCCESS does NOT set orders.payment_status = REFUNDED
      vi.spyOn(refundRepo, "findRefundById").mockResolvedValueOnce({
        id: "rf_part",
        orderId: "ord_1",
        amount: 200,
        status: "REQUESTED",
        reason: "Partial refund",
      } as any);
      vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValueOnce({
        id: "pay_1",
        cfOrderId: "CF-1",
        method: "CASHFREE",
        gatewayName: "CASHFREE",
      } as any);
      vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValueOnce(500);
      vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValueOnce(200);
      vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
        success: true,
        data: {
          cfRefundId: "cf_ref_part",
          refundId: "ref_rf_part",
          orderId: "CF-1",
          refundAmount: 200,
          refundCurrency: "INR",
          refundStatus: "SUCCESS",
          rawResponse: {},
        },
      });
      vi.spyOn(refundRepo, "updateRefundStatus").mockResolvedValue({
        id: "rf_part",
        status: "SUCCESS",
      } as any);
      const ordSpy = vi.spyOn(orderRepo, "updateOrderStatusInDb");

      const partRes = await handlePaymentsFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/refunds/rf_part/approve", {
          method: "POST",
        }),
      );
      expect(partRes?.status).toBe(200);
      expect(ordSpy).not.toHaveBeenCalled();
    });
  });

  describe("4. Damage Claim & Cancellation Refunds", () => {
    it("routes online UPI/CARD damage-claim refunds through Cashfree and cancels paid online orders only after gateway refund succeeds", async () => {
      mockAdmin();
      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) =>
        fn({
          query: vi.fn(async (sql: string) => {
            if (/FROM orders .* FOR UPDATE/i.test(sql)) {
              return {
                rowCount: 1,
                rows: [
                  {
                    id: "ord_paid_1",
                    order_status: "CONFIRMED",
                    payment_status: "PAID",
                    payment_method: "CASHFREE",
                    total_amount: 700,
                  },
                ],
              };
            }
            if (/FROM order_items WHERE id = \$1/i.test(sql)) {
              return { rowCount: 1, rows: [{ quantity: 5 }] };
            }
            if (/COALESCE\(SUM\(quantity\), 0\)/i.test(sql)) {
              return { rowCount: 1, rows: [{ total_qty: 1 }] };
            }
            return { rowCount: 0, rows: [] };
          }),
        } as any),
      );

      // UPI order claim must call Cashfree rather than offline fallback
      vi.spyOn(claimsRepo, "findDamageClaimById").mockResolvedValueOnce({
        id: "clm_upi",
        orderId: "ord_upi_1",
        orderItemId: "oi_upi_1",
        quantity: 1,
        status: "PENDING_INSPECTION",
      } as any);
      vi.spyOn(orderRepo, "findOrderById").mockResolvedValueOnce({
        order: { id: "ord_upi_1", paymentMethod: "UPI", totalAmount: 350 } as any,
      });
      vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValueOnce(350);
      vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValueOnce(0);
      vi.spyOn(refundRepo, "findRefundByIdempotencyKey").mockResolvedValueOnce(null);
      vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValueOnce({
        id: "pay_upi_1",
        cfOrderId: "CF-UPI-1",
        method: "UPI",
        gatewayName: "CASHFREE",
      } as any);
      vi.spyOn(refundRepo, "createRefundRecord").mockResolvedValueOnce({ id: "rfnd_u1" } as any);
      vi.spyOn(refundRepo, "updateRefundStatus").mockResolvedValue({
        id: "rfnd_u1",
        status: "SUCCESS",
      } as any);
      vi.spyOn(claimsRepo, "updateDamageClaimStatus").mockResolvedValue({
        id: "clm_upi",
        status: "REFUNDED",
      } as any);
      const cfSpy = vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
        success: true,
        data: {
          cfRefundId: "cf_ref_upi",
          refundId: "ref_claim_clm_upi",
          orderId: "CF-UPI-1",
          refundAmount: 350,
          refundCurrency: "INR",
          refundStatus: "SUCCESS",
          rawResponse: {},
        },
      });

      const clmRes = await handlePaymentsFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/damage-claims/clm_upi/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ resolutionType: "REFUND_EXCEPTION", refundAmount: 350 }),
        }),
      );
      expect(clmRes?.status).toBe(200);
      expect(cfSpy).toHaveBeenCalledWith(expect.objectContaining({ orderId: "CF-UPI-1" }));

      // Admin cancellation approval refunds paid online order atomically
      vi.spyOn(claimsRepo, "findCancellationById").mockResolvedValueOnce({
        id: "cnc_paid",
        orderId: "ord_paid_1",
        reason: "Customer requested",
        status: "PENDING",
      } as any);
      vi.spyOn(orderRepo, "findOrderById").mockResolvedValueOnce({
        order: {
          id: "ord_paid_1",
          orderStatus: "CONFIRMED",
          paymentStatus: "PAID",
          paymentMethod: "CASHFREE",
          totalAmount: 700,
        } as any,
      });
      vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValueOnce({
        id: "pay_paid_1",
        cfOrderId: "CF-PAID-1",
        method: "CASHFREE",
        gatewayName: "CASHFREE",
      } as any);
      vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValueOnce(700);
      vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValueOnce(0);
      vi.spyOn(refundRepo, "findRefundByIdempotencyKey").mockResolvedValueOnce(null);
      vi.spyOn(refundRepo, "createRefundRecord").mockResolvedValueOnce({ id: "rfnd_cnc_1" } as any);
      vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
        success: true,
        data: {
          cfRefundId: "cf_ref_cnc",
          refundId: "ref_cancel_ord_paid_1",
          orderId: "CF-PAID-1",
          refundAmount: 700,
          refundCurrency: "INR",
          refundStatus: "SUCCESS",
          rawResponse: {},
        },
      });
      vi.spyOn(claimsRepo, "updateCancellationStatus").mockResolvedValueOnce({
        id: "cnc_paid",
        status: "APPROVED",
      } as any);
      const updOrdSpy = vi
        .spyOn(orderRepo, "updateOrderStatusInDb")
        .mockResolvedValueOnce({ success: true } as any);

      const cncRes = await handlePaymentsFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/cancellations/cnc_paid/approve", {
          method: "POST",
        }),
      );
      expect(cncRes?.status).toBe(200);
      expect(updOrdSpy).toHaveBeenCalledWith(
        "ord_paid_1",
        expect.objectContaining({ orderStatus: "CANCELLED", paymentStatus: "REFUNDED" }),
        expect.anything(),
      );
    });
  });

  describe("5. Admin 2FA Fail-Closed, Error Sanitization & Actor Identity", () => {
    it("fails closed when session creation throws in handleVerify2Fa and sanitizes adminModulesApi errors", async () => {
      const code = "123456";
      vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValueOnce({
        id: "otp_1",
        userId: "usr_adm_1",
        email: "admin@hvvertex.in",
        role: "ADMIN",
        purpose: "LOGIN_2FA",
        codeHash: sha256(code),
        attemptsRemaining: 5,
        expiresAt: Date.now() + 60_000,
      } as any);
      vi.spyOn(otpRepo, "deleteOtpChallenge").mockResolvedValueOnce(undefined);
      vi.spyOn(userRepo, "findUserById").mockResolvedValueOnce({
        id: "usr_adm_1",
        email: "admin@hvvertex.in",
        role: "ADMIN",
        status: "ACTIVE",
        isActive: true,
        mfaEnabled: true,
        emailVerified: true,
        createdAt: new Date().toISOString(),
        passwordHash: "pbkdf2:sha512:220000:a:b",
      } as any);
      vi.spyOn(sessionRepo, "createSession").mockRejectedValueOnce(new Error("DB write outage"));

      const verifyRes = await handleVerify2Fa({ challengeId: "otp_1", code });
      expect(verifyRes.success).toBe(false);
      expect(verifyRes.token).toBeUndefined();
      expect(verifyRes.error).toMatch(/Unable to create authenticated session/i);

      mockAdmin();
      vi.spyOn(couponRepo, "createCoupon").mockRejectedValueOnce(
        new Error("FATAL: relation coupons secret_dsn_admin_leak"),
      );
      const cpnRes = await handleAdminModulesFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/coupons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: "TESTERR" }),
        }),
      );
      expect(cpnRes?.status).toBe(400);
      const cpnBody = await cpnRes!.json();
      expect(cpnBody.error).not.toContain("secret_dsn_admin_leak");
      expect(cpnBody.error).not.toContain("relation coupons");
    });

    it("derives inventory adjustment actorId strictly from authenticated admin instead of body.operator", async () => {
      mockAdmin();
      const adjustSpy = vi.spyOn(inventoryRepo, "adjustStock").mockResolvedValueOnce({
        success: true,
        inventory: { variantId: "var_1", quantityAvailable: 50 } as any,
      });

      const res = await handleInventoryFetchApi(
        new Request("https://admin.hvvertex.in/api/inventory/adjust", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            variantId: "var_1",
            newQuantity: 50,
            operator: "SPOOFED_ACTOR",
            actorId: "FAKE_OPERATOR",
          }),
        }),
      );
      expect(res?.status).toBe(200);
      expect(adjustSpy).toHaveBeenCalledWith(expect.objectContaining({ actorId: "usr_adm_1" }));
    });
  });
});
