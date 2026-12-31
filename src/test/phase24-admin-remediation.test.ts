import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { hashVerificationCode, verifyVerificationCode } from "../server/crypto";
import { loadLocalEnv } from "../server/db/config";
import * as dbIndex from "../server/db/index";
import * as otpRepo from "../server/db/repositories/otpRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import { handleResend2Fa, handleVerify2Fa } from "../server/authServerApi";
import { handleFetchApi, buildSessionCookieHeader } from "../server/ordersApi";
import { updateOrderStatusInDb } from "../server/db/repositories/orderRepository";
import { assertValidCatalogPrice } from "../server/db/repositories/catalogRepository";
import { registerGracefulShutdownHooks } from "../server";

describe("Phase 24 Admin Remediation Regression Tests", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
  });

  it("F-04: rejects cancelling a PAID order even when caller spoofs paymentStatus='PAID'", async () => {
    const mockClient = {
      query: vi.fn(async (sql: string) => {
        if (/SELECT \* FROM orders WHERE id = \$1/i.test(sql)) {
          return {
            rowCount: 1,
            rows: [
              {
                id: "ord_paid_1",
                order_number: "HV-PAID01",
                customer_name: "Buyer",
                customer_email: "buyer@example.com",
                customer_phone: "9876543210",
                order_status: "CONFIRMED",
                payment_status: "PAID",
                payment_method: "UPI",
                subtotal: 500,
                shipping_fee: 49,
                tax_amount: 0,
                discount_amount: 0,
                total_amount: 549,
                created_at: new Date(),
                updated_at: new Date(),
              },
            ],
          };
        }
        return { rowCount: 0, rows: [] };
      }),
    };
    vi.spyOn(dbIndex, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));

    const res = await updateOrderStatusInDb("ord_paid_1", {
      orderStatus: "CANCELLED",
      paymentStatus: "PAID",
      _allowManualPaymentStatus: false,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain("Cannot cancel PAID order without refund processing");
  });

  it("F-05: handleResend2Fa fails closed with 503 in production when DB lookup throws", async () => {
    process.env["NODE_ENV"] = "production";
    vi.spyOn(otpRepo, "findOtpChallenge").mockRejectedValue(new Error("DB down"));
    const res = await handleResend2Fa({ challengeId: "chl_missing_in_prod" }, "203.0.113.10");
    expect(res.success).toBe(false);
    expect(res.statusCode).toBe(503);
  });

  it("F-13: loadLocalEnv skips reading .env when NODE_ENV=production", () => {
    process.env["NODE_ENV"] = "production";
    const loadSpy = vi.spyOn(process, "loadEnvFile" as any);
    loadLocalEnv();
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it("F-14: GET /api/health returns 200 liveness JSON without exposing internals", async () => {
    const res = await handleFetchApi(new Request("http://localhost:3001/api/health"));
    expect(res).not.toBeNull();
    expect(res!.status).toBe(200);
    expect(await res!.json()).toEqual({ status: "ok", service: "admin" });
  });

  it("F-16: OTP hashing uses unique random salt and verifies legacy SHA-256 hashes", () => {
    const h1 = hashVerificationCode("654321");
    const h2 = hashVerificationCode("654321");
    expect(h1.startsWith("s256:")).toBe(true);
    expect(h1).not.toBe(h2);
    expect(verifyVerificationCode("654321", h1)).toBe(true);
    expect(verifyVerificationCode("999999", h1)).toBe(false);
    const legacy = createHash("sha256").update("654321").digest("hex");
    expect(verifyVerificationCode("654321", legacy)).toBe(true);
  });

  it("F-21: handleVerify2Fa returns statusCode 503 on user DB lookup outage", async () => {
    const otpCode = "123456";
    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue({
      challengeId: "chl_503",
      userId: "adm_1",
      email: "admin@example.com",
      role: "ADMIN",
      purpose: "LOGIN_2FA",
      codeHash: hashVerificationCode(otpCode),
      expiresAt: Date.now() + 60_000,
      attemptsRemaining: 5,
      lastSentAt: Date.now(),
      resendCooldownSeconds: 30,
    } as any);
    vi.spyOn(otpRepo, "verifyAndConsumeOtpChallengeAtomic").mockResolvedValue({
      status: "VERIFIED",
      email: "admin@example.com",
      userId: "adm_1",
    });
    vi.spyOn(userRepo, "findUserById").mockRejectedValue(new Error("DB outage"));

    const res = await handleVerify2Fa({ challengeId: "chl_503", code: otpCode });
    expect(res.success).toBe(false);
    expect((res as any).statusCode).toBe(503);
  });

  it("F-22: assertValidCatalogPrice rejects zero, negative, and INR 1.00 placeholder prices", () => {
    delete process.env["ALLOW_ONE_RUPEE_PRICE"];
    expect(() => assertValidCatalogPrice(0)).toThrow();
    expect(() => assertValidCatalogPrice(-10)).toThrow();
    expect(() => assertValidCatalogPrice(1)).toThrow(/1\.00/);
    expect(assertValidCatalogPrice(199.5)).toBe(199.5);
  });

  it("F-31: registerGracefulShutdownHooks attaches unhandledRejection and uncaughtException listeners", () => {
    const onSpy = vi.spyOn(process, "on").mockImplementation(() => process);
    const onceSpy = vi.spyOn(process, "once").mockImplementation(() => process);
    vi.spyOn(dbIndex, "closePool").mockResolvedValue();

    const ok = registerGracefulShutdownHooks({ force: true });
    expect(ok).toBe(true);
    expect(onceSpy.mock.calls.some((c) => c[0] === "SIGTERM")).toBe(true);
    expect(onceSpy.mock.calls.some((c) => c[0] === "SIGINT")).toBe(true);
    expect(onSpy.mock.calls.some((c) => c[0] === "unhandledRejection")).toBe(true);
    expect(onceSpy.mock.calls.some((c) => c[0] === "uncaughtException")).toBe(true);
  });

  it("F-39: buildSessionCookieHeader ignores untrusted x-forwarded-proto when TRUST_PROXY !== 'true'", () => {
    process.env["NODE_ENV"] = "development";
    delete process.env["TRUST_PROXY"];
    const req = new Request("http://localhost:3001/api/auth/verify-2fa", {
      headers: { "x-forwarded-proto": "https" },
    });
    const cookie = buildSessionCookieHeader("tok_abc", req);
    expect(cookie).not.toContain("; Secure");

    process.env["TRUST_PROXY"] = "true";
    const trustedCookie = buildSessionCookieHeader("tok_abc", req);
    expect(trustedCookie).toContain("; Secure");
  });
});
