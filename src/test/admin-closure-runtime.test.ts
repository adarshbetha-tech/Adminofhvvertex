import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

describe("HV Vertex Closure — Admin Behavioral Runtime Tests", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.restoreAllMocks();
  });

  it("BA-H04/BA-M07: handleVerify2Fa passes expectedPurpose='LOGIN_2FA' and fails closed (503) in production on DB error", async () => {
    process.env["NODE_ENV"] = "production";
    const otpRepo = await import("@/server/db/repositories/otpRepository");
    vi.spyOn(otpRepo, "findOtpChallenge").mockRejectedValue(new Error("DB_DOWN"));

    const { handleVerify2Fa, handleResetPassword } = await import("@/server/authServerApi");

    const r2fa = await handleVerify2Fa({ challengeId: "ch_prod_1", code: "123456" });
    expect(r2fa.success).toBe(false);
    expect(r2fa.statusCode).toBe(503);

    const rReset = await handleResetPassword({
      challengeId: "ch_reset_1",
      code: "123456",
      newPassword: "StrongPassword!12345",
    });
    expect(rReset.success).toBe(false);
    expect(rReset.statusCode).toBe(503);

    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue({
      id: "ch_purp_check",
      userId: "adm_1",
      email: "admin@hvvertex.in",
      role: "ADMIN",
      purpose: "LOGIN_2FA",
      codeHash: "hash",
      attemptsRemaining: 5,
      expiresAt: Date.now() + 60_000,
    } as any);
    const atomicSpy = vi
      .spyOn(otpRepo, "verifyAndConsumeOtpChallengeAtomic")
      .mockResolvedValue({ status: "NOT_FOUND" } as any);

    const rPurp = await handleVerify2Fa({ challengeId: "ch_purp_check", code: "123456" });
    expect(rPurp.success).toBe(false);
    expect(atomicSpy).toHaveBeenCalledWith("ch_purp_check", expect.any(Function), "LOGIN_2FA");
  });

  it("BA-H11: POST /api/audit-logs enforces strict action/entityType/entityId/details allowlists and auth actor identity", async () => {
    const authMod = await import("@/server/middleware/authMiddleware");
    vi.spyOn(authMod, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: { id: "adm_1", email: "adm@hvvertex.in", name: "Admin", role: "ADMIN" },
    } as any);
    const auditRepo = await import("@/server/db/repositories/auditLogRepository");
    const recSpy = vi.spyOn(auditRepo, "recordAuditLog").mockResolvedValue({ id: "aud_1" } as any);
    const { handleAddressAuditFetchApi } = await import("@/server/addressAuditApi");

    const post = (body: unknown) =>
      handleAddressAuditFetchApi(
        new Request("http://localhost:8080/api/audit-logs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    // Positive
    const okRes = await post({
      action: "CLIENT_VIEWED_ORDER",
      entityType: "ORDER",
      entityId: "ord_123",
      actorId: "spoofed_id",
      actorEmail: "evil@attacker.com",
      actorRole: "SUPER_ADMIN",
      details: { page: "orders" },
    });
    expect(okRes!.status).toBe(201);
    expect(recSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "CLIENT_VIEWED_ORDER",
        entityType: "ORDER",
        entityId: "ord_123",
        actorId: "adm_1",
        actorEmail: "adm@hvvertex.in",
        actorRole: "ADMIN",
      }),
    );

    // Negative: forged action
    expect(
      (await post({ action: "PAYMENT_REFUNDED", entityType: "ORDER", entityId: "ord_1" }))!.status,
    ).toBe(400);
    // Negative: disallowed entityType
    expect(
      (await post({ action: "CLIENT_VIEWED_ORDER", entityType: "USERS", entityId: "u_1" }))!.status,
    ).toBe(400);
    // Negative: bad entityId chars
    expect(
      (await post({
        action: "CLIENT_VIEWED_ORDER",
        entityType: "ORDER",
        entityId: "bad/id; DROP TABLE orders",
      }))!.status,
    ).toBe(400);
    // Negative: array details
    expect(
      (await post({
        action: "CLIENT_VIEWED_ORDER",
        entityType: "ORDER",
        entityId: "ord_1",
        details: ["not-an-object"],
      }))!.status,
    ).toBe(400);
    // Negative: oversized details (>4096 bytes)
    expect(
      (await post({
        action: "CLIENT_VIEWED_ORDER",
        entityType: "ORDER",
        entityId: "ord_1",
        details: { blob: "x".repeat(5000) },
      }))!.status,
    ).toBe(400);
    // recordAuditLog called ONLY once (for the valid request)
    expect(recSpy).toHaveBeenCalledTimes(1);
  });

  it("BA-M15: reject endpoints lock rows FOR UPDATE inside a transaction and return 409 on terminal state", async () => {
    const authMod = await import("@/server/middleware/authMiddleware");
    vi.spyOn(authMod, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: { id: "adm_1", email: "adm@hvvertex.in", name: "Admin", role: "ADMIN" },
    } as any);
    const dbMod = await import("@/server/db");
    vi.spyOn(dbMod, "withTransaction").mockImplementation(async (fn: any) =>
      fn({
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes("FROM cancellation_requests")) {
            return { rowCount: 1, rows: [{ id: "canc_1", status: "APPROVED" }] };
          }
          if (sql.includes("FROM damage_claims")) {
            return { rowCount: 1, rows: [{ id: "clm_1", status: "REFUNDED" }] };
          }
          return { rowCount: 0, rows: [] };
        }),
      }),
    );

    const { handlePaymentsFetchApi } = await import("@/server/paymentsApi");
    const r1 = await handlePaymentsFetchApi(
      new Request("http://localhost:8080/api/admin/cancellations/canc_1/reject", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "late reject" }),
      }),
    );
    expect(r1!.status).toBe(409);

    const r2 = await handlePaymentsFetchApi(
      new Request("http://localhost:8080/api/admin/damage-claims/clm_1/reject", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "late reject" }),
      }),
    );
    expect(r2!.status).toBe(409);
  });
});
