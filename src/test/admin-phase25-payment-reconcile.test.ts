import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/server/db";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import * as paymentRepo from "@/server/db/repositories/paymentRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as cashfreeClient from "@/server/payments/cashfreeClient";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";

interface SimState {
  order: {
    id: string;
    order_number: string;
    order_status: string;
    payment_status: string;
    total_amount: number;
    customer_id: string | null;
    customer_email: string | null;
    coupon_code: string | null;
    discount_amount: number;
    payment_method: string;
    cf_order_id: string | null;
    transaction_reference: string | null;
    admin_notes: string | null;
  };
  payments: Array<{
    id: string;
    order_id: string;
    customer_id: string | null;
    method: string;
    amount: number;
    status: string;
    transaction_ref: string | null;
    cf_order_id: string | null;
    cf_payment_id: string | null;
    currency: string;
    gateway_name: string;
    environment: string;
    error_details: string | null;
    gateway_response: string | null;
    created_at: Date;
    updated_at: Date;
  }>;
  externalCfPaymentIds?: Record<string, string>;
  coupon?: { id: string; code: string; times_used: number; total_uses_limit: number | null } | null;
  redemptions: Array<{ id: string; coupon_id: string; order_id: string }>;
  failCouponInsert?: boolean;
  sqlLog: string[];
}

function createStatefulLockClient(state: SimState) {
  return {
    query: vi.fn(async (sql: string, params: any[] = []) => {
      state.sqlLog.push(sql.replace(/\s+/g, " ").trim());

      if (/SELECT .* FROM orders WHERE id = \$1 FOR UPDATE/i.test(sql)) {
        if (params[0] !== state.order.id) return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [{ ...state.order }] };
      }

      if (/SELECT \* FROM payments WHERE order_id = \$1 ORDER BY id ASC FOR UPDATE/i.test(sql)) {
        const rows = [...state.payments]
          .filter((p) => p.order_id === params[0])
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((p) => ({ ...p }));
        return { rowCount: rows.length, rows };
      }

      if (/SELECT id, order_id FROM payments WHERE cf_payment_id = \$1 AND id <> \$2/i.test(sql)) {
        const cfId = String(params[0] || "");
        const selfId = String(params[1] || "");
        const dup = state.payments.find((p) => p.cf_payment_id === cfId && p.id !== selfId);
        if (dup) return { rowCount: 1, rows: [{ id: dup.id, order_id: dup.order_id }] };
        if (state.externalCfPaymentIds && state.externalCfPaymentIds[cfId]) {
          return {
            rowCount: 1,
            rows: [{ id: state.externalCfPaymentIds[cfId], order_id: "ord_other" }],
          };
        }
        return { rowCount: 0, rows: [] };
      }

      if (/INSERT INTO payments/i.test(sql)) {
        const id = String(params[0]);
        const row = {
          id,
          order_id: String(params[1]),
          customer_id: params[2] || null,
          method: String(params[3]),
          amount: Number(params[4]),
          status: sql.includes("'PAID'") ? "PAID" : String(params[5] || "PENDING"),
          transaction_ref: sql.includes("'PAID'") ? params[5] : params[5],
          cf_order_id: null,
          cf_payment_id: sql.includes("'PAID'") && params[6] ? String(params[6]) : null,
          currency: "INR",
          gateway_name: sql.includes("OFFLINE_COD")
            ? "OFFLINE_COD"
            : String(params[8] || "CASHFREE"),
          environment: "sandbox",
          error_details: null,
          gateway_response: null,
          created_at: new Date(),
          updated_at: new Date(),
        };
        const existingIdx = state.payments.findIndex((p) => p.id === id);
        if (existingIdx >= 0) state.payments[existingIdx] = row;
        else state.payments.push(row);
        return { rowCount: 1, rows: [{ ...row }] };
      }

      if (/UPDATE payments SET/i.test(sql)) {
        const targetId = String(params[params.length - 1]);
        const row = state.payments.find((p) => p.id === targetId);
        if (!row) return { rowCount: 0, rows: [] };
        if (/status = 'PAID'/i.test(sql) && params.length === 10) {
          row.status = "PAID";
          row.cf_payment_id = String(params[0]);
          row.transaction_ref = String(params[1]);
          row.gateway_response = params[2];
          row.error_details = null;
          row.updated_at = new Date();
        } else if (/status = 'PAID'/i.test(sql) && params.length === 3) {
          row.status = "PAID";
          row.transaction_ref = params[0] || row.transaction_ref;
          row.error_details = params[1] || row.error_details;
          row.updated_at = new Date();
        } else if (/status = 'PENDING'/i.test(sql)) {
          if (row.status !== "PAID") {
            row.status = "PENDING";
            row.transaction_ref = params[0] || row.transaction_ref;
            row.error_details = params[2] || row.error_details;
            row.updated_at = new Date();
          }
        } else {
          if (row.status !== "PAID") {
            row.status = String(params[0] || "FAILED");
            row.error_details = String(params[1] || "");
            row.gateway_response = params[2] || row.gateway_response;
            row.updated_at = new Date();
          }
        }
        return { rowCount: 1, rows: [{ ...row }] };
      }

      if (/UPDATE orders SET/i.test(sql)) {
        if (/payment_status = 'PAID'/i.test(sql)) {
          state.order.payment_status = "PAID";
          state.order.transaction_reference = String(
            params[0] || state.order.transaction_reference || "",
          );
          state.order.admin_notes = `${state.order.admin_notes || ""}${params[1] || ""}`;
        } else if (
          /payment_status = CASE WHEN payment_status IN \('PAID', 'REFUNDED'\)/i.test(sql)
        ) {
          const nextStatus = String(params[0]);
          if (state.order.payment_status !== "PAID" && state.order.payment_status !== "REFUNDED") {
            state.order.payment_status = nextStatus;
          }
          if (/admin_notes = COALESCE/i.test(sql)) {
            state.order.admin_notes = `${state.order.admin_notes || ""}${params[1] || ""}`;
          }
        } else if (/admin_notes = COALESCE/i.test(sql)) {
          state.order.admin_notes = `${state.order.admin_notes || ""}${params[0] || ""}`;
        }
        return { rowCount: 1, rows: [] };
      }

      if (/SELECT id, code, times_used, total_uses_limit FROM coupons .* FOR UPDATE/i.test(sql)) {
        if (!state.coupon || state.coupon.code.toUpperCase() !== String(params[0]).toUpperCase()) {
          return { rowCount: 0, rows: [] };
        }
        return { rowCount: 1, rows: [{ ...state.coupon }] };
      }

      if (/INSERT INTO coupon_redemptions/i.test(sql)) {
        if (state.failCouponInsert) {
          throw new Error("Simulated coupon_redemptions constraint error");
        }
        const couponId = String(params[1]);
        const orderId = String(params[5]);
        const exists = state.redemptions.some(
          (r) => r.coupon_id === couponId && r.order_id === orderId,
        );
        if (exists) return { rowCount: 0, rows: [] };
        state.redemptions.push({ id: String(params[0]), coupon_id: couponId, order_id: orderId });
        return { rowCount: 1, rows: [{ id: String(params[0]) }] };
      }

      if (/UPDATE coupons SET times_used = times_used \+ 1/i.test(sql)) {
        if (state.coupon && state.coupon.id === params[0]) {
          state.coupon.times_used += 1;
        }
        return { rowCount: 1, rows: [] };
      }

      return { rowCount: 0, rows: [] };
    }),
  } as any;
}

describe("Phase 25 Admin Payment Capture & Reconciliation Security Tests", () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...origEnv };
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm", role: "ADMIN" } as any,
      user: { id: "adm_1", email: "admin@hvvertex.in", role: "ADMIN" } as any,
    });
  });

  afterEach(() => {
    process.env = { ...origEnv };
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it("cashfreeClient emits empty string / NaN instead of silent INR, orderId, or 0 fallbacks", async () => {
    const customConfig: cashfreeClient.CashfreeConfig = {
      env: "sandbox",
      clientId: "SANDBOX_UNIT_MOCK",
      clientSecret: "cfsk_mock_secret",
      apiVersion: "2023-08-01",
      baseUrl: "https://sandbox.cashfree.com/pg",
    };

    globalThis.fetch = vi.fn(async (url: any) => {
      if (String(url).includes("/payments")) {
        return new Response(
          JSON.stringify([
            {
              payment_status: "SUCCESS",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          order_status: "ACTIVE",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as any;

    const payRes = await cashfreeClient.getCashfreeOrderPayments("CF-ORD-RAW", customConfig);
    expect(payRes.success).toBe(true);
    expect(payRes.payments?.[0]?.cfPaymentId).toBe("");
    expect(payRes.payments?.[0]?.orderId).toBe("");
    expect(payRes.payments?.[0]?.paymentCurrency).toBe("");
    expect(Number.isNaN(payRes.payments?.[0]?.paymentAmount)).toBe(true);

    const ordRes = await cashfreeClient.getCashfreeOrder("CF-ORD-RAW", customConfig);
    expect(ordRes.success).toBe(true);
    expect(ordRes.order?.orderId).toBe("");
    expect(ordRes.order?.orderCurrency).toBe("");
    expect(Number.isNaN(ordRes.order?.orderAmount)).toBe(true);
  });

  it("acquires canonical orders -> payments -> coupons FOR UPDATE locks in exact order", async () => {
    const state: SimState = {
      order: {
        id: "ord_1",
        order_number: "ORD-1",
        order_status: "PENDING",
        payment_status: "PENDING",
        total_amount: 1000,
        customer_id: "cust_1",
        customer_email: "c@example.com",
        coupon_code: "SAVE10",
        discount_amount: 100,
        payment_method: "CASHFREE",
        cf_order_id: "CF-ORD-1",
        transaction_reference: null,
        admin_notes: "",
      },
      payments: [
        {
          id: "pay_1",
          order_id: "ord_1",
          customer_id: "cust_1",
          method: "CASHFREE",
          amount: 1000,
          status: "PENDING",
          transaction_ref: null,
          cf_order_id: "CF-ORD-1",
          cf_payment_id: null,
          currency: "INR",
          gateway_name: "CASHFREE",
          environment: "sandbox",
          error_details: null,
          gateway_response: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
      coupon: { id: "coup_1", code: "SAVE10", times_used: 0, total_uses_limit: 10 },
      redemptions: [],
      sqlLog: [],
    };
    const fakeClient = createStatefulLockClient(state);
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));

    const res = await paymentRepo.capturePaymentWithRowLock({
      paymentId: "pay_1",
      orderId: "ord_1",
      cfPaymentId: "cf_pay_1",
      gatewayOrderId: "CF-ORD-1",
      expectedGatewayOrderId: "CF-ORD-1",
      gatewayCurrency: "INR",
      gatewayAmount: 1000,
      requireStrictGatewayFields: true,
    });

    expect(res.success).toBe(true);
    expect(state.order.payment_status).toBe("PAID");
    expect(state.coupon?.times_used).toBe(1);
    expect(state.redemptions).toHaveLength(1);

    const ordIdx = state.sqlLog.findIndex((s) => /FROM orders WHERE id = \$1 FOR UPDATE/i.test(s));
    const payIdx = state.sqlLog.findIndex((s) =>
      /FROM payments WHERE order_id = \$1 ORDER BY id ASC FOR UPDATE/i.test(s),
    );
    const coupIdx = state.sqlLog.findIndex((s) => /FROM coupons .* FOR UPDATE/i.test(s));
    expect(ordIdx).toBe(0);
    expect(payIdx).toBe(1);
    expect(coupIdx).toBeGreaterThan(payIdx);
  });

  it("DEF-02: rejects capture/reconcile on CANCELLED or REFUNDED order with 409 and [REVIEW REQUIRED]", async () => {
    const state: SimState = {
      order: {
        id: "ord_can",
        order_number: "ORD-CAN",
        order_status: "CANCELLED",
        payment_status: "PENDING",
        total_amount: 599,
        customer_id: null,
        customer_email: "c@example.com",
        coupon_code: "SAVE10",
        discount_amount: 50,
        payment_method: "CASHFREE",
        cf_order_id: "CF-ORD-CAN",
        transaction_reference: null,
        admin_notes: "",
      },
      payments: [
        {
          id: "pay_can",
          order_id: "ord_can",
          customer_id: null,
          method: "CASHFREE",
          amount: 599,
          status: "PENDING",
          transaction_ref: null,
          cf_order_id: "CF-ORD-CAN",
          cf_payment_id: null,
          currency: "INR",
          gateway_name: "CASHFREE",
          environment: "sandbox",
          error_details: null,
          gateway_response: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
      coupon: { id: "coup_1", code: "SAVE10", times_used: 3, total_uses_limit: null },
      redemptions: [],
      sqlLog: [],
    };
    const fakeClient = createStatefulLockClient(state);
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));
    vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockResolvedValue({
      id: "pay_can",
      paymentId: "pay_can",
      orderId: "ord_can",
      cfOrderId: "CF-ORD-CAN",
      paymentMethod: "CASHFREE",
      gateway: "CASHFREE",
      paymentStatus: "PENDING",
      amount: 599,
      currency: "INR",
    } as any);
    vi.spyOn(cashfreeClient, "getCashfreeOrderPayments").mockResolvedValue({
      success: true,
      payments: [
        {
          cfPaymentId: "cf_late_1",
          orderId: "CF-ORD-CAN",
          paymentAmount: 599,
          paymentCurrency: "INR",
          paymentStatus: "SUCCESS",
          paymentMethod: "UPI",
          rawResponse: { cf_payment_id: "cf_late_1" },
        },
      ],
    });

    const cancelRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/payments/pay_can/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RETRY_RECONCILIATION" }),
      }),
    );
    expect(cancelRes?.status).toBe(409);
    expect(state.order.payment_status).toBe("PENDING");
    expect(state.payments[0]?.status).toBe("FAILED");
    expect(state.order.admin_notes).toContain("[REVIEW REQUIRED]");
    expect(state.coupon?.times_used).toBe(3);

    // Refunded order also rejected 409 without coupon count or status change
    state.order.order_status = "CONFIRMED";
    state.order.payment_status = "REFUNDED";
    state.payments[0]!.status = "PENDING";
    const refCap = await paymentRepo.capturePaymentWithRowLock({
      paymentId: "pay_can",
      orderId: "ord_can",
      cfPaymentId: "cf_ref_order",
      gatewayOrderId: "CF-ORD-CAN",
      gatewayCurrency: "INR",
      gatewayAmount: 599,
      requireStrictGatewayFields: true,
    });
    expect(refCap.success).toBe(false);
    expect(refCap.orderRefunded).toBe(true);
    expect(state.order.payment_status).toBe("REFUNDED");
    expect(state.coupon?.times_used).toBe(3);
  });

  it("rejects empty/mismatched currency and gateway orderId, preserves sibling PENDING status, and allows 1-paisa tolerance", async () => {
    const state: SimState = {
      order: {
        id: "ord_multi",
        order_number: "ORD-M",
        order_status: "PENDING",
        payment_status: "PENDING",
        total_amount: 499,
        customer_id: null,
        customer_email: "c@example.com",
        coupon_code: null,
        discount_amount: 0,
        payment_method: "CASHFREE",
        cf_order_id: "CF-ORD-M",
        transaction_reference: null,
        admin_notes: "",
      },
      payments: [
        {
          id: "pay_a",
          order_id: "ord_multi",
          customer_id: null,
          method: "CASHFREE",
          amount: 499,
          status: "PENDING",
          transaction_ref: null,
          cf_order_id: "CF-ORD-M",
          cf_payment_id: null,
          currency: "INR",
          gateway_name: "CASHFREE",
          environment: "sandbox",
          error_details: null,
          gateway_response: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: "pay_b",
          order_id: "ord_multi",
          customer_id: null,
          method: "CASHFREE",
          amount: 499,
          status: "PENDING",
          transaction_ref: null,
          cf_order_id: "CF-ORD-M",
          cf_payment_id: null,
          currency: "INR",
          gateway_name: "CASHFREE",
          environment: "sandbox",
          error_details: null,
          gateway_response: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
      coupon: { id: "coup_1", code: "SAVE10", times_used: 0, total_uses_limit: null },
      redemptions: [],
      sqlLog: [],
    };
    const fakeClient = createStatefulLockClient(state);
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));

    // Empty currency on pay_a marks pay_a FAILED, keeps sibling pay_b PENDING AND keeps order PENDING
    const emptyCurrRes = await paymentRepo.capturePaymentWithRowLock({
      paymentId: "pay_a",
      orderId: "ord_multi",
      cfPaymentId: "cf_bad_curr",
      gatewayOrderId: "CF-ORD-M",
      gatewayCurrency: "",
      gatewayAmount: 499,
      requireStrictGatewayFields: true,
    });
    expect(emptyCurrRes.success).toBe(false);
    expect(emptyCurrRes.currencyMismatch).toBe(true);
    expect(state.payments[0]?.status).toBe("FAILED");
    expect(state.payments[1]?.status).toBe("PENDING");
    expect(state.order.payment_status).toBe("PENDING");
    expect(state.order.admin_notes).toContain("[REVIEW REQUIRED]");

    // Wrong gateway order_id on pay_b (now no PENDING siblings left except pay_b itself!) -> order becomes FAILED
    const wrongOrdRes = await paymentRepo.capturePaymentWithRowLock({
      paymentId: "pay_b",
      orderId: "ord_multi",
      cfPaymentId: "cf_bad_ord",
      gatewayOrderId: "CF-OTHER-ORDER",
      gatewayCurrency: "INR",
      gatewayAmount: 499,
      requireStrictGatewayFields: true,
    });
    expect(wrongOrdRes.success).toBe(false);
    expect(wrongOrdRes.gatewayIdMismatch).toBe(true);
    expect(state.payments[1]?.status).toBe("FAILED");
    expect(state.order.payment_status).toBe("FAILED");

    // 1-paisa rounding tolerance succeeds when resetting pay_b to PENDING
    state.payments[1]!.status = "PENDING";
    state.payments[1]!.error_details = null;
    state.order.payment_status = "PENDING";
    const paisaOk = await paymentRepo.capturePaymentWithRowLock({
      paymentId: "pay_b",
      orderId: "ord_multi",
      cfPaymentId: "cf_paisa_ok",
      gatewayOrderId: "CF-ORD-M",
      gatewayCurrency: "INR",
      gatewayAmount: 499.01,
      requireStrictGatewayFields: true,
    });
    expect(paisaOk.success).toBe(true);
    expect(state.order.payment_status).toBe("PAID");
  });

  it("rejects conflicting cfPaymentId on already-PAID order with 409 duplicateConflict and allows matching duplicate as 200", async () => {
    const state: SimState = {
      order: {
        id: "ord_paid",
        order_number: "ORD-PAID",
        order_status: "CONFIRMED",
        payment_status: "PAID",
        total_amount: 750,
        customer_id: null,
        customer_email: "c@example.com",
        coupon_code: "SAVE10",
        discount_amount: 50,
        payment_method: "CASHFREE",
        cf_order_id: "CF-ORD-PAID",
        transaction_reference: "cf_orig",
        admin_notes: "",
      },
      payments: [
        {
          id: "pay_paid_1",
          order_id: "ord_paid",
          customer_id: null,
          method: "CASHFREE",
          amount: 750,
          status: "PAID",
          transaction_ref: "cf_orig",
          cf_order_id: "CF-ORD-PAID",
          cf_payment_id: "cf_orig",
          currency: "INR",
          gateway_name: "CASHFREE",
          environment: "sandbox",
          error_details: null,
          gateway_response: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
        {
          id: "pay_pend_2",
          order_id: "ord_paid",
          customer_id: null,
          method: "CASHFREE",
          amount: 750,
          status: "PENDING",
          transaction_ref: null,
          cf_order_id: "CF-ORD-PAID",
          cf_payment_id: null,
          currency: "INR",
          gateway_name: "CASHFREE",
          environment: "sandbox",
          error_details: null,
          gateway_response: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
      coupon: { id: "coup_1", code: "SAVE10", times_used: 1, total_uses_limit: null },
      redemptions: [{ id: "r_1", coupon_id: "coup_1", order_id: "ord_paid" }],
      sqlLog: [],
    };
    const fakeClient = createStatefulLockClient(state);
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));
    vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockResolvedValue({
      id: "pay_pend_2",
      paymentId: "pay_pend_2",
      orderId: "ord_paid",
      cfOrderId: "CF-ORD-PAID",
      paymentMethod: "CASHFREE",
      gateway: "CASHFREE",
      paymentStatus: "PENDING", // Stale read proving lock-time guard catches PAID sibling!
      amount: 750,
      currency: "INR",
    } as any);

    // Different cfPaymentId -> 409 duplicateConflict
    vi.spyOn(cashfreeClient, "getCashfreeOrderPayments").mockResolvedValueOnce({
      success: true,
      payments: [
        {
          cfPaymentId: "cf_second_conflict",
          orderId: "CF-ORD-PAID",
          paymentAmount: 750,
          paymentCurrency: "INR",
          paymentStatus: "SUCCESS",
          paymentMethod: "UPI",
          rawResponse: {},
        },
      ],
    });
    const conflictRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/payments/pay_pend_2/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RETRY_RECONCILIATION" }),
      }),
    );
    expect(conflictRes?.status).toBe(409);
    expect(state.payments[0]?.cf_payment_id).toBe("cf_orig");
    expect(state.order.admin_notes).toContain("[REVIEW REQUIRED]");
    expect(state.coupon?.times_used).toBe(1);

    // Same cfPaymentId -> 200 duplicate: true, zero coupon increment
    vi.spyOn(cashfreeClient, "getCashfreeOrderPayments").mockResolvedValueOnce({
      success: true,
      payments: [
        {
          cfPaymentId: "cf_orig",
          orderId: "CF-ORD-PAID",
          paymentAmount: 750,
          paymentCurrency: "INR",
          paymentStatus: "SUCCESS",
          paymentMethod: "UPI",
          rawResponse: {},
        },
      ],
    });
    const dupRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/payments/pay_pend_2/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RETRY_RECONCILIATION" }),
      }),
    );
    expect(dupRes?.status).toBe(200);
    const dupBody = await dupRes?.json();
    expect(dupBody.duplicate).toBe(true);
    expect(state.coupon?.times_used).toBe(1);
  });

  it("enforces offline settlement rules, single coupon redemption, and FLAG_UNRESOLVED / RESET_PENDING lock guards", async () => {
    const state: SimState = {
      order: {
        id: "ord_cod",
        order_number: "ORD-COD",
        order_status: "PENDING",
        payment_status: "PENDING",
        total_amount: 899,
        customer_id: "cust_2",
        customer_email: "cod@example.com",
        coupon_code: "COD50",
        discount_amount: 50,
        payment_method: "Cash on Delivery",
        cf_order_id: null,
        transaction_reference: null,
        admin_notes: "",
      },
      payments: [],
      coupon: { id: "coup_cod", code: "COD50", times_used: 0, total_uses_limit: null },
      redemptions: [],
      sqlLog: [],
    };
    const fakeClient = createStatefulLockClient(state);
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));
    vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockResolvedValue({
      id: "pay-ord_cod",
      paymentId: "ORD-COD",
      orderId: "ord_cod",
      paymentMethod: "Cash on Delivery",
      gateway: "OFFLINE_COD",
      paymentStatus: "PENDING",
      amount: 899,
      currency: "INR",
    } as any);

    // 1st VERIFY_OFFLINE_SETTLEMENT settles & redeems coupon once
    const settle1 = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/payments/pay-ord_cod/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "VERIFY_OFFLINE_SETTLEMENT",
          settlementRef: "COD-UTR-1",
        }),
      }),
    );
    expect(settle1?.status).toBe(200);
    expect(state.order.payment_status).toBe("PAID");
    expect(state.coupon?.times_used).toBe(1);
    expect(state.redemptions).toHaveLength(1);

    // 2nd VERIFY_OFFLINE_SETTLEMENT is idempotent duplicate (no double coupon count)
    const settle2 = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/payments/pay-ord_cod/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "VERIFY_OFFLINE_SETTLEMENT",
          settlementRef: "COD-UTR-1",
        }),
      }),
    );
    expect(settle2?.status).toBe(200);
    const settle2Body = await settle2?.json();
    expect(settle2Body?.duplicate).toBe(true);
    expect(state.coupon?.times_used).toBe(1);

    // FLAG_UNRESOLVED and RESET_PENDING on already-PAID order return 409 even if caller had stale detail
    const flagPaid = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/payments/pay-ord_cod/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "FLAG_UNRESOLVED" }),
      }),
    );
    expect(flagPaid?.status).toBe(409);

    const resetPaid = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/payments/pay-ord_cod/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESET_PENDING" }),
      }),
    );
    expect(resetPaid?.status).toBe(409);
  });

  it("propagates coupon_redemptions DB failures inside capturePaymentWithRowLock instead of swallowing them", async () => {
    const state: SimState = {
      order: {
        id: "ord_coup_err",
        order_number: "ORD-CE",
        order_status: "PENDING",
        payment_status: "PENDING",
        total_amount: 400,
        customer_id: null,
        customer_email: "ce@example.com",
        coupon_code: "FAILME",
        discount_amount: 40,
        payment_method: "CASHFREE",
        cf_order_id: "CF-CE",
        transaction_reference: null,
        admin_notes: "",
      },
      payments: [
        {
          id: "pay_ce",
          order_id: "ord_coup_err",
          customer_id: null,
          method: "CASHFREE",
          amount: 400,
          status: "PENDING",
          transaction_ref: null,
          cf_order_id: "CF-CE",
          cf_payment_id: null,
          currency: "INR",
          gateway_name: "CASHFREE",
          environment: "sandbox",
          error_details: null,
          gateway_response: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
      coupon: { id: "coup_fail", code: "FAILME", times_used: 0, total_uses_limit: null },
      redemptions: [],
      failCouponInsert: true,
      sqlLog: [],
    };
    const fakeClient = createStatefulLockClient(state);
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));

    await expect(
      paymentRepo.capturePaymentWithRowLock({
        paymentId: "pay_ce",
        orderId: "ord_coup_err",
        cfPaymentId: "cf_ce_1",
        gatewayOrderId: "CF-CE",
        gatewayCurrency: "INR",
        gatewayAmount: 400,
        requireStrictGatewayFields: true,
      }),
    ).rejects.toThrow(/Simulated coupon_redemptions constraint error/);
    expect(state.coupon?.times_used).toBe(0);
  });
});
