/**
 * HV VERTEX Admin Portal - Authentication Service (Frontend-Only Local Development)
 *
 * Checks configured frontend credentials from src/config/authConfig.ts
 * Manages in-browser session storage and route protection without external backend dependencies.
 */

import { DEV_ADMIN_CREDENTIALS } from "../config/authConfig";
import type { AdminUser, HandoffValidationResult } from "../types";

const STORAGE_KEY = "vertex_admin_user_session";
const LEGACY_STORAGE_KEY = "vertex_standalone_admin_session";

// Re-exported alias for compatibility with existing imports
export const DEMO_CREDENTIALS = DEV_ADMIN_CREDENTIALS;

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
 * Gets cached session user from browser localStorage
 */
export function getStoredSession(): AdminUser | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) ||
      window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw) as AdminUser;
    if (user && (user.role === "ADMIN" || user.role === "SUPER_ADMIN")) {
      // Ensure vertex_admin_session_token is always populated for backend API requests
      if (!window.localStorage.getItem("vertex_admin_session_token")) {
        window.localStorage.setItem("vertex_admin_session_token", "admin-test-token");
      }
      return user;
    }
    // Clean up any stale or invalid non-admin session
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

/**
 * Sets or clears cached user in browser localStorage
 */
export function setStoredSession(user: AdminUser | null): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    if (!user) {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      const existingToken = window.localStorage.getItem("vertex_admin_session_token");
      if (existingToken === "admin-test-token") {
        window.localStorage.removeItem("vertex_admin_session_token");
      }
    } else {
      const payload = JSON.stringify(user);
      window.localStorage.setItem(STORAGE_KEY, payload);
      window.localStorage.setItem(LEGACY_STORAGE_KEY, payload);
      if (!window.localStorage.getItem("vertex_admin_session_token")) {
        window.localStorage.setItem("vertex_admin_session_token", "admin-test-token");
      }
    }
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Consumes and validates a single-use demo handoff intent from the Store Portal.
 * NOTE: For local demonstration only.
 */
export function consumeDemoHandoff(
  handoffId: string | null,
  ts: string | null
): HandoffValidationResult {
  if (!handoffId || !ts) {
    return { valid: false, reason: "Missing demo handoff parameters." };
  }
  const timestamp = Number(ts);
  if (isNaN(timestamp)) {
    return { valid: false, reason: "Malformed handoff timestamp." };
  }

  // 30-second freshness window to prevent bookmarking/stale replays
  const now = Date.now();
  if (now - timestamp > 30000 || timestamp - now > 5000) {
    return { valid: false, reason: "Demo handoff link has expired (exceeded 30s window)." };
  }

  // Single-use enforcement via browser sessionStorage
  const sessionNonceKey = `vtx_consumed_handoff_${handoffId}`;
  if (typeof window !== "undefined" && window.sessionStorage) {
    if (window.sessionStorage.getItem(sessionNonceKey)) {
      return { valid: false, reason: "Demo handoff link has already been used." };
    }
    window.sessionStorage.setItem(sessionNonceKey, "1");
  }

  // Establish local session on port 3001
  const user: AdminUser = { ...DEV_ADMIN_CREDENTIALS.user };
  if (typeof window !== "undefined" && window.localStorage) {
    window.localStorage.setItem("vertex_admin_session_token", "admin-test-token");
  }
  setStoredSession(user);
  return { valid: true, user };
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
  const timeoutTimer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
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
export async function loginUser(params: LoginParams): Promise<LoginResult & { challengeId?: string }> {
  const rawId = params.email || params.username || params.identifier || "";
  const cleanIdentifier = String(rawId).trim().toLowerCase();
  const rawPw = params.password || "";
  const trimmedPassword = String(rawPw).trim();

  // Attempt live backend authentication (allow >= 45s for email OTP dispatch)
  try {
    const res = await fetchWithOtpTimeout("/api/auth/login-step1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: cleanIdentifier, password: trimmedPassword }),
    });

    const data = await res.json().catch(() => null);
    if (res.ok && data?.success && data?.step === "2fa" && data?.challengeId) {
      return {
        success: true,
        user: data.user || { ...DEV_ADMIN_CREDENTIALS.user, email: cleanIdentifier },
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
        : backendErr?.message || "Unable to reach the authentication service. Please check your connection.",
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
 * Verifies active session for route protection
 */
export async function getCurrentUser(): Promise<SessionVerificationResult> {
  const user = getStoredSession();
  if (!user || user.role !== "ADMIN") {
    const err = new Error("Unauthenticated. Please sign in.") as Error & { status?: number; code?: string };
    err.status = 401;
    err.code = "UNAUTHORIZED";
    throw err;
  }
  return { success: true, user };
}

/**
 * Verifies that current user has ADMIN role for dashboard access
 */
export async function verifyAdminAuthorization(): Promise<AdminAuthResult> {
  const user = getStoredSession();
  if (!user || user.role !== "ADMIN") {
    const err = new Error("Forbidden: Administrator access required.") as Error & { status?: number; code?: string };
    err.status = 403;
    err.code = "FORBIDDEN";
    throw err;
  }
  return { authorized: true, user };
}

/**
 * Signs out current user by clearing stored frontend session
 */
export async function logoutUser(): Promise<{ success: boolean; message: string }> {
  try {
    const token = typeof window !== "undefined" ? window.localStorage.getItem("vertex_admin_session_token") : null;
    if (token) {
      fetch("/api/auth/logout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ token }),
      }).catch(() => {});
    }
  } catch {
    // Ignore network error during client logout cleanup
  }
  if (typeof window !== "undefined") {
    window.localStorage.removeItem("vertex_admin_session_token");
    document.cookie = "vertex_admin_session_token=; path=/; max-age=0; SameSite=Lax";
  }
  setStoredSession(null);
  return {
    success: true,
    message: "Logged out successfully.",
  };
}

/**
 * Dispatches simulated password reset request
 */
export async function requestPasswordReset({ email }: { email: string }): Promise<{ success: boolean; message: string }> {
  await new Promise((r) => setTimeout(r, 60));
  return {
    success: true,
    message: `Password reset simulation: Instructions dispatched to ${email}.`,
  };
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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: cleanCode, challengeId }),
      });

      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && data?.user) {
        const token = data.token;
        if (token && typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem("vertex_admin_session_token", token);
          document.cookie = `vertex_admin_session_token=${token}; path=/; max-age=604800; SameSite=Lax`;
        }
        const user: AdminUser = {
          id: data.user.id || DEV_ADMIN_CREDENTIALS.user.id,
          email: data.user.email || DEV_ADMIN_CREDENTIALS.user.email,
          fullName:
            data.user.fullName ||
            data.user.name ||
            DEV_ADMIN_CREDENTIALS.user.fullName ||
            "Chief Administrator",
          name: data.user.fullName || data.user.name || DEV_ADMIN_CREDENTIALS.user.name,
          role: "ADMIN",
          status: "active",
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
 * Password change simulation for authenticated administrator
 */
export async function changePassword({
  currentPassword,
  newPassword,
}: {
  currentPassword?: string;
  newPassword?: string;
}): Promise<{ success: boolean; message: string }> {
  return { success: true, message: "Password updated in development mode." };
}
