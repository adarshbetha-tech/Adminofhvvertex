/**
 * HV VERTEX Admin Portal - Authentication Service
 *
 * Authenticates exclusively via the Admin server API (/api/auth/*)
 * using HttpOnly session cookies (credentials: "include") and server-side /api/auth/me verification.
 */

import type { AdminUser } from "../types";

const STORAGE_KEY = "vertex_admin_user_session";
const LEGACY_STORAGE_KEY = "vertex_standalone_admin_session";
const TOKEN_STORAGE_KEY = "vertex_admin_session_token";

function isForbiddenDemoToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const trimmed = token.trim();
  return (
    trimmed === "admin-test-token" ||
    trimmed === "mock-admin-token" ||
    trimmed.startsWith("test_admin_")
  );
}

/**
 * Removes any invalid, stale, or demo session entries from browser storage.
 */
export function clearLocalAuthStorage(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export interface LoginParams {
  email?: string;
  username?: string;
  identifier?: string;
  password?: string;
}

export interface LoginResult {
  success: boolean;
  user: AdminUser;
  step?: "2fa";
  mode: string;
  challengeId?: string | undefined;
  emailMasked?: string | undefined;
  resendCooldownSeconds?: number | undefined;
}

export interface SessionVerificationResult {
  success: boolean;
  user: AdminUser;
}

export interface AdminAuthResult {
  authorized: boolean;
  user: AdminUser;
}

/**
 * Gets cached user display metadata from browser localStorage (never authoritative).
 * Rejects and purges any legacy demo/mock tokens automatically.
 */
export function getStoredSession(): AdminUser | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const existingToken = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (isForbiddenDemoToken(existingToken)) {
      clearLocalAuthStorage();
      return null;
    }

    const raw =
      window.localStorage.getItem(STORAGE_KEY) || window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw) as AdminUser;
    const role = String(user?.role || "").toUpperCase();
    if (user && (role === "ADMIN" || role === "SUPER_ADMIN")) {
      return user;
    }
    // Clean up any stale or invalid non-admin session
    clearLocalAuthStorage();
    return null;
  } catch {
    clearLocalAuthStorage();
    return null;
  }
}

/**
 * Sets or clears cached user metadata in browser localStorage.
 * Never creates or stores demo authentication tokens.
 */
export function setStoredSession(user: AdminUser | null): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    if (!user) {
      clearLocalAuthStorage();
    } else {
      const existingToken = window.localStorage.getItem(TOKEN_STORAGE_KEY);
      if (isForbiddenDemoToken(existingToken)) {
        window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
      const payload = JSON.stringify(user);
      window.localStorage.setItem(STORAGE_KEY, payload);
      window.localStorage.setItem(LEGACY_STORAGE_KEY, payload);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export const OTP_REQUEST_TIMEOUT_MS = 60_000;

/**
 * Executes a `fetch` call with a minimum 45s AbortController timeout (`60s` default)
 * so slow SMTP server handshakes are not cancelled prematurely on OTP dispatch.
 */
export async function fetchWithOtpTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = OTP_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutTimer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
  }
}

/**
 * Authenticates user against backend API and propagates email delivery / credential failures.
 */
export async function loginUser(
  params: LoginParams,
): Promise<LoginResult & { challengeId?: string }> {
  const rawId = params.email || params.username || params.identifier || "";
  const cleanIdentifier = String(rawId).trim().toLowerCase();
  const rawPw = params.password || "";
  const trimmedPassword = String(rawPw).trim();

  // Attempt live backend authentication (allow >= 45s for email OTP dispatch)
  try {
    const res = await fetchWithOtpTimeout("/api/auth/login-step1", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: cleanIdentifier, password: trimmedPassword }),
    });

    const data = await res.json().catch(() => null);
    if (res.ok && data?.success && data?.step === "2fa" && data?.challengeId) {
      return {
        success: true,
        user: data.user || {
          id: "",
          email: cleanIdentifier,
          fullName: "",
          name: "",
          role: "ADMIN",
          status: "ACTIVE",
        },
        challengeId: data.challengeId,
        emailMasked: data.emailMasked,
        resendCooldownSeconds: data.resendCooldownSeconds,
        step: "2fa",
        mode: "live-backend",
      };
    }

    const err = new Error(
      data?.error ||
        (res.ok
          ? "Verification challenge could not be created. Please try again."
          : "Incorrect email or password"),
    ) as Error & { status?: number; code?: string };
    err.status = res.status || 401;
    err.code = res.ok ? "AUTH_CHALLENGE_FAILED" : "INVALID_CREDENTIALS";
    throw err;
  } catch (backendErr: any) {
    if (backendErr?.status || backendErr?.code) {
      throw backendErr;
    }
    const err = new Error(
      backendErr?.name === "AbortError"
        ? "Sending the verification code timed out. Please try again in a moment."
        : backendErr?.message ||
            "Unable to reach the authentication service. Please check your connection.",
    ) as Error & { status?: number; code?: string };
    err.status = 503;
    err.code = backendErr?.name === "AbortError" ? "OTP_TIMEOUT" : "NETWORK_ERROR";
    throw err;
  }
}

/**
 * Requests a new two-step verification OTP for an active challenge.
 */
export async function resendMfaLogin(challengeId: string): Promise<{
  success: boolean;
  message?: string;
  retryAfterSeconds?: number;
}> {
  if (!challengeId) {
    const err = new Error("Missing verification challenge. Please sign in again.") as Error & {
      status?: number;
      code?: string;
    };
    err.status = 400;
    err.code = "MISSING_CHALLENGE";
    throw err;
  }

  try {
    const res = await fetchWithOtpTimeout("/api/auth/resend-2fa", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success) {
      return {
        success: true,
        message: data.message,
        retryAfterSeconds: data.retryAfterSeconds,
      };
    }

    const err = new Error(data?.error || "Failed to resend verification code.") as Error & {
      status?: number;
      code?: string;
      retryAfterSeconds?: number;
    };
    err.status = res.status || 400;
    err.code = "RESEND_FAILED";
    if (typeof data?.retryAfterSeconds === "number") {
      err.retryAfterSeconds = data.retryAfterSeconds;
    }
    throw err;
  } catch (networkErr: any) {
    if (networkErr?.status || networkErr?.code) {
      throw networkErr;
    }
    const err = new Error(
      networkErr?.name === "AbortError"
        ? "Sending the verification code timed out. Please try again in a moment."
        : "Unable to resend verification code right now. Please try again.",
    ) as Error & { status?: number; code?: string };
    err.status = 503;
    err.code = "NETWORK_ERROR";
    throw err;
  }
}

/**
 * Verifies active session with the backend server (GET /api/auth/me) using the HttpOnly cookie.
 * Never trusts localStorage as proof of authentication and clears invalid local session data.
 */
export async function getCurrentUser(): Promise<SessionVerificationResult> {
  const headers: Record<string, string> = {};
  if (typeof window !== "undefined" && window.localStorage) {
    const storedToken = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (isForbiddenDemoToken(storedToken)) {
      clearLocalAuthStorage();
    } else if (storedToken && storedToken.trim()) {
      headers["Authorization"] = `Bearer ${storedToken.trim()}`;
    }
  }

  let res: Response;
  try {
    res = await fetch("/api/auth/me", {
      method: "GET",
      credentials: "include",
      headers,
    });
  } catch {
    const err = new Error("Unable to verify administrator session with server.") as Error & {
      status?: number;
      code?: string;
    };
    err.status = 503;
    err.code = "AUTH_SERVICE_UNREACHABLE";
    throw err;
  }

  const data = await res.json().catch(() => null);
  const rawUser = data?.user;
  const role = String(rawUser?.role || "").toUpperCase();

  if (!res.ok || !data?.success || !rawUser) {
    clearLocalAuthStorage();
    const status = res.status === 403 ? 403 : 401;
    const err = new Error(
      data?.error ||
        (status === 403
          ? "Forbidden: Administrator access required."
          : "Unauthenticated. Please sign in."),
    ) as Error & { status?: number; code?: string };
    err.status = status;
    err.code = status === 403 ? "FORBIDDEN" : "UNAUTHORIZED";
    throw err;
  }

  if (role !== "ADMIN" && role !== "SUPER_ADMIN") {
    clearLocalAuthStorage();
    const err = new Error("Forbidden: Administrator access required.") as Error & {
      status?: number;
      code?: string;
    };
    err.status = 403;
    err.code = "FORBIDDEN";
    throw err;
  }

  const user: AdminUser = {
    ...rawUser,
    role,
    fullName: rawUser.fullName || rawUser.name || rawUser.email || "Administrator",
    name: rawUser.name || rawUser.fullName || rawUser.email || "Administrator",
  };
  setStoredSession(user);
  return { success: true, user };
}

/**
 * Verifies against the server that current user has ADMIN role for portal access
 */
export async function verifyAdminAuthorization(): Promise<AdminAuthResult> {
  const result = await getCurrentUser();
  return { authorized: true, user: result.user };
}

/**
 * Signs out current user via the server (invalidates HttpOnly cookie + PostgreSQL session)
 * and clears cached browser session metadata.
 */
export async function logoutUser(): Promise<{ success: boolean; message: string }> {
  const token =
    typeof window !== "undefined" && window.localStorage
      ? window.localStorage.getItem(TOKEN_STORAGE_KEY)
      : null;
  const validToken = token && !isForbiddenDemoToken(token) ? token.trim() : "";

  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(validToken ? { Authorization: `Bearer ${validToken}` } : {}),
      },
      body: JSON.stringify(validToken ? { token: validToken } : {}),
    });
  } catch {
    // Ensure client session metadata is still cleared if server call fails
  }

  clearLocalAuthStorage();
  return {
    success: true,
    message: "Logged out successfully.",
  };
}

/**
 * Dispatches password reset OTP request via POST /api/auth/forgot-password.
 */
export async function requestPasswordReset({ email }: { email: string }): Promise<{
  success: boolean;
  message: string;
  challengeId?: string | undefined;
  emailMasked?: string | undefined;
}> {
  const cleanEmail = String(email || "")
    .trim()
    .toLowerCase();
  try {
    const res = await fetchWithOtpTimeout("/api/auth/forgot-password", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: cleanEmail }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success) {
      return {
        success: true,
        challengeId: data.challengeId,
        emailMasked: data.emailMasked,
        message:
          data.message || "If an account matches this email, a password reset code has been sent.",
      };
    }
    const err = new Error(data?.error || "Password reset request failed.") as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status || 400;
    err.code = res.status === 429 ? "RATE_LIMITED" : "FORGOT_PASSWORD_FAILED";
    throw err;
  } catch (networkErr: any) {
    if (networkErr?.status || networkErr?.code) {
      throw networkErr;
    }
    const err = new Error(
      networkErr?.name === "AbortError"
        ? "Password reset request timed out. Please try again in a moment."
        : "Unable to reach the authentication service. Please try again.",
    ) as Error & { status?: number; code?: string };
    err.status = 503;
    err.code = networkErr?.name === "AbortError" ? "OTP_TIMEOUT" : "NETWORK_ERROR";
    throw err;
  }
}

/**
 * Completes password reset via POST /api/auth/reset-password with the verified OTP code.
 */
export async function confirmPasswordReset({
  challengeId,
  code,
  newPassword,
}: {
  challengeId: string;
  code: string;
  newPassword: string;
}): Promise<{ success: boolean; message: string }> {
  try {
    const res = await fetch("/api/auth/reset-password", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challengeId: String(challengeId || "").trim(),
        code: String(code || "").trim(),
        newPassword: String(newPassword || ""),
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success) {
      clearLocalAuthStorage();
      return {
        success: true,
        message:
          data.message ||
          "Password reset successfully. You may now sign in with your new password.",
      };
    }
    const err = new Error(data?.error || "Failed to reset password.") as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status || 400;
    err.code = "RESET_PASSWORD_FAILED";
    throw err;
  } catch (networkErr: any) {
    if (networkErr?.status || networkErr?.code) {
      throw networkErr;
    }
    const err = new Error("Network error while resetting password. Please try again.") as Error & {
      status?: number;
      code?: string;
    };
    err.status = 503;
    err.code = "NETWORK_ERROR";
    throw err;
  }
}

/**
 * Verifies 2FA code against live PostgreSQL auth API with development fallback
 */
export async function verifyMfaLogin({
  code,
  challengeId,
  recoveryCode,
}: {
  code?: string | undefined;
  challengeId?: string | undefined;
  recoveryCode?: string | undefined;
}): Promise<{ success: boolean; user: AdminUser }> {
  const cleanCode = (code || "").trim();
  const cleanRecovery = (recoveryCode || "").trim().toUpperCase();

  // Attempt live backend verification if challengeId is present
  if (challengeId && cleanCode) {
    try {
      const res = await fetch("/api/auth/verify-2fa", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: cleanCode, challengeId }),
      });

      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data?.user) {
        const role = String(data.user.role || "").toUpperCase();
        if (role !== "ADMIN" && role !== "SUPER_ADMIN") {
          clearLocalAuthStorage();
          const err = new Error("Forbidden: Administrator privileges required.") as Error & {
            status?: number;
            code?: string;
          };
          err.status = 403;
          err.code = "FORBIDDEN";
          throw err;
        }
        if (isForbiddenDemoToken(data.token)) {
          clearLocalAuthStorage();
          const err = new Error("Demo authentication tokens are not allowed.") as Error & {
            status?: number;
            code?: string;
          };
          err.status = 401;
          err.code = "INVALID_2FA_CODE";
          throw err;
        }
        // Session token is delivered via HttpOnly Set-Cookie header from /api/auth/verify-2fa
        const user: AdminUser = {
          id: data.user.id,
          email: data.user.email,
          fullName: data.user.fullName || data.user.name || data.user.email,
          name: data.user.name || data.user.fullName || data.user.email,
          role: role as AdminUser["role"],
          status: data.user.status || "ACTIVE",
          mfaEnabled: true,
        };
        setStoredSession(user);
        return { success: true, user };
      }

      const err = new Error(
        data?.error || "Invalid verification code. Please check and try again.",
      ) as Error & { status?: number; code?: string };
      err.status = res.status || 401;
      err.code = "INVALID_2FA_CODE";
      throw err;
    } catch (verifyErr: any) {
      if (verifyErr?.status || verifyErr?.code) {
        throw verifyErr;
      }
      const err = new Error("Network error while verifying code. Please try again.") as Error & {
        status?: number;
        code?: string;
      };
      err.status = 503;
      err.code = "NETWORK_ERROR";
      throw err;
    }
  }

  // Reject unverified or missing challenge submissions
  const err = new Error("Invalid verification code. Please check and try again.") as Error & {
    status?: number;
    code?: string;
  };
  err.status = 401;
  err.code = "INVALID_2FA_CODE";
  throw err;
}

/**
 * Updates the password for the currently authenticated Administrator via POST /api/auth/change-password.
 * Requires currentPassword, newPassword, and confirmPassword; never simulates success.
 */
export async function changePassword({
  currentPassword,
  newPassword,
  confirmPassword,
}: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ success: boolean; message: string }> {
  const cur = typeof currentPassword === "string" ? currentPassword : "";
  const next = typeof newPassword === "string" ? newPassword : "";
  const conf = typeof confirmPassword === "string" ? confirmPassword : "";

  if (!cur || !next || !conf) {
    const err = new Error(
      "Current password, new password, and password confirmation are required.",
    ) as Error & { status?: number; code?: string };
    err.status = 400;
    err.code = "VALIDATION_ERROR";
    throw err;
  }

  let res: Response;
  try {
    res = await fetch("/api/auth/change-password", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        currentPassword: cur,
        newPassword: next,
        confirmPassword: conf,
      }),
    });
  } catch {
    const err = new Error(
      "Unable to reach the authentication service. Please try again.",
    ) as Error & { status?: number; code?: string };
    err.status = 503;
    err.code = "NETWORK_ERROR";
    throw err;
  }

  const data = await res.json().catch(() => null);
  if (res.ok && data?.success) {
    return {
      success: true,
      message: data.message || "Password updated successfully.",
    };
  }

  if (res.status === 401 && data?.error?.toLowerCase().includes("authentication required")) {
    clearLocalAuthStorage();
  }

  const err = new Error(data?.error || "Failed to update password.") as Error & {
    status?: number;
    code?: string;
  };
  err.status = res.status || 400;
  err.code =
    res.status === 401
      ? "UNAUTHORIZED"
      : res.status === 403
        ? "FORBIDDEN"
        : res.status === 429
          ? "RATE_LIMITED"
          : "CHANGE_PASSWORD_FAILED";
  throw err;
}
