import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createCashfreeRefund } from "@/server/payments/cashfreeClient";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";
import { setCustomTransporter, sendViaSmtp } from "@/server/email/emailService";
import { handleVerify2Fa } from "@/server/authServerApi";
import { hashVerificationCode } from "@/server/crypto";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import * as paymentRepo from "@/server/db/repositories/paymentRepository";
import * as refundRepo from "@/server/db/repositories/refundRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as otpRepo from "@/server/db/repositories/otpRepository";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as dbModule from "@/server/db";

describe("Prompt 2A — Admin Independent Runtime Security Verification", () => {
  const origNodeEnv = process.env["NODE_ENV"];
  const origSmtpFrom = process.env["SMTP_FROM"];
  const origSmtpUser = process.env["SMTP_USER"];
  const origSmtpHost = process.env["SMTP_HOST"];

  beforeEach(() => {
    vi.restoreAllMocks();
    setCustomTransporter(null);
  });

  afterEach(() => {
    process.env["NODE_ENV"] = origNodeEnv;
    if (origSmtpFrom !== undefined) process.env["SMTP_FROM"] = origSmtpFrom;
    else delete process.env["SMTP_FROM"];
    if (origSmtpUser !== undefined) process.env["SMTP_USER"] = origSmtpUser;
    else delete process.env["SMTP_USER"];
    if (origSmtpHost !== undefined) process.env["SMTP_HOST"] = origSmtpHost;
    else delete process.env["SMTP_HOST"];
    setCustomTransporter(null);
  });

  it("Task 2: Admin createCashfreeRefund sends deterministic x-idempotency-key & never simulates in prod", async () => {
    process.env["CF_LIVE_TEST"] = "1";
    const headers: Record<string, string>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      headers.push((init?.headers || {}) as Record<string, string>);
      return new Response(
        JSON.stringify({
          cf_refund_id: "cf_r1",
          refund_id: "r1",
          order_id: "CF-ADM-1",
          refund_amount: 100,
          refund_status: "PENDING",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const cfg = {
      env: "sandbox" as const,
      clientId: "TEST_ADM",
      clientSecret: "cfsk_ma_test_adm",
      apiVersion: "2023-08-01",
      baseUrl: "https://sandbox.cashfree.com/pg",
    };
    const r1 = await createCashfreeRefund(
      { orderId: "CF-ADM-1", refundId: "r1", refundAmount: 100 },
      cfg,
    );
    const r2 = await createCashfreeRefund(
      { orderId: "CF-ADM-1", refundId: "r1", refundAmount: 100 },
      cfg,
    );
    delete process.env["CF_LIVE_TEST"];
    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);
    expect(headers[0]?.["x-idempotency-key"]).toBeTruthy();
    expect(headers[0]?.["x-idempotency-key"]).toBe(headers[1]?.["x-idempotency-key"]);

    process.env["NODE_ENV"] = "production";
    const prodRes = await createCashfreeRefund(
      { orderId: "CF-ADM-PROD", refundId: "r_prod", refundAmount: 100 },
      {
        env: "production",
        clientId: "",
        clientSecret: "",
        apiVersion: "2023-08-01",
        baseUrl: "https://api.cashfree.com/pg",
      },
    );
    expect(prodRes.success).toBe(false);
    expect(prodRes.data).toBeUndefined();
  });

  it("Task 2: Admin approveRefund rejects COD offline payment and flags refund amount mismatch", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm" } as any,
      user: { id: "adm_1", email: "admin@example.com", role: "ADMIN" } as any,
    });
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) =>
      fn({ query: vi.fn().mockResolvedValue({ rowCount: 0, rows: [] }) }),
    );
    vi.spyOn(refundRepo, "findRefundById").mockResolvedValueOnce({
      id: "rf_cod",
      orderId: "ord_cod",
      amount: 200,
      status: "REQUESTED",
      reason: "Test COD",
    } as any);
    vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValueOnce({
      id: "pay_cod",
      cfOrderId: "ORD-COD",
      method: "COD",
      gatewayName: "OFFLINE",
    } as any);
    vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValueOnce(200);
    const codRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/refunds/rf_cod/approve", {
        method: "POST",
      }),
    );
    expect(codRes?.status).toBe(409);

    // Mismatched gateway response amount -> 502 + REFUND_RESPONSE_MISMATCH audit log
    const auditSpy = vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    vi.spyOn(refundRepo, "findRefundById").mockResolvedValueOnce({
      id: "rf_mm",
      orderId: "ord_mm",
      amount: 200,
      status: "REQUESTED",
      reason: "Test mismatch",
    } as any);
    vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValueOnce({
      id: "pay_mm",
      cfOrderId: "CF-MM-1",
      method: "CASHFREE",
      gatewayName: "CASHFREE",
    } as any);
    vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValueOnce(200);
    vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValueOnce(200);
    vi.spyOn(
      await import("@/server/payments/cashfreeClient"),
      "createCashfreeRefund",
    ).mockResolvedValueOnce({
      success: true,
      data: {
        cfRefundId: "cf_ref_mm",
        refundId: "rf_mm",
        orderId: "CF-MM-1",
        refundAmount: 500,
        refundCurrency: "INR",
        refundStatus: "SUCCESS",
        rawResponse: {},
      },
    });
    const mmRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/refunds/rf_mm/approve", {
        method: "POST",
      }),
    );
    expect(mmRes?.status).toBe(502);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: "REFUND_RESPONSE_MISMATCH" }),
    );
  });

  it("Task 3: concurrent Admin OTP consumption allows ONLY one session (no replay via NOT_FOUND fallback)", async () => {
    const chId = "ch_concurrent_2a";
    let consumed = false;
    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue({
      challengeId: chId,
      userId: "adm_c",
      email: "adm@example.com",
      role: "ADMIN",
      codeHash: hashVerificationCode("246810"),
      purpose: "LOGIN_2FA",
      expiresAt: Date.now() + 60_000,
      attemptsRemaining: 3,
      lastSentAt: Date.now(),
      resendCooldownSeconds: 30,
    });
    vi.spyOn(otpRepo, "verifyAndConsumeOtpChallengeAtomic").mockImplementation(async () => {
      if (!consumed) {
        consumed = true;
        return { status: "VERIFIED", email: "adm@example.com", userId: "adm_c" };
      }
      return { status: "NOT_FOUND" };
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValue({
      id: "adm_c",
      email: "adm@example.com",
      role: "ADMIN",
      isActive: true,
      status: "ACTIVE",
    } as any);
    vi.spyOn(userRepo, "updateUserLastLogin").mockResolvedValue(undefined as any);
    const sessSpy = vi.spyOn(sessionRepo, "createSession").mockResolvedValue({ id: "s_1" } as any);

    const [r1, r2] = await Promise.all([
      handleVerify2Fa({ challengeId: chId, code: "246810" }),
      handleVerify2Fa({ challengeId: chId, code: "246810" }),
    ]);
    const wins = [r1, r2].filter((r) => r.success).length;
    expect(wins).toBe(1);
    expect(sessSpy).toHaveBeenCalledTimes(1);
  });

  it("Task 6: Admin sendViaSmtp supports mock customTransporter without SMTP_FROM and fails closed without mock", async () => {
    delete process.env["SMTP_FROM"];
    delete process.env["SMTP_USER"];
    delete process.env["SMTP_HOST"];

    const sent: any[] = [];
    setCustomTransporter({
      sendMail: async (msg: any) => {
        sent.push(msg);
        return { messageId: "adm_mock_1" };
      },
    } as any);
    const mockRes = await sendViaSmtp({
      to: "admin@example.com",
      subject: "Test",
      text: "Hello",
      html: "<p>Hello</p>",
    });
    expect(mockRes.success).toBe(true);
    expect(mockRes.transport).toBe("MOCK");
    expect(sent).toHaveLength(1);

    setCustomTransporter(null);
    const realRes = await sendViaSmtp({
      to: "admin@example.com",
      subject: "Test",
      text: "Hello",
      html: "<p>Hello</p>",
    });
    expect(realRes.success).toBe(false);
    expect(realRes.transport).toBe("SMTP");
  });
});
