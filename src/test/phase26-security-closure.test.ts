import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { updateOrderStatusInDb } from "../server/db/repositories/orderRepository";
import * as dbIndex from "../server/db/index";
import * as otpRepo from "../server/db/repositories/otpRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import * as emailService from "../server/email/emailService";
import { handleResend2Fa, handleLoginStep1, handleForgotPassword } from "../server/authServerApi";
import { handleFetchApi } from "../server/ordersApi";
import { createProduct, updateProduct } from "../server/db/repositories/catalogRepository";
import { reloadCashfreeEnv } from "../server/payments/cashfreeClient";
import { registerGracefulShutdownHooks } from "../server";
import * as fs from "node:fs";
import * as path from "node:path";

describe("Phase 26 Admin Security Closure Regression Tests", () => {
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

  it("F-04: direct repository caller omitting _allowManualPaymentStatus cannot cancel PAID order with REFUNDED", async () => {
    const mockClient = {
      query: vi.fn(async (sql: string) => {
        if (/SELECT \* FROM orders WHERE id = \$1/i.test(sql)) {
          return {
            rowCount: 1,
            rows: [
              {
                id: "ord_p26_paid",
                order_number: "HV-P26PAID",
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
    vi.spyOn(dbIndex, "query").mockResolvedValue({
      rowCount: 1,
      rows: [{ id: "p_1", price: 100, mrp: 120, unit: "1 Piece", name: "Bolt", slug: "bolt" }],
    } as any);
    vi.spyOn(dbIndex, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));

    // Omitted flag -> MUST fail closed
    const resOmitted = await updateOrderStatusInDb("ord_p26_paid", {
      orderStatus: "CANCELLED",
      paymentStatus: "REFUNDED",
    });
    expect(resOmitted.success).toBe(false);
    expect(resOmitted.error).toContain("Cannot cancel PAID order without refund processing");
  });

  it("F-05: handleResend2Fa refuses to send email or mutate in-memory state when PG persistence fails in prod", async () => {
    process.env["NODE_ENV"] = "production";
    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue({
      challengeId: "chl_p26_1",
      userId: "adm_1",
      email: "admin@example.com",
      role: "ADMIN",
      purpose: "LOGIN_2FA",
      codeHash: "s256:aa:bb",
      expiresAt: Date.now() + 300_000,
      attemptsRemaining: 2,
      lastSentAt: Date.now() - 120_000,
      resendCooldownSeconds: 30,
    } as any);
    vi.spyOn(otpRepo, "checkAndConsumeSlidingWindowRateLimits").mockResolvedValue({
      allowed: true,
    } as any);
    vi.spyOn(otpRepo, "createOtpChallenge").mockRejectedValue(new Error("PG write failure"));
    const sendSpy = vi.spyOn(emailService, "sendOtpEmail");

    const res = await handleResend2Fa({ challengeId: "chl_p26_1" }, "203.0.113.5");
    expect(res.success).toBe(false);
    expect(res.statusCode).toBe(503);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it("F-05: handleResend2Fa rejects exhausted attemptsRemaining without resetting to 5", async () => {
    process.env["NODE_ENV"] = "production";
    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue({
      challengeId: "chl_exhausted",
      userId: "adm_1",
      email: "admin@example.com",
      role: "ADMIN",
      purpose: "LOGIN_2FA",
      codeHash: "s256:aa:bb",
      expiresAt: Date.now() + 300_000,
      attemptsRemaining: 0,
      lastSentAt: Date.now() - 120_000,
      resendCooldownSeconds: 30,
    } as any);
    const res = await handleResend2Fa({ challengeId: "chl_exhausted" }, "203.0.113.5");
    expect(res.success).toBe(false);
    expect(res.statusCode).toBe(429);
  });

  it("F-05 & F-21: handleLoginStep1 and handleForgotPassword emit 503 on PG outage in production", async () => {
    process.env["NODE_ENV"] = "production";
    vi.spyOn(userRepo, "findUserByEmail").mockRejectedValue(new Error("DB offline"));

    const rLogin = await handleLoginStep1(
      { email: "admin@example.com", password: "Password123!" },
      "203.0.113.9",
    );
    expect(rLogin.success).toBe(false);
    expect(rLogin.statusCode).toBe(503);

    const rForgot = await handleForgotPassword({ email: "admin@example.com" }, "203.0.113.10");
    expect(rForgot.success).toBe(false);
    expect(rForgot.statusCode).toBe(503);
  });

  it("F-13: Admin reloadCashfreeEnv normalizes whitespace/case for NODE_ENV=production", () => {
    process.env["NODE_ENV"] = "  PRODUCTION ";
    delete process.env["VITEST"];
    const before = process.env["CASHFREE_SANDBOX_CLIENT_ID"];
    reloadCashfreeEnv(true);
    expect(process.env["CASHFREE_SANDBOX_CLIENT_ID"]).toBe(before);
  });

  it("F-14: /api/health/email returns 503 when unconfigured (no static 200 lie)", async () => {
    vi.spyOn(emailService, "getEmailProviderStatus").mockReturnValueOnce({
      provider: "DEV_LOGGER",
      providerMode: "smtp",
      activeProvider: "DEV_LOGGER",
      resendConfigured: false,
      resendFrom: "",
      smtpConfigured: false,
      smtpHost: "internal.mail.host",
      smtpQuotaCircuitBreakerActive: false,
      smtpQuotaResetInSeconds: 0,
    });
    const res = await handleFetchApi(new Request("http://localhost:3001/api/health/email"));
    expect(res!.status).toBe(503);
    expect(await res!.json()).toEqual({ status: "unavailable" });
  });

  it("F-22: createProduct rejects ₹1/zero/negative variant prices; updateProduct throws on invalid variant price", async () => {
    delete process.env["ALLOW_ONE_RUPEE_PRICE"];
    const mockClient = {
      query: vi.fn(async (sql: string) => {
        if (/SELECT id FROM categories/i.test(sql)) return { rowCount: 1, rows: [{ id: "cat_1" }] };
        if (/INSERT INTO products/i.test(sql))
          return { rowCount: 1, rows: [{ id: "p_1", slug: "s", name: "n", price: 100 }] };
        if (/SELECT \* FROM products WHERE id/i.test(sql))
          return { rowCount: 1, rows: [{ id: "p_1", price: 100, unit: "1 Piece" }] };
        if (/UPDATE products SET/i.test(sql)) return { rowCount: 1, rows: [{ id: "p_1" }] };
        return { rowCount: 0, rows: [] };
      }),
    };
    vi.spyOn(dbIndex, "query").mockResolvedValue({
      rowCount: 1,
      rows: [{ id: "p_1", price: 100, mrp: 120, unit: "1 Piece", name: "Bolt", slug: "bolt" }],
    } as any);
    vi.spyOn(dbIndex, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));

    await expect(
      createProduct({
        name: "Test Bolt",
        slug: "test-bolt",
        categoryId: "cat_1",
        price: 100,
        variants: [{ name: "Bad", sku: "BAD-1", price: 1 }],
      } as any),
    ).rejects.toThrow(/1\.00/);

    await expect(
      updateProduct("p_1", {
        variants: [{ name: "Zero", sku: "ZERO-1", price: 0 }],
      } as any),
    ).rejects.toThrow(/positive/i);
  });

  it("F-31: Admin registerGracefulShutdownHooks does not stack duplicate listeners", () => {
    const baseRej = process.listenerCount("unhandledRejection");
    const baseExc = process.listenerCount("uncaughtException");
    registerGracefulShutdownHooks({ force: true });
    registerGracefulShutdownHooks({ force: true });
    expect(process.listenerCount("unhandledRejection")).toBe(baseRej + 1);
    expect(process.listenerCount("uncaughtException")).toBe(baseExc + 1);
  });

  it("F-36: Admin ordersApi.ts contains zero Math.random() order ID generators", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src", "server", "ordersApi.ts"),
      "utf8",
    );
    expect(src).not.toContain("Math.random()");
  });
});
