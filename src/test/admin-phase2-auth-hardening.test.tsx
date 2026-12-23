import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import { handleFetchApi } from "@/server/ordersApi";
import * as dbModule from "@/server/db";
import {
  isTestEnvironment,
  requireAdmin,
  requireAuth,
  validateSessionToken,
} from "@/server/middleware/authMiddleware";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as otpRepo from "@/server/db/repositories/otpRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as emailModule from "@/server/email";
import { hashPassword, hashVerificationCode, sha256, verifyPassword } from "@/server/crypto";
import AdminLogin from "@/admin/pages/Login";
import AdminUnauthorized from "@/admin/components/AdminUnauthorized";
import * as authApi from "@/admin/services/authApi";
import * as adminApi from "@/admin/services/adminApi";

const ADMIN_EMAIL = "hr@hvvertex.in";
const ADMIN_PASSWORD = "StrongAdminPassword!2026";
const CUSTOMER_EMAIL = "buyer@example.com";

describe("Phase 2: Admin Authentication Security Hardening", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    authApi.clearLocalAuthStorage();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("1. Valid ADMIN login: login-step1 + verify-2fa issues session & HttpOnly cookie, and client verifies via GET /api/auth/me", async () => {
    const pwHash = await hashPassword(ADMIN_PASSWORD);
    const adminRecord = {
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

    let savedOtpHash = "";
    let savedChallengeId = "";
    let savedSessionTokenHash = "";

    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue(adminRecord);
    vi.spyOn(userRepo, "findUserById").mockResolvedValue(adminRecord);
    vi.spyOn(otpRepo, "deleteOtpChallengesForEmail").mockResolvedValue(undefined);
    vi.spyOn(otpRepo, "createOtpChallenge").mockImplementation(async (c: any) => {
      savedOtpHash = c.codeHash;
      savedChallengeId = c.challengeId;
    });
    vi.spyOn(otpRepo, "findOtpChallenge").mockImplementation(async (id: string) => {
      if (id !== savedChallengeId) return null;
      return {
        challengeId: savedChallengeId,
        userId: adminRecord.id,
        email: ADMIN_EMAIL,
        role: "ADMIN",
        codeHash: savedOtpHash,
        expiresAt: Date.now() + 300_000,
        attemptsRemaining: 5,
        lastSentAt: Date.now(),
        resendCooldownSeconds: 60,
      };
    });
    vi.spyOn(otpRepo, "deleteOtpChallenge").mockResolvedValue(undefined);

    let sentOtp = "";
    vi.spyOn(emailModule, "sendOtpEmail").mockImplementation(async (options) => {
      sentOtp = options.otp;
      return { success: true, transport: "SMTP", recipientMasked: "h***@hvvertex.in" };
    });
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    vi.spyOn(sessionRepo, "createSession").mockImplementation(async (s: any) => {
      savedSessionTokenHash = s.tokenHash;
    });
    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockImplementation(async (h: string) => {
      if (h !== savedSessionTokenHash) return null;
      return {
        id: "sess_valid_admin",
        userId: adminRecord.id,
        tokenHash: h,
        role: "ADMIN",
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };
    });
    vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined as any);

    const step1Resp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/login-step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
      }),
    );
    expect(step1Resp?.status).toBe(200);
    const step1Data = await step1Resp?.json();
    expect(step1Data.success).toBe(true);
    expect(step1Data.step).toBe("2fa");
    expect(sentOtp).toMatch(/^\d{6}$/);

    const verifyResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/verify-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: step1Data.challengeId, code: sentOtp }),
      }),
    );
    expect(verifyResp?.status).toBe(200);
    const setCookie = verifyResp?.headers.get("Set-Cookie") || "";
    expect(setCookie).toContain("vertex_admin_session_token=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");

    const verifyData = await verifyResp?.json();
    expect(verifyData.success).toBe(true);
    expect(verifyData.user.role).toBe("ADMIN");

    // Client loginUser + verifyMfaLogin + getCurrentUser include credentials: "include"
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url: any, init?: RequestInit) => {
        expect(init?.credentials).toBe("include");
        if (url === "/api/auth/me") {
          return new Response(JSON.stringify({ success: true, user: verifyData.user }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      });

    const current = await authApi.getCurrentUser();
    expect(current.user.email).toBe(ADMIN_EMAIL);
    expect(current.user.role).toBe("ADMIN");
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("2. Invalid password is rejected and issues neither OTP challenge nor session", async () => {
    const pwHash = await hashPassword(ADMIN_PASSWORD);
    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue({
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
    });
    const createOtpSpy = vi.spyOn(otpRepo, "createOtpChallenge").mockResolvedValue(undefined);
    const createSessionSpy = vi.spyOn(sessionRepo, "createSession").mockResolvedValue(undefined);

    const resp = await handleFetchApi(
      new Request("http://localhost:3001/api/auth/login-step1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: "WrongPassword!123" }),
      }),
    );

    expect(resp?.status).toBe(401);
    const data = await resp?.json();
    expect(data.success).toBe(false);
    expect(createOtpSpy).not.toHaveBeenCalled();
    expect(createSessionSpy).not.toHaveBeenCalled();
  });

  it("3. Invalid OTP is rejected and sets no session cookie", async () => {
    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue({
      challengeId: "ch_wrong_otp_1",
      userId: "admin-1",
      email: ADMIN_EMAIL,
      role: "ADMIN",
      codeHash: hashVerificationCode("654321"),
      expiresAt: Date.now() + 300_000,
      attemptsRemaining: 5,
      lastSentAt: Date.now(),
      resendCooldownSeconds: 60,
    });
    const decSpy = vi.spyOn(otpRepo, "decrementOtpAttempts").mockResolvedValue(4);
    const createSessionSpy = vi.spyOn(sessionRepo, "createSession").mockResolvedValue(undefined);

    const resp = await handleFetchApi(
      new Request("http://localhost:3001/api/auth/verify-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: "ch_wrong_otp_1", code: "111111" }),
      }),
    );

    expect(resp?.status).toBe(401);
    expect(resp?.headers.get("Set-Cookie")).toBeNull();
    const data = await resp?.json();
    expect(data.success).toBe(false);
    expect(data.error).toMatch(/Incorrect verification code/i);
    expect(decSpy).toHaveBeenCalledTimes(1);
    expect(createSessionSpy).not.toHaveBeenCalled();
  });

  it("4. Expired OTP is rejected and does not create a session", async () => {
    vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue({
      challengeId: "ch_expired_otp_1",
      userId: "admin-1",
      email: ADMIN_EMAIL,
      role: "ADMIN",
      codeHash: hashVerificationCode("654321"),
      expiresAt: Date.now() - 1_000,
      attemptsRemaining: 5,
      lastSentAt: Date.now() - 400_000,
      resendCooldownSeconds: 60,
    });
    vi.spyOn(otpRepo, "deleteOtpChallenge").mockResolvedValue(undefined);
    const createSessionSpy = vi.spyOn(sessionRepo, "createSession").mockResolvedValue(undefined);

    const resp = await handleFetchApi(
      new Request("http://localhost:3001/api/auth/verify-2fa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: "ch_expired_otp_1", code: "654321" }),
      }),
    );

    expect(resp?.status).toBe(401);
    expect(resp?.headers.get("Set-Cookie")).toBeNull();
    const data = await resp?.json();
    expect(data.success).toBe(false);
    expect(data.error).toMatch(/expired/i);
    expect(createSessionSpy).not.toHaveBeenCalled();
  });

  it("5. Missing session returns 401 on GET /api/auth/me and causes adminApi to reject rather than return mocks", async () => {
    const req = new Request("http://localhost:3001/api/auth/me", { method: "GET" });
    const meResp = await handleFetchApi(req);
    expect(meResp?.status).toBe(401);

    // Even if localStorage has stale user JSON, getCurrentUser() & adminApi reject 401 and clear storage
    authApi.setStoredSession({
      id: "stale",
      email: ADMIN_EMAIL,
      fullName: "Stale",
      role: "ADMIN" as const,
      status: "ACTIVE" as const,
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify({ success: false, error: "Authentication required." }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
    );

    await expect(authApi.getCurrentUser()).rejects.toMatchObject({ status: 401 });
    expect(authApi.getStoredSession()).toBeNull();

    await expect(adminApi.getAdminProducts()).rejects.toMatchObject({ status: 401 });
    await expect(adminApi.getAdminOrders()).rejects.toMatchObject({ status: 401 });
  });

  it("6. Expired server session returns 401 and deletes the expired session record", async () => {
    const rawToken = "valid_looking_but_expired_token";
    const deleteSpy = vi.spyOn(sessionRepo, "deleteSession").mockResolvedValue(undefined as any);
    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
      id: "sess_expired",
      userId: "admin-1",
      tokenHash: sha256(rawToken),
      role: "ADMIN",
      expiresAt: new Date(Date.now() - 60_000),
      createdAt: new Date(Date.now() - 86_400_000),
      lastActiveAt: new Date(Date.now() - 60_000),
    });

    const authRes = await validateSessionToken(rawToken);
    expect(authRes.authenticated).toBe(false);
    if (!authRes.authenticated) {
      expect(authRes.status).toBe(401);
      expect(authRes.error).toMatch(/expired/i);
    }
    expect(deleteSpy).toHaveBeenCalledWith("sess_expired");
  });

  it("7. Non-ADMIN user is rejected with 403 by requireAdmin, /api/auth/me, getCurrentUser, and adminApi", async () => {
    const customerToken = "real_customer_session_token";
    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
      id: "sess_cust",
      userId: "cust-1",
      tokenHash: sha256(customerToken),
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
      role: "CUSTOMER" as const,
      status: "ACTIVE" as const,
      isActive: true,
      mfaEnabled: false,
      emailVerified: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      passwordHash: "",
    });
    vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined as any);

    const req = new Request("http://localhost:3001/api/auth/me", {
      method: "GET",
      headers: { Cookie: `vertex_admin_session_token=${customerToken}` },
    });
    const adminCheck = await requireAdmin(req);
    expect(adminCheck.authenticated).toBe(false);
    if (!adminCheck.authenticated) {
      expect(adminCheck.status).toBe(403);
    }

    const meResp = await handleFetchApi(req);
    expect(meResp?.status).toBe(403);

    // Frontend rejects non-ADMIN /api/auth/me payload and 403 admin API responses
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            user: { id: "cust-1", email: CUSTOMER_EMAIL, role: "CUSTOMER" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    await expect(authApi.getCurrentUser()).rejects.toMatchObject({ status: 403 });
    expect(authApi.getStoredSession()).toBeNull();

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify({ success: false, error: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
    );
    await expect(adminApi.getAdminCustomers()).rejects.toSatisfy(
      (e: unknown) => adminApi.isAdminAuthError(e) && (e as { status: number }).status === 403,
    );
  });

  it("8. Demo tokens and UI demo credentials controls are completely rejected and removed", async () => {
    for (const demoTok of ["admin-test-token", "mock-admin-token", "test_admin_local"]) {
      const res = await validateSessionToken(demoTok);
      expect(res.authenticated).toBe(false);
      if (!res.authenticated) {
        expect(res.status).toBe(401);
      }
    }

    // Frontend storage never seeds or accepts demo tokens
    localStorage.setItem("vertex_admin_session_token", "admin-test-token");
    localStorage.setItem(
      "vertex_admin_user_session",
      JSON.stringify({ id: "admin-01", email: "demo@example.com", role: "ADMIN" }),
    );
    expect(authApi.getStoredSession()).toBeNull();
    expect(localStorage.getItem("vertex_admin_session_token")).toBeNull();

    authApi.setStoredSession({
      id: "admin-1",
      email: ADMIN_EMAIL,
      fullName: "Admin",
      role: "ADMIN" as const,
      status: "ACTIVE" as const,
    });
    expect(localStorage.getItem("vertex_admin_session_token")).toBeNull();

    // AdminLogin UI must not render Demo Credentials or Auto-Fill controls
    render(<AdminLogin onLoginSuccess={vi.fn()} />);
    expect(screen.queryByText(/Demo Credentials/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Auto-Fill/i })).toBeNull();

    cleanup();
    render(<AdminUnauthorized errorStatus={401} onNavigateLogin={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Local Demo/i })).toBeNull();

    // Production guard: isTestEnvironment requires VITEST === "true" and false in production
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VITEST", "");
    expect(isTestEnvironment()).toBe(false);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VITEST", "true");
    expect(isTestEnvironment()).toBe(false);
  });

  it("9. X-Admin-Role header spoofing is rejected by backend middleware and stripped by adminApi", async () => {
    const req = new Request("http://localhost:3001/api/admin/dashboard-stats", {
      method: "GET",
      headers: {
        "X-Admin-Role": "ADMIN",
        "X-Admin-Email": "attacker@example.com",
      },
    });
    const authRes = await requireAuth(req);
    expect(authRes.authenticated).toBe(false);
    if (!authRes.authenticated) {
      expect(authRes.status).toBe(401);
    }

    const adminRes = await requireAdmin(req);
    expect(adminRes.authenticated).toBe(false);
    if (!adminRes.authenticated) {
      expect(adminRes.status).toBe(401);
    }

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true, stats: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    localStorage.setItem("vertex_admin_session_token", "mock-admin-token");
    await adminApi.getAdminDashboardStats();
    const [, calledInit] = fetchSpy.mock.calls[0]!;
    expect(calledInit?.credentials).toBe("include");
    const sentHeaders = new Headers(calledInit?.headers);
    expect(sentHeaders.has("X-Admin-Role")).toBe(false);
    expect(sentHeaders.has("Authorization")).toBe(false);
  });

  it("10. HttpOnly cookie-based session verification honors vertex_admin_session_token and ignores Store cookie", async () => {
    const adminCookieTok = "real_admin_httponly_cookie_tok";
    const adminRecord = {
      id: "admin-cookie-1",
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
      passwordHash: "",
    };

    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockImplementation(async (hash: string) => {
      if (hash !== sha256(adminCookieTok)) return null;
      return {
        id: "sess_cookie_admin",
        userId: adminRecord.id,
        tokenHash: hash,
        role: "ADMIN",
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValue(adminRecord);
    vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined as any);

    // Store cookie alone must fail
    const storeOnlyResp = await handleFetchApi(
      new Request("http://localhost:3001/api/auth/me", {
        method: "GET",
        headers: { Cookie: `vertex_session_token=${adminCookieTok}` },
      }),
    );
    expect(storeOnlyResp?.status).toBe(401);

    // Admin HttpOnly cookie succeeds
    const adminResp = await handleFetchApi(
      new Request("http://localhost:3001/api/auth/me", {
        method: "GET",
        headers: {
          Cookie: `vertex_session_token=store_tok; vertex_admin_session_token=${adminCookieTok}`,
        },
      }),
    );
    expect(adminResp?.status).toBe(200);
    const data = await adminResp?.json();
    expect(data.success).toBe(true);
    expect(data.user.email).toBe(ADMIN_EMAIL);
    expect(data.user.role).toBe("ADMIN");
  });

  it("11. Logout invalidates the HttpOnly cookie and server session both server-side and client-side", async () => {
    const liveToken = "live_admin_cookie_tok_logout";
    let revoked = false;

    vi.spyOn(sessionRepo, "deleteSessionByTokenHash").mockImplementation(async (hash: string) => {
      if (hash === sha256(liveToken)) {
        revoked = true;
        return true;
      }
      return false;
    });
    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockImplementation(async (hash: string) => {
      if (revoked || hash !== sha256(liveToken)) return null;
      return {
        id: "sess_logout_1",
        userId: "admin-1",
        tokenHash: hash,
        role: "ADMIN",
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };
    });

    const logoutResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/logout", {
        method: "POST",
        headers: {
          Origin: "https://admin.hvvertex.in",
          Cookie: `vertex_admin_session_token=${liveToken}`,
        },
      }),
    );
    expect(logoutResp?.status).toBe(200);
    expect(revoked).toBe(true);
    const clearCookie = logoutResp?.headers.get("Set-Cookie") || "";
    expect(clearCookie).toContain("vertex_admin_session_token=;");
    expect(clearCookie).toContain("Max-Age=0");
    expect(clearCookie).toContain("HttpOnly");

    const afterMeResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/me", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${liveToken}` },
      }),
    );
    expect(afterMeResp?.status).toBe(401);

    // Frontend logoutUser sends POST /api/auth/logout with credentials: "include" even with no localStorage token
    authApi.setStoredSession({
      id: "admin-1",
      email: ADMIN_EMAIL,
      fullName: "Admin",
      role: "ADMIN" as const,
      status: "ACTIVE" as const,
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await authApi.logoutUser();
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/auth/logout",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
      }),
    );
    expect(authApi.getStoredSession()).toBeNull();
  });

  it("12. Password reset backend (/api/auth/forgot-password + /api/auth/reset-password) verifies OTP, hashes PBKDF2-SHA512, blocks LOGIN_2FA reuse, and revokes sessions", async () => {
    const oldHash = await hashPassword(ADMIN_PASSWORD);
    const adminRecord = {
      id: "admin-reset-1",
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
      passwordHash: oldHash,
    };

    let storedChallenge: any = null;
    let resetOtp = "";
    let updatedHash = "";
    const deletedUserSessions: string[] = [];

    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue(adminRecord);
    vi.spyOn(otpRepo, "createOtpChallenge").mockImplementation(async (c: any) => {
      storedChallenge = { ...c };
    });
    vi.spyOn(otpRepo, "findOtpChallenge").mockImplementation(async (id: string) => {
      if (id === "ch_login_2fa_only") {
        return {
          challengeId: id,
          userId: adminRecord.id,
          email: ADMIN_EMAIL,
          role: "ADMIN",
          purpose: "LOGIN_2FA",
          codeHash: hashVerificationCode("123999"),
          expiresAt: Date.now() + 300_000,
          attemptsRemaining: 5,
          lastSentAt: Date.now(),
          resendCooldownSeconds: 30,
        };
      }
      return storedChallenge && storedChallenge.challengeId === id ? storedChallenge : null;
    });
    vi.spyOn(otpRepo, "deleteOtpChallenge").mockImplementation(async (id: string) => {
      if (storedChallenge?.challengeId === id) {
        storedChallenge = null;
      }
    });
    vi.spyOn(emailModule, "sendPasswordResetEmail").mockImplementation(async (opts) => {
      resetOtp = opts.otp || "";
      return { success: true, transport: "SMTP", recipientMasked: "h***@hvvertex.in" };
    });
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    vi.spyOn(dbModule, "query").mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("UPDATE users SET password_hash")) {
        updatedHash = String(params?.[0] || "");
      }
      return { rows: [], rowCount: 1 } as any;
    });
    vi.spyOn(sessionRepo, "deleteUserSessions").mockImplementation(async (uid: string) => {
      deletedUserSessions.push(uid);
    });

    const forgotResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.55" },
        body: JSON.stringify({ email: ADMIN_EMAIL }),
      }),
    );
    expect(forgotResp?.status).toBe(200);
    const forgotData = await forgotResp?.json();
    expect(forgotData.success).toBe(true);
    expect(forgotData.challengeId).toBeTruthy();
    expect(resetOtp).toMatch(/^\d{6}$/);

    // Reject LOGIN_2FA OTP reuse against reset-password
    const crossPurposeResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: "ch_login_2fa_only",
          code: "123999",
          newPassword: "NewStrongAdminPassword!2027",
        }),
      }),
    );
    expect(crossPurposeResp?.status).toBe(400);
    const crossData = await crossPurposeResp?.json();
    expect(crossData.error).toMatch(/purpose/i);

    // Complete password reset with valid PASSWORD_RESET OTP
    const resetResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: forgotData.challengeId,
          code: resetOtp,
          newPassword: "NewStrongAdminPassword!2027",
        }),
      }),
    );
    expect(resetResp?.status).toBe(200);
    const resetData = await resetResp?.json();
    expect(resetData.success).toBe(true);
    expect(updatedHash.startsWith("pbkdf2:sha512:220000:")).toBe(true);
    expect(await verifyPassword("NewStrongAdminPassword!2027", updatedHash)).toBe(true);
    expect(deletedUserSessions).toEqual([adminRecord.id]);
    expect(storedChallenge).toBeNull();
  });

  it("13. Frontend password reset connects to /api/auth/forgot-password + /api/auth/reset-password and changePassword rejects backend failures without simulating success", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url: any) => {
      if (url === "/api/auth/forgot-password") {
        return new Response(
          JSON.stringify({
            success: true,
            challengeId: "pwd_ch_ui_1",
            emailMasked: "h***@hvvertex.in",
            message: "A password reset code has been dispatched.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/auth/reset-password") {
        return new Response(
          JSON.stringify({
            success: true,
            message: "Password reset successfully.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/auth/change-password") {
        return new Response(JSON.stringify({ success: false, error: "Authentication required." }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    });

    render(<AdminLogin onLoginSuccess={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Forgot password/i }));
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: ADMIN_EMAIL },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Send Reset Code/i }));
    });

    const otpInput = await screen.findByTestId("reset-otp-input");
    fireEvent.change(otpInput, { target: { value: "654321" } });
    fireEvent.change(screen.getByTestId("reset-password-input"), {
      target: { value: "UpdatedAdminPass!2027" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Verify Code & Reset Password/i }));
    });

    await waitFor(() => {
      expect(screen.getByText(/Password Updated/i)).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/auth/forgot-password",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/auth/reset-password",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );

    await expect(
      authApi.changePassword({
        currentPassword: "oldPassword123",
        newPassword: "newPassword123",
        confirmPassword: "newPassword123",
      }),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/auth/change-password",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
  });

  it("14. Password-only POST /api/auth/login and handleDirectLogin cannot bypass mandatory 2FA or mint an Admin session", async () => {
    const pwHash = await hashPassword(ADMIN_PASSWORD);
    const adminRecord = {
      id: "admin-2fa-enforced",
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

    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue(adminRecord);
    const createSessionSpy = vi.spyOn(sessionRepo, "createSession");
    const lastLoginSpy = vi.spyOn(userRepo, "updateUserLastLogin");

    // 1. Direct HTTP POST /api/auth/login with valid ADMIN credentials must be rejected with 403
    const loginResp = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
      }),
    );

    expect(loginResp).not.toBeNull();
    expect(loginResp!.status).toBe(403);
    expect(loginResp!.headers.get("set-cookie")).toBeNull();

    const loginData = await loginResp!.json();
    expect(loginData.success).toBe(false);
    expect(loginData.token).toBeUndefined();
    expect(loginData.user).toBeUndefined();
    expect(loginData.error).toMatch(/Two-factor authentication/i);

    // 2. Direct function invocation handleDirectLogin must also fail and never create a session
    const { handleDirectLogin } = await import("@/server/authServerApi");
    const directRes = await handleDirectLogin({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(directRes.success).toBe(false);
    expect(directRes.token).toBeUndefined();
    expect(directRes.user).toBeUndefined();

    expect(createSessionSpy).not.toHaveBeenCalled();
    expect(lastLoginSpy).not.toHaveBeenCalled();
  });
});
