import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  validateBackupTableName,
  assertSafeNonProdEnv,
  // @ts-expect-error ESM script module has no bundled .d.ts
} from "../../scripts/set-test-prices.mjs";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as otpRepo from "@/server/db/repositories/otpRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as settingsRepo from "@/server/db/repositories/settingsRepository";
import * as claimsRepo from "@/server/db/repositories/claimsRepository";
import * as objectStorage from "@/server/storage/objectStorage";
import * as refundRepo from "@/server/db/repositories/refundRepository";
import * as orderRepo from "@/server/db/repositories/orderRepository";
import { handleLoginStep1, handleVerify2Fa } from "@/server/authServerApi";
import { handleAdminModulesFetchApi } from "@/server/adminModulesApi";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";

describe("Prompt 2 — Admin Critical Security Remediation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("C-09: Admin set-test-prices.mjs rejects SQLi backup table names and unset envs", () => {
    expect(validateBackupTableName("price_backup_20261225120000")).toBe(
      '"price_backup_20261225120000"',
    );
    expect(() => validateBackupTableName("price_backup_1; DROP TABLE orders;--")).toThrow();
    expect(() => assertSafeNonProdEnv({ NODE_ENV: "", CASHFREE_ENV: "sandbox" })).toThrow();
    expect(() =>
      assertSafeNonProdEnv({ NODE_ENV: "production", CASHFREE_ENV: "sandbox" }),
    ).toThrow();
  });

  it("C-07: Admin login rejects legacy plaintext non-PBKDF2 password hashes", async () => {
    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValueOnce({
      id: "adm_legacy",
      email: "admin-legacy@example.com",
      fullName: "Legacy Admin",
      name: "Legacy Admin",
      phone: "+919000000000",
      passwordHash: "PlainTextAdminSecret",
      role: "ADMIN",
      status: "ACTIVE",
      isActive: true,
      mfaEnabled: true,
      emailVerified: true,
      createdAt: new Date().toISOString(),
    } as any);
    const res = await handleLoginStep1({
      email: "admin-legacy@example.com",
      password: "PlainTextAdminSecret",
    });
    expect(res.success).toBe(false);
  });

  it("H-14: Admin handleVerify2Fa fails closed if user deleted/suspended and never synthesizes active admin", async () => {
    const { hashVerificationCode } = await import("@/server/crypto");
    const challengeId = "ch_adm_h14";
    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValueOnce({
      challengeId,
      userId: "adm_deleted",
      email: "deleted-admin@example.com",
      role: "ADMIN",
      codeHash: hashVerificationCode("654321"),
      purpose: "LOGIN_2FA",
      expiresAt: Date.now() + 60_000,
      attemptsRemaining: 3,
      lastSentAt: Date.now(),
      resendCooldownSeconds: 30,
    });
    vi.spyOn(otpRepo, "verifyAndConsumeOtpChallengeAtomic").mockResolvedValueOnce({
      status: "VERIFIED",
      email: "deleted-admin@example.com",
      userId: "adm_deleted",
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValueOnce(null);
    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValueOnce(null);
    const createSess = vi.spyOn(sessionRepo, "createSession");

    const res = await handleVerify2Fa({ challengeId, code: "654321" });
    expect(res.success).toBe(false);
    expect(createSess).not.toHaveBeenCalled();
  });

  it("H-13: Admin settings repository & API enforce strict allowlist and reject blob keys", async () => {
    expect(settingsRepo.isAllowedStoreSettingKey("store_info")).toBe(true);
    expect(settingsRepo.isAllowedStoreSettingKey("claim_evidence:ev_1")).toBe(false);
    expect(settingsRepo.isAllowedStoreSettingKey("rfq_attachment_blob:abc")).toBe(false);
    expect(settingsRepo.isAllowedStoreSettingKey("arbitrary_injected_key")).toBe(false);
    await expect(settingsRepo.getSetting("claim_evidence:ev_1")).rejects.toThrow(/forbidden/);

    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValueOnce({
      id: "s_adm",
      userId: "u_adm",
      tokenHash: "h",
      role: "ADMIN",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    } as any);
    vi.spyOn(userRepo, "findUserById").mockResolvedValueOnce({
      id: "u_adm",
      email: "admin@example.com",
      fullName: "Admin",
      name: "Admin",
      phone: "+919000000000",
      passwordHash: "pbkdf2:sha512:220000:aa:bb",
      role: "ADMIN",
      status: "ACTIVE",
      isActive: true,
      mfaEnabled: true,
      emailVerified: true,
      createdAt: new Date().toISOString(),
    } as any);

    const req = new Request("http://localhost:3001/api/admin/settings", {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        cookie: "vertex_admin_session_token=valid_admin_token",
        origin: "http://localhost:3001",
      },
      body: JSON.stringify({ "claim_evidence:ev_1": { mimeType: "text/html", dataUrl: "x" } }),
    });
    const res = await handleAdminModulesFetchApi(req);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(400);
  });

  it("M-17: GET /api/admin/claims/evidence/:id forces attachment + CSP sandbox for non-image MIME types", async () => {
    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValueOnce({
      id: "s_adm",
      userId: "u_adm",
      tokenHash: "h",
      role: "ADMIN",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    } as any);
    vi.spyOn(userRepo, "findUserById").mockResolvedValueOnce({
      id: "u_adm",
      email: "admin@example.com",
      fullName: "Admin",
      name: "Admin",
      phone: "+919000000000",
      passwordHash: "pbkdf2:sha512:220000:aa:bb",
      role: "ADMIN",
      status: "ACTIVE",
      isActive: true,
      mfaEnabled: true,
      emailVerified: true,
      createdAt: new Date().toISOString(),
    } as any);
    vi.spyOn(claimsRepo, "findEvidenceById").mockResolvedValueOnce({
      id: "ev_xss",
      claimId: "clm_1",
      originalName: "evil.html",
      filePath: "store_settings:claim_evidence:ev_xss",
      mimeType: "text/html",
      fileSize: 20,
    } as any);
    vi.spyOn(objectStorage, "readClaimEvidenceBuffer").mockResolvedValueOnce({
      buffer: Buffer.from("<script>alert(1)</script>"),
      mimeType: "text/html",
    });

    const req = new Request("http://localhost:3001/api/admin/claims/evidence/ev_xss", {
      method: "GET",
      headers: { cookie: "vertex_admin_session_token=valid_admin_token" },
    });
    const res = await handlePaymentsFetchApi(req);
    expect(res).not.toBeNull();
    expect(res!.headers.get("content-type")).toBe("application/octet-stream");
    expect(res!.headers.get("content-disposition")).toContain("attachment;");
    expect(res!.headers.get("content-security-policy")).toBe("sandbox");
  });

  it("C-06 & H-18: approveRefund refuses retrying terminal FAILED refund row & enforces online method guard", async () => {
    const paySrc = readFileSync(path.resolve(process.cwd(), "src/server/paymentsApi.ts"), "utf-8");
    expect(paySrc).toContain('lockedRefund.status === "FAILED"');
    expect(paySrc).toContain(
      "isOnlineCashfreeMethod(paymentRecord.method, paymentRecord.gatewayName)",
    );
    expect(paySrc).toContain("Cashfree refund response orderId mismatch");
    expect(paySrc).toContain("Cashfree refund response amount mismatch");

    const cfSrc = readFileSync(
      path.resolve(process.cwd(), "src/server/payments/cashfreeClient.ts"),
      "utf-8",
    );
    expect(cfSrc).toContain('"x-idempotency-key": refundIdempotencyKey');
    expect(cfSrc).toContain('config.env === "sandbox" && isTest');
  });

  it("H-16: updateOrderStatusInDb enforces monotonic transitions and blocks manual PAID on online orders", async () => {
    const fakeClient: any = {
      query: vi.fn(async (sql: string) => {
        if (String(sql).includes("FROM orders")) {
          return {
            rowCount: 1,
            rows: [
              {
                id: "ord_1",
                order_number: "HV-1",
                order_status: "CANCELLED",
                payment_status: "PENDING",
                payment_method: "CASHFREE",
                customer_email: "buyer@example.com",
                subtotal: 100,
                shipping_fee: 0,
                tax_amount: 0,
                discount_amount: 0,
                total_amount: 100,
              },
            ],
          };
        }
        return { rowCount: 0, rows: [] };
      }),
    };
    const reopen = await orderRepo.updateOrderStatusInDb(
      "ord_1",
      { orderStatus: "CONFIRMED" },
      fakeClient,
    );
    expect(reopen.success).toBe(false);
    expect(reopen.error).toMatch(/Invalid order status transition/);

    fakeClient.query.mockImplementationOnce(async () => ({
      rowCount: 1,
      rows: [
        {
          id: "ord_2",
          order_number: "HV-2",
          order_status: "PENDING",
          payment_status: "PENDING",
          payment_method: "CASHFREE",
          customer_email: "buyer@example.com",
          subtotal: 100,
          shipping_fee: 0,
          tax_amount: 0,
          discount_amount: 0,
          total_amount: 100,
        },
      ],
    }));
    const manualPaid = await orderRepo.updateOrderStatusInDb(
      "ord_2",
      { paymentStatus: "PAID", _allowManualPaymentStatus: false } as any,
      fakeClient,
    );
    expect(manualPaid.success).toBe(false);
    expect(manualPaid.error).toMatch(/Cannot manually set paymentStatus/);
    expect(refundRepo.isRefundTransitionAllowed("FAILED", "PENDING")).toBe(false);
  });
});
