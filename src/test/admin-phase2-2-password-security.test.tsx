import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { handleFetchApi } from "@/server/ordersApi";
import { resetEndpointRateLimits } from "@/server/middleware/rateLimit";
import { resetOtpRateLimits } from "@/server/authServerApi";
import { hashPassword, hashVerificationCode, sha256, verifyPassword } from "@/server/crypto";
import * as dbModule from "@/server/db";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as otpRepo from "@/server/db/repositories/otpRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as emailModule from "@/server/email";
import * as authApi from "@/admin/services/authApi";

const ADMIN_EMAIL = "hr@hvvertex.in";
const CURRENT_PASS = "CurrentAdminPass!2026";
const NEW_PASS = "NextStrongAdminPass!2027";
const CUSTOMER_EMAIL = "buyer@example.com";

describe("Phase 2.2: Admin Change-Password & Hardened Password Reset", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetEndpointRateLimits();
    resetOtpRateLimits();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetEndpointRateLimits();
    resetOtpRateLimits();
  });

  async function mockAdminSession(sessionToken: string, sessionId = "sess_current_admin") {
    const pwHash = await hashPassword(CURRENT_PASS);
    const adminUser = {
      id: "admin-1",
      name: "HR Admin",
      fullName: "HR Admin",
      email: ADMIN_EMAIL,
      phone: "+919999999999",
      role: "ADMIN" as const,
      status: "ACTIVE" as const,
      isActive: true,
      mfaEnabled: true,
      emailVerified: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      passwordHash: pwHash,
    };

    const sessions = new Map<string, any>([
      [
        sha256(sessionToken),
        {
          id: sessionId,
          userId: adminUser.id,
          tokenHash: sha256(sessionToken),
          role: "ADMIN",
          expiresAt: new Date(Date.now() + 86_400_000),
          createdAt: new Date(),
          lastActiveAt: new Date(),
        },
      ],
      [
        sha256("other_device_token"),
        {
          id: "sess_other_device",
          userId: adminUser.id,
          tokenHash: sha256("other_device_token"),
          role: "ADMIN",
          expiresAt: new Date(Date.now() + 86_400_000),
          createdAt: new Date(),
          lastActiveAt: new Date(),
        },
      ],
    ]);

    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockImplementation(async (hash: string) => {
      return sessions.get(hash) || null;
    });
    vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
    vi.spyOn(userRepo, "findUserById").mockImplementation(async (id: string) => {
      return id === adminUser.id ? adminUser : null;
    });

    return { adminUser, sessions };
  }

  it("1, 7, 8, 9. Valid current password updates PBKDF2-SHA512 hash, revokes other sessions while keeping current session, and records PASSWORD_CHANGED audit log", async () => {
    const currentToken = "live_admin_current_tok";
    const { adminUser, sessions } = await mockAdminSession(currentToken, "sess_current_admin");

    let persistedPasswordHash = "";
    const querySpy = vi
      .spyOn(dbModule, "query")
      .mockImplementation(async (sql: string, params?: any[]) => {
        if (sql.includes("UPDATE users SET password_hash")) {
          persistedPasswordHash = String(params?.[0] || "");
        }
        return { rows: [], rowCount: 1 } as any;
      });

    const revokeOtherSpy = vi
      .spyOn(sessionRepo, "deleteOtherUserSessions")
      .mockImplementation(async (userId: string, keepSessionId: string) => {
        expect(userId).toBe(adminUser.id);
        expect(keepSessionId).toBe("sess_current_admin");
        for (const [k, s] of sessions.entries()) {
          if (s.userId === userId && s.id !== keepSessionId) {
            sessions.delete(k);
          }
        }
      });

    const auditSpy = vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue({
      id: "aud-1",
      action: "PASSWORD_CHANGED",
      entityType: "USER",
      entityId: adminUser.id,
      details: {},
      timestamp: new Date().toISOString(),
    });

    const resp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://admin.hvvertex.in",
          Cookie: `vertex_admin_session_token=${currentToken}`,
        },
        body: JSON.stringify({
          currentPassword: CURRENT_PASS,
          newPassword: NEW_PASS,
          confirmPassword: NEW_PASS,
        }),
      }),
    );

    expect(resp?.status).toBe(200);
    const data = await resp?.json();
    expect(data.success).toBe(true);
    expect(querySpy).toHaveBeenCalled();
    expect(persistedPasswordHash.startsWith("pbkdf2:sha512:220000:")).toBe(true);
    expect(await verifyPassword(NEW_PASS, persistedPasswordHash)).toBe(true);
    expect(await verifyPassword(CURRENT_PASS, persistedPasswordHash)).toBe(false);

    // Other session revoked; current verified session preserved
    expect(revokeOtherSpy).toHaveBeenCalledWith(adminUser.id, "sess_current_admin");
    expect(sessions.has(sha256("other_device_token"))).toBe(false);
    expect(sessions.has(sha256(currentToken))).toBe(true);

    // Audit log written with PASSWORD_CHANGED and zero plaintext secrets
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "PASSWORD_CHANGED",
        entityType: "USER",
        entityId: adminUser.id,
        actorEmail: ADMIN_EMAIL,
        actorRole: "ADMIN",
      }),
    );
    const auditDetailsSerialized = JSON.stringify(auditSpy.mock.calls[0]?.[0] || {});
    expect(auditDetailsSerialized).not.toContain(CURRENT_PASS);
    expect(auditDetailsSerialized).not.toContain(NEW_PASS);
  });

  it("2. Incorrect current password is rejected with 401 and makes zero DB or session changes", async () => {
    const currentToken = "live_admin_wrong_curr";
    await mockAdminSession(currentToken);

    const querySpy = vi
      .spyOn(dbModule, "query")
      .mockResolvedValue({ rows: [], rowCount: 0 } as any);
    const revokeSpy = vi.spyOn(sessionRepo, "deleteOtherUserSessions").mockResolvedValue(undefined);
    const auditSpy = vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);

    const resp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://admin.hvvertex.in",
          Cookie: `vertex_admin_session_token=${currentToken}`,
        },
        body: JSON.stringify({
          currentPassword: "WrongCurrentPassword!999",
          newPassword: NEW_PASS,
          confirmPassword: NEW_PASS,
        }),
      }),
    );

    expect(resp?.status).toBe(401);
    const data = await resp?.json();
    expect(data.success).toBe(false);
    expect(data.error).toMatch(/incorrect/i);
    expect(querySpy).not.toHaveBeenCalled();
    expect(revokeSpy).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it("3. Weak new password is rejected with 400", async () => {
    const currentToken = "live_admin_weak_pw";
    await mockAdminSession(currentToken);
    const querySpy = vi
      .spyOn(dbModule, "query")
      .mockResolvedValue({ rows: [], rowCount: 0 } as any);

    const resp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://admin.hvvertex.in",
          Cookie: `vertex_admin_session_token=${currentToken}`,
        },
        body: JSON.stringify({
          currentPassword: CURRENT_PASS,
          newPassword: "123",
          confirmPassword: "123",
        }),
      }),
    );

    expect(resp?.status).toBe(400);
    const data = await resp?.json();
    expect(data.success).toBe(false);
    expect(data.error).toMatch(/at least 8 characters/i);
    expect(querySpy).not.toHaveBeenCalled();
  });

  it("4. Password confirmation mismatch is rejected with 400", async () => {
    const currentToken = "live_admin_mismatch";
    await mockAdminSession(currentToken);
    const querySpy = vi
      .spyOn(dbModule, "query")
      .mockResolvedValue({ rows: [], rowCount: 0 } as any);

    const resp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://admin.hvvertex.in",
          Cookie: `vertex_admin_session_token=${currentToken}`,
        },
        body: JSON.stringify({
          currentPassword: CURRENT_PASS,
          newPassword: NEW_PASS,
          confirmPassword: "DifferentConfirmPass!1",
        }),
      }),
    );

    expect(resp?.status).toBe(400);
    const data = await resp?.json();
    expect(data.success).toBe(false);
    expect(data.error).toMatch(/do not match/i);
    expect(querySpy).not.toHaveBeenCalled();
  });

  it("5 & 6. Unauthenticated (401) and non-Admin (403) requests to POST /api/auth/change-password are rejected", async () => {
    const unauthResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: CURRENT_PASS,
          newPassword: NEW_PASS,
          confirmPassword: NEW_PASS,
        }),
      }),
    );
    expect(unauthResp?.status).toBe(401);

    const custToken = "live_customer_cookie_tok";
    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
      id: "sess_cust_1",
      userId: "cust-1",
      tokenHash: sha256(custToken),
      role: "CUSTOMER",
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: new Date(),
      lastActiveAt: new Date(),
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValue({
      id: "cust-1",
      name: "Buyer",
      fullName: "Buyer",
      email: CUSTOMER_EMAIL,
      phone: "+919000000001",
      role: "CUSTOMER",
      status: "ACTIVE",
      isActive: true,
      mfaEnabled: false,
      emailVerified: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      passwordHash: "",
    });
    vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);

    const custResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://admin.hvvertex.in",
          Cookie: `vertex_admin_session_token=${custToken}`,
        },
        body: JSON.stringify({
          currentPassword: CURRENT_PASS,
          newPassword: NEW_PASS,
          confirmPassword: NEW_PASS,
        }),
      }),
    );
    expect(custResp?.status).toBe(403);
  });

  it("10. Reset rate limiting: POST /api/auth/reset-password enforces IP rate limit (429)", async () => {
    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue(null);

    for (let i = 0; i < 5; i++) {
      const resp = await handleFetchApi(
        new Request("https://admin.hvvertex.in/api/auth/reset-password", {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.42" },
          body: JSON.stringify({
            challengeId: "pwd_missing_1",
            code: "123456",
            newPassword: NEW_PASS,
          }),
        }),
      );
      expect(resp?.status).toBe(400);
    }

    const blocked = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.42" },
        body: JSON.stringify({
          challengeId: "pwd_missing_1",
          code: "123456",
          newPassword: NEW_PASS,
        }),
      }),
    );
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("Retry-After")).toBeTruthy();
  });

  it("11 & 12. Expired OTP and Reused OTP are both rejected for password reset (single-use)", async () => {
    let activeResetChallenge: any = {
      challengeId: "pwd_single_use_1",
      userId: "admin-1",
      email: ADMIN_EMAIL,
      role: "ADMIN",
      purpose: "PASSWORD_RESET",
      codeHash: hashVerificationCode("445566"),
      expiresAt: Date.now() + 300_000,
      attemptsRemaining: 5,
      lastSentAt: Date.now(),
      resendCooldownSeconds: 30,
    };

    vi.spyOn(otpRepo, "findOtpChallenge").mockImplementation(async (id: string) => {
      if (id === "pwd_expired_1") {
        return {
          challengeId: id,
          userId: "admin-1",
          email: ADMIN_EMAIL,
          role: "ADMIN",
          purpose: "PASSWORD_RESET",
          codeHash: hashVerificationCode("778899"),
          expiresAt: Date.now() - 5_000,
          attemptsRemaining: 5,
          lastSentAt: Date.now() - 100_000,
          resendCooldownSeconds: 30,
        };
      }
      if (id === "pwd_single_use_1") return activeResetChallenge;
      return null;
    });
    vi.spyOn(otpRepo, "deleteOtpChallenge").mockImplementation(async (id: string) => {
      if (id === "pwd_single_use_1") activeResetChallenge = null;
    });
    vi.spyOn(dbModule, "query").mockResolvedValue({ rows: [], rowCount: 1 } as any);
    vi.spyOn(sessionRepo, "deleteUserSessions").mockResolvedValue(undefined);
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);

    const expiredResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.71" },
        body: JSON.stringify({
          challengeId: "pwd_expired_1",
          code: "778899",
          newPassword: NEW_PASS,
        }),
      }),
    );
    expect(expiredResp?.status).toBe(400);
    const expiredData = await expiredResp?.json();
    expect(expiredData.error).toMatch(/expired/i);

    const firstResetResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.72" },
        body: JSON.stringify({
          challengeId: "pwd_single_use_1",
          code: "445566",
          newPassword: NEW_PASS,
        }),
      }),
    );
    expect(firstResetResp?.status).toBe(200);
    expect(activeResetChallenge).toBeNull();

    // Second attempt replaying the already-used OTP fails
    const replayResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.73" },
        body: JSON.stringify({
          challengeId: "pwd_single_use_1",
          code: "445566",
          newPassword: "AnotherPassword!2028",
        }),
      }),
    );
    expect(replayResp?.status).toBe(400);
    const replayData = await replayResp?.json();
    expect(replayData.success).toBe(false);
    expect(replayData.error).toMatch(/expired or is invalid/i);
  });

  it("13. Wrong OTP purpose: PASSWORD_RESET OTP cannot verify login-2fa or resend-2fa, and LOGIN_2FA OTP cannot reset password", async () => {
    vi.spyOn(otpRepo, "findOtpChallenge").mockImplementation(async (id: string) => {
      if (id === "ch_reset_purpose") {
        return {
          challengeId: id,
          userId: "admin-1",
          email: ADMIN_EMAIL,
          role: "ADMIN",
          purpose: "PASSWORD_RESET",
          codeHash: hashVerificationCode("112233"),
          expiresAt: Date.now() + 300_000,
          attemptsRemaining: 5,
          lastSentAt: Date.now() - 120_000,
          resendCooldownSeconds: 30,
        };
      }
      if (id === "ch_login_purpose") {
        return {
          challengeId: id,
          userId: "admin-1",
          email: ADMIN_EMAIL,
          role: "ADMIN",
          purpose: "LOGIN_2FA",
          codeHash: hashVerificationCode("332211"),
          expiresAt: Date.now() + 300_000,
          attemptsRemaining: 5,
          lastSentAt: Date.now(),
          resendCooldownSeconds: 30,
        };
      }
      return null;
    });

    const verifyLoginWithResetOtp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/verify-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.81" },
        body: JSON.stringify({ challengeId: "ch_reset_purpose", code: "112233" }),
      }),
    );
    expect(verifyLoginWithResetOtp?.status).toBe(401);
    const loginErr = await verifyLoginWithResetOtp?.json();
    expect(loginErr.error).toMatch(/purpose/i);

    const resend2faOnReset = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/resend-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.81" },
        body: JSON.stringify({ challengeId: "ch_reset_purpose" }),
      }),
    );
    expect(resend2faOnReset?.status).toBe(400);

    const resetWithLoginOtp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.82" },
        body: JSON.stringify({
          challengeId: "ch_login_purpose",
          code: "332211",
          newPassword: NEW_PASS,
        }),
      }),
    );
    expect(resetWithLoginOtp?.status).toBe(400);
    const resetErr = await resetWithLoginOtp?.json();
    expect(resetErr.error).toMatch(/purpose/i);
  });

  it("14. No fake/simulated success and no email existence leak on forgot-password", async () => {
    // 1. Unknown email vs existing non-ADMIN customer must yield identical non-leaking generic response
    vi.spyOn(userRepo, "findUserByEmail").mockImplementation(async (email: string) => {
      if (email === CUSTOMER_EMAIL) {
        return {
          id: "cust-1",
          name: "Buyer",
          fullName: "Buyer",
          email: CUSTOMER_EMAIL,
          phone: "+919000000001",
          role: "CUSTOMER",
          status: "ACTIVE",
          isActive: true,
          mfaEnabled: false,
          emailVerified: true,
          createdAt: "2026-01-01T00:00:00.000Z",
          passwordHash: "",
        };
      }
      return null;
    });
    const sendEmailSpy = vi.spyOn(emailModule, "sendPasswordResetEmail");

    const unknownResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.91" },
        body: JSON.stringify({ email: "nobody@example.com" }),
      }),
    );
    const nonAdminResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.92" },
        body: JSON.stringify({ email: CUSTOMER_EMAIL }),
      }),
    );

    const unknownBody = await unknownResp?.json();
    const nonAdminBody = await nonAdminResp?.json();
    expect(unknownResp?.status).toBe(200);
    expect(nonAdminResp?.status).toBe(200);
    expect(unknownBody).toEqual(nonAdminBody);
    expect(unknownBody.challengeId).toBeUndefined();
    expect(sendEmailSpy).not.toHaveBeenCalled();

    // 2. Frontend changePassword sends credentials: "include" and propagates errors without simulating success
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, error: "Server offline" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(
      authApi.changePassword({
        currentPassword: CURRENT_PASS,
        newPassword: NEW_PASS,
        confirmPassword: NEW_PASS,
      }),
    ).rejects.toMatchObject({ status: 500 });
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/auth/change-password",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
  });
});
