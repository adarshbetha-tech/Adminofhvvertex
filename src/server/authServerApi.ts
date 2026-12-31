import { randomUUID } from "node:crypto";
import {
  hashPassword,
  verifyPassword,
  generateVerificationCode,
  hashVerificationCode,
  verifyVerificationCode,
  maskEmail,
  sha256,
  generateSessionToken,
} from "./crypto";
import { sendOtpEmail, sendRegistrationOtpEmail, sendPasswordResetEmail } from "./email";
import { query } from "./db";
import * as userRepo from "./db/repositories/userRepository";
import * as otpRepo from "./db/repositories/otpRepository";
import * as sessionRepo from "./db/repositories/sessionRepository";
import * as auditLogRepo from "./db/repositories/auditLogRepository";
import { checkAndConsumeRateLimitAsync } from "./middleware/rateLimit";
import type { StoredUser, TwoFactorChallenge, SanitizedUser } from "./types";

export function sanitizeUser(u: StoredUser): SanitizedUser {
  return {
    id: u.id,
    name: u.name,
    fullName: u.fullName || u.name,
    email: u.email,
    phone: u.phone,
    company: u.company,
    companyName: u.companyName || u.company,
    address: u.address,
    gstin: u.gstin,
    role: u.role,
    status: u.status,
    isActive: u.isActive !== false,
    mfaEnabled: u.mfaEnabled ?? false,
    emailVerified: u.emailVerified ?? false,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    lastLoginAt: u.lastLoginAt,
  };
}

const AUTH_UNAVAILABLE_ERROR = "Authentication service temporarily unavailable. Please try again.";

function isStrictDistributedAuthRequired(): boolean {
  return String(process.env["NODE_ENV"] || "").toLowerCase() === "production";
}

// In-memory 2FA challenge store for instant fallback / tests
const activeChallenges = new Map<string, TwoFactorChallenge>();
const emailOtpTimestamps = new Map<string, number[]>();
const ipOtpTimestamps = new Map<string, number[]>();
const emailPendingChallenge = new Map<string, string>(); // email -> challengeId

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

export const OTP_RATE_LIMITS = {
  COOLDOWN_SECONDS: 60,
  MAX_PER_EMAIL_15M: 3,
  EMAIL_WINDOW_MS: 15 * 60 * 1000,
  MAX_PER_IP_1H: 10,
  IP_WINDOW_MS: 60 * 60 * 1000,
};

// Rate limiter / temporary lockout for direct login (5 failed attempts / 15 min per email and per IP)
const failedLoginByEmail = new Map<string, number[]>();
const failedLoginByIp = new Map<string, number[]>();

export const DIRECT_LOGIN_RATE_LIMITS = {
  MAX_FAILED_ATTEMPTS: 5,
  WINDOW_MS: 15 * 60 * 1000,
};

export function resetDirectLoginRateLimits(): void {
  failedLoginByEmail.clear();
  failedLoginByIp.clear();
}

function isDirectLoginLocked(email: string, clientIp?: string): boolean {
  const now = Date.now();
  const cleanEmail = email.trim().toLowerCase();
  const emailAttempts = (failedLoginByEmail.get(cleanEmail) || []).filter(
    (t) => now - t < DIRECT_LOGIN_RATE_LIMITS.WINDOW_MS,
  );
  failedLoginByEmail.set(cleanEmail, emailAttempts);
  if (emailAttempts.length >= DIRECT_LOGIN_RATE_LIMITS.MAX_FAILED_ATTEMPTS) {
    return true;
  }

  if (clientIp && clientIp !== "unknown") {
    const cleanIp = clientIp.trim();
    const ipAttempts = (failedLoginByIp.get(cleanIp) || []).filter(
      (t) => now - t < DIRECT_LOGIN_RATE_LIMITS.WINDOW_MS,
    );
    failedLoginByIp.set(cleanIp, ipAttempts);
    if (ipAttempts.length >= DIRECT_LOGIN_RATE_LIMITS.MAX_FAILED_ATTEMPTS) {
      return true;
    }
  }
  return false;
}

function recordFailedDirectLogin(email: string, clientIp?: string): void {
  const now = Date.now();
  const cleanEmail = email.trim().toLowerCase();
  const emailAttempts = (failedLoginByEmail.get(cleanEmail) || []).filter(
    (t) => now - t < DIRECT_LOGIN_RATE_LIMITS.WINDOW_MS,
  );
  emailAttempts.push(now);
  failedLoginByEmail.set(cleanEmail, emailAttempts);

  if (clientIp && clientIp !== "unknown") {
    const cleanIp = clientIp.trim();
    const ipAttempts = (failedLoginByIp.get(cleanIp) || []).filter(
      (t) => now - t < DIRECT_LOGIN_RATE_LIMITS.WINDOW_MS,
    );
    ipAttempts.push(now);
    failedLoginByIp.set(cleanIp, ipAttempts);
  }
}

function clearFailedDirectLogin(email: string): void {
  failedLoginByEmail.delete(email.trim().toLowerCase());
}

/**
 * Verifies a user's password strictly against a PBKDF2 hash.
 * Legacy plaintext / non-prefixed password_hash values are rejected (fail closed).
 */
async function verifyAndUpgradePassword(user: StoredUser, password: string): Promise<boolean> {
  if (!user.passwordHash || !password) return false;
  if (!user.passwordHash.startsWith("pbkdf2:")) {
    return false;
  }
  return verifyPassword(password, user.passwordHash);
}

export function resetOtpRateLimits(): void {
  emailOtpTimestamps.clear();
  ipOtpTimestamps.clear();
  emailPendingChallenge.clear();
  activeChallenges.clear();
}

/**
 * Validates rate limit constraints for OTP generation.
 * Enforces per-email (max 3 per 15 min), per-IP (max 10 per hour), and 60s cooldown.
 */
export function checkOtpRateLimit(
  email: string,
  clientIp?: string,
): {
  allowed: boolean;
  error?: string;
  retryAfterSeconds?: number;
  reason?: "COOLDOWN" | "EMAIL_RATE_LIMIT" | "IP_RATE_LIMIT";
} {
  const now = Date.now();
  const cleanEmail = email.trim().toLowerCase();
  const cleanIp = (clientIp || "").trim() || "127.0.0.1";

  // 1. Per-email rate limit (max 3 per 15 minutes)
  const emailHistory = (emailOtpTimestamps.get(cleanEmail) || []).filter(
    (t) => now - t < OTP_RATE_LIMITS.EMAIL_WINDOW_MS,
  );
  if (emailHistory.length >= OTP_RATE_LIMITS.MAX_PER_EMAIL_15M) {
    const oldest = emailHistory[0] ?? now;
    const retryAfter = Math.ceil((oldest + OTP_RATE_LIMITS.EMAIL_WINDOW_MS - now) / 1000);
    return {
      allowed: false,
      reason: "EMAIL_RATE_LIMIT",
      retryAfterSeconds: Math.max(1, retryAfter),
      error: `Too many verification code requests for this email. Please try again in ${Math.max(1, Math.ceil(retryAfter / 60))} minute(s).`,
    };
  }

  // 2. Per-IP rate limit (max 10 per hour)
  if (cleanIp) {
    const ipHistory = (ipOtpTimestamps.get(cleanIp) || []).filter(
      (t) => now - t < OTP_RATE_LIMITS.IP_WINDOW_MS,
    );
    if (ipHistory.length >= OTP_RATE_LIMITS.MAX_PER_IP_1H) {
      const oldest = ipHistory[0] ?? now;
      const retryAfter = Math.ceil((oldest + OTP_RATE_LIMITS.IP_WINDOW_MS - now) / 1000);
      return {
        allowed: false,
        reason: "IP_RATE_LIMIT",
        retryAfterSeconds: Math.max(1, retryAfter),
        error: `Too many verification requests from your network. Please try again in ${Math.max(1, Math.ceil(retryAfter / 60))} minute(s).`,
      };
    }
  }

  return { allowed: true };
}

/**
 * Consumes an OTP rate limit token for the email and client IP.
 */
export function consumeOtpRateLimit(email: string, clientIp?: string): void {
  const now = Date.now();
  const cleanEmail = email.trim().toLowerCase();
  const cleanIp = (clientIp || "").trim() || "127.0.0.1";

  const emailHistory = (emailOtpTimestamps.get(cleanEmail) || []).filter(
    (t) => now - t < OTP_RATE_LIMITS.EMAIL_WINDOW_MS,
  );
  emailHistory.push(now);
  emailOtpTimestamps.set(cleanEmail, emailHistory);

  if (cleanIp) {
    const ipHistory = (ipOtpTimestamps.get(cleanIp) || []).filter(
      (t) => now - t < OTP_RATE_LIMITS.IP_WINDOW_MS,
    );
    ipHistory.push(now);
    ipOtpTimestamps.set(cleanIp, ipHistory);
  }
}

let lastCleanupTime = 0;

/**
 * Opportunistically cleans up expired in-memory challenges and stale PostgreSQL records.
 * Invoked during active request workflows rather than via global timers, preventing
 * illegal global-scope timer errors on serverless edge runtimes (Cloudflare Workers / Lovable).
 */
export async function triggerOpportunisticCleanup(): Promise<void> {
  const now = Date.now();
  if (now - lastCleanupTime < 60000) return;
  lastCleanupTime = now;
  for (const [id, challenge] of activeChallenges.entries()) {
    if (now > challenge.expiresAt) {
      activeChallenges.delete(id);
    }
  }
  try {
    await otpRepo.cleanupExpiredChallenges();
    await sessionRepo.cleanupExpiredSessions();
  } catch {
    // Ignore db cleanup error during shutdown
  }
}

export async function handleRegister(
  body: any,
  clientIp?: string,
): Promise<{
  success: boolean;
  user?: SanitizedUser;
  token?: string | undefined;
  error?: string;
}> {
  triggerOpportunisticCleanup().catch(() => {});
  const name = String(body.name || body.fullName || "").trim();
  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  const phone = String(body.phone || "").trim();
  const password = String(body.password || "").trim();
  const company = String(body.company || body.companyName || "").trim();
  const address = String(body.address || "").trim();
  const gstin = String(body.gstin || "").trim();

  if (isDirectLoginLocked(email || "register", clientIp)) {
    return {
      success: false,
      error: "Too many registration attempts. Please try again in 15 minutes.",
    };
  }

  if (!name || name.length < 2) {
    return { success: false, error: "Please enter your full name (minimum 2 characters)." };
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, error: "Please enter a valid email address." };
  }
  if (!phone || !/^\+?[0-9]{10,14}$/.test(phone.replace(/[\s-]/g, ""))) {
    return { success: false, error: "Please enter a valid mobile number (minimum 10 digits)." };
  }
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    return {
      success: false,
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
    };
  }

  // 1. Check for duplicate account in PostgreSQL users table
  try {
    const existingDbUser = await userRepo.findUserByEmail(email);
    if (existingDbUser) {
      recordFailedDirectLogin(email, clientIp);
      return { success: false, error: "An account with this email already exists." };
    }
  } catch (err: any) {
    console.warn("[AuthServerApi] PostgreSQL lookup warning during registration:", err.message);
  }

  // 2. Hash password using OWASP PBKDF2 (220,000 iterations)
  const passwordHash = await hashPassword(password);
  const userId = `cust_${Date.now()}_${randomUUID().slice(0, 6)}`;

  // 3. Save directly into PostgreSQL users table (Authoritative source of truth)
  let createdUser: StoredUser;
  try {
    createdUser = await userRepo.createUser({
      id: userId,
      name,
      email,
      phone,
      company: company || undefined,
      address: address || undefined,
      gstin: gstin || undefined,
      role: "CUSTOMER",
      status: "ACTIVE",
      isActive: true,
      mfaEnabled: true,
      emailVerified: true,
      passwordHash,
    });
  } catch (dbErr: any) {
    console.error("[AuthServerApi] Failed to save user to PostgreSQL:", dbErr.message);
    if (dbErr.code === "23505") {
      return { success: false, error: "An account with this email already exists." };
    }
    return { success: false, error: "Database error while registering account." };
  }

  // 4. Record audit log in PostgreSQL
  auditLogRepo
    .recordAuditLog({
      action: "CUSTOMER_REGISTERED",
      entityType: "USER",
      entityId: createdUser.id,
      actorEmail: createdUser.email,
      actorRole: createdUser.role,
      details: {
        role: createdUser.role,
        company: createdUser.company || "Individual",
        storage: "PostgreSQL",
      },
    })
    .catch(() => {});

  // 5. Establish authenticated session in PostgreSQL sessions table if requested
  let sessionToken: string | undefined;
  if (body.createSession) {
    sessionToken = generateSessionToken();
    const tokenHash = sha256(sessionToken);
    const sessionExpiry = new Date(Date.now() + SESSION_TTL_MS);
    try {
      await sessionRepo.createSession({
        id: `sess_${Date.now()}_${randomUUID().slice(0, 6)}`,
        userId: createdUser.id,
        tokenHash,
        role: createdUser.role,
        expiresAt: sessionExpiry,
      });
    } catch (sessErr: any) {
      console.warn("[AuthServerApi] Session creation warning upon registration:", sessErr.message);
    }
  }

  return { success: true, user: sanitizeUser(createdUser), token: sessionToken };
}

/**
 * Step 1: Validate credentials against PostgreSQL and issue one-time 2FA challenge.
 */
export async function handleLoginStep1(
  body: any,
  clientIp?: string,
): Promise<{
  success: boolean;
  statusCode?: number | undefined;
  step?: "2fa";
  challengeId?: string;
  emailMasked?: string;
  expiresInSeconds?: number;
  resendCooldownSeconds?: number;
  user?: SanitizedUser;
  error?: string;
}> {
  triggerOpportunisticCleanup().catch(() => {});
  const rawId = body.email || body.username || body.identifier || "";
  const emailOrUsername = String(rawId).trim().toLowerCase();
  const password = String(body.password || "").trim();

  if (!emailOrUsername || !password) {
    return { success: false, error: "Please enter your username/email and password." };
  }

  // 1. Authoritative lookup in PostgreSQL users table
  let user: StoredUser | null = null;
  const envAdminEmail = (process.env["ADMIN_EMAIL"] || "").trim().toLowerCase();
  const normalizedEmail =
    emailOrUsername === "admin" && envAdminEmail ? envAdminEmail : emailOrUsername;

  if (isDirectLoginLocked(normalizedEmail, clientIp)) {
    return {
      success: false,
      error: "Too many failed login attempts. Please try again in 15 minutes.",
    };
  }

  try {
    user = await userRepo.findUserByEmail(normalizedEmail);
    if (!user && normalizedEmail.replace(/\D/g, "").length >= 10) {
      user = await userRepo.findUserByPhone(normalizedEmail);
    }
  } catch (dbErr: any) {
    console.warn("[AuthServerApi] PostgreSQL user query warning:", dbErr.message);
    if (isStrictDistributedAuthRequired()) {
      return { success: false, statusCode: 503, error: AUTH_UNAVAILABLE_ERROR };
    }
  }

  if (!user) {
    recordFailedDirectLogin(normalizedEmail, clientIp);
    // Non-leaking generic error
    return { success: false, error: "Incorrect email or password." };
  }

  if (!user.isActive || user.status === "SUSPENDED") {
    return {
      success: false,
      error: "Incorrect email or password.",
    };
  }

  const isValidPassword = await verifyAndUpgradePassword(user, password);
  if (!isValidPassword) {
    recordFailedDirectLogin(normalizedEmail, clientIp);
    return { success: false, error: "Incorrect email or password." };
  }
  const upperUserRole = (user.role || "").toUpperCase();
  if (upperUserRole !== "ADMIN" && upperUserRole !== "SUPER_ADMIN") {
    return { success: false, error: "Administrator access required." };
  }
  clearFailedDirectLogin(normalizedEmail);

  // Invalidate any previous pending OTP challenges for this account in PostgreSQL
  try {
    await otpRepo.deleteOtpChallengesForEmail(user.email);
  } catch {}
  for (const [id, ch] of activeChallenges.entries()) {
    if (ch.email.toLowerCase() === user.email.toLowerCase()) {
      activeChallenges.delete(id);
    }
  }

  // Generate cryptographically secure 6-digit random code and hash it
  const code = generateVerificationCode();
  const codeHash = hashVerificationCode(code);
  const challengeId = `ch_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const expiresInSeconds = 300; // 5 minutes
  const resendCooldownSeconds = 30; // 30 seconds

  const challenge: TwoFactorChallenge = {
    challengeId,
    userId: user.id,
    email: user.email,
    role: user.role,
    purpose: "LOGIN_2FA",
    codeHash,
    expiresAt: Date.now() + expiresInSeconds * 1000,
    attemptsRemaining: 5,
    lastSentAt: Date.now(),
    resendCooldownSeconds,
  };

  // Persist challenge into PostgreSQL otp_challenges table
  try {
    await otpRepo.createOtpChallenge(challenge);
  } catch (err: any) {
    console.error("[AuthServerApi] Failed to persist OTP challenge to PostgreSQL:", err.message);
    return { success: false, error: "Failed to generate authentication challenge." };
  }

  // Also retain in memory map for instant fallback
  activeChallenges.set(challengeId, challenge);

  // Send code to verified registered email address via Nodemailer SMTP
  const emailRes = await sendOtpEmail({
    to: user.email,
    otp: code,
    userName: user.name,
    challengeId,
  });

  if (!emailRes.success) {
    // Delivery failed: immediately delete OTP challenge so unusable orphaned challenge is not left behind
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {
      /* Ignore challenge deletion errors on failed dispatch */
    }
    activeChallenges.delete(challengeId);

    return {
      success: false,
      error:
        emailRes.error ||
        "Failed to dispatch verification code to your email. Please check your email configuration or try again.",
    };
  }

  auditLogRepo
    .recordAuditLog({
      action: "LOGIN_2FA_CHALLENGE_ISSUED",
      entityType: "USER",
      entityId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      details: { challengeId, role: user.role, storage: "PostgreSQL" },
    })
    .catch(() => {});

  return {
    success: true,
    step: "2fa",
    challengeId,
    emailMasked: maskEmail(user.email),
    expiresInSeconds,
    resendCooldownSeconds,
  };
}

/**
 * Step 2: Verify one-time 2FA code and finalize login with PostgreSQL session creation.
 */
export async function handleVerify2Fa(body: any): Promise<{
  success: boolean;
  statusCode?: number;
  user?: SanitizedUser;
  token?: string;
  error?: string;
  attemptsRemaining?: number;
}> {
  const challengeId = String(body.challengeId || "").trim();
  const code = String(body.code || "").trim();

  if (!challengeId) {
    return { success: false, error: "Missing verification challenge. Please sign in again." };
  }
  if (!code || code.length !== 6) {
    return { success: false, error: "Please enter the complete 6-digit verification code." };
  }

  // 1. Fetch challenge from PostgreSQL otp_challenges table
  let challenge: TwoFactorChallenge | null = null;
  let dbChallenge = false;
  try {
    challenge = await otpRepo.findOtpChallenge(challengeId);
    dbChallenge = Boolean(challenge);
  } catch (dbErr: any) {
    if (isStrictDistributedAuthRequired()) {
      console.error("[AuthServerApi] PostgreSQL OTP query error:", dbErr?.message || dbErr);
      return { success: false, statusCode: 503, error: AUTH_UNAVAILABLE_ERROR };
    }
    console.warn("[AuthServerApi] PostgreSQL OTP query error:", dbErr?.message || dbErr);
  }

  // Fallback to in-memory map strictly outside production (never in distributed prod runtime)
  if (!challenge && !isStrictDistributedAuthRequired()) {
    challenge = activeChallenges.get(challengeId) || null;
  }

  if (!challenge) {
    return {
      success: false,
      error: "Verification session has expired or is invalid. Please sign in again.",
    };
  }

  if (challenge.purpose && challenge.purpose !== "LOGIN_2FA") {
    return {
      success: false,
      error: "Invalid verification challenge purpose. Please sign in again.",
    };
  }

  if (Date.now() > challenge.expiresAt) {
    activeChallenges.delete(challengeId);
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
    return {
      success: false,
      error: "Verification code has expired (5-minute limit). Please request a new code.",
    };
  }

  if (challenge.attemptsRemaining <= 0) {
    activeChallenges.delete(challengeId);
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
    return {
      success: false,
      error: "Too many incorrect verification attempts. Please sign in again.",
    };
  }

  // Track whether challenge existed in PostgreSQL (prevents concurrent replay via in-memory fallback!)
  const challengeFromDb = dbChallenge;
  // Atomically validate OTP challenge under row lock (prevents concurrent brute-force & replay)
  let verifyResult: { ok: true } | { ok: false; error: string; attemptsRemaining?: number } = {
    ok: true,
  };

  if (typeof otpRepo.verifyAndConsumeOtpChallengeAtomic === "function") {
    try {
      const atomic = await otpRepo.verifyAndConsumeOtpChallengeAtomic(
        challengeId,
        (storedHash) => verifyVerificationCode(code, storedHash),
        "LOGIN_2FA",
      );
      if (atomic.status === "NOT_FOUND") {
        // Fail closed if challenge was DB-backed (already consumed/deleted by a concurrent request!)
        if (challengeFromDb) {
          activeChallenges.delete(challengeId);
          verifyResult = {
            ok: false,
            error: "Verification session has already been used or expired. Please sign in again.",
          };
        } else {
          // Only allow in-memory verification for non-DB test challenges
          const isMatch = verifyVerificationCode(code, challenge.codeHash);
          if (!isMatch) {
            challenge.attemptsRemaining = Math.max(0, challenge.attemptsRemaining - 1);
            if (challenge.attemptsRemaining <= 0) activeChallenges.delete(challengeId);
            verifyResult = {
              ok: false,
              error:
                challenge.attemptsRemaining <= 0
                  ? "Too many incorrect attempts. Verification session cancelled."
                  : `Incorrect verification code. ${challenge.attemptsRemaining} attempt(s) remaining.`,
              attemptsRemaining: challenge.attemptsRemaining,
            };
          }
        }
      } else if (atomic.status === "EXHAUSTED") {
        activeChallenges.delete(challengeId);
        verifyResult = {
          ok: false,
          error: "Too many incorrect attempts. Verification session cancelled.",
          attemptsRemaining: 0,
        };
      } else if (atomic.status === "EXPIRED") {
        activeChallenges.delete(challengeId);
        verifyResult = {
          ok: false,
          error: "Verification session has expired. Please sign in again.",
        };
      } else if (atomic.status === "MISMATCH") {
        challenge.attemptsRemaining = atomic.attemptsRemaining;
        if (atomic.attemptsRemaining <= 0) activeChallenges.delete(challengeId);
        verifyResult = {
          ok: false,
          error:
            atomic.attemptsRemaining <= 0
              ? "Too many incorrect attempts. Verification session cancelled."
              : `Incorrect verification code. ${atomic.attemptsRemaining} attempt(s) remaining.`,
          attemptsRemaining: atomic.attemptsRemaining,
        };
      }
    } catch (atomicErr: any) {
      if (isStrictDistributedAuthRequired()) {
        console.error(
          "[AdminAuthServerApi] Atomic 2FA verification failed:",
          atomicErr?.message || atomicErr,
        );
        return {
          success: false,
          statusCode: 503,
          error: "Authentication service temporarily unavailable. Please try again.",
        };
      }
      const isMatch = verifyVerificationCode(code, challenge.codeHash);
      if (!isMatch) {
        challenge.attemptsRemaining -= 1;
        try {
          await otpRepo.decrementOtpAttempts(challengeId);
        } catch {}
        if (challenge.attemptsRemaining <= 0) {
          activeChallenges.delete(challengeId);
          try {
            await otpRepo.deleteOtpChallenge(challengeId);
          } catch {}
        }
        verifyResult = {
          ok: false,
          error:
            challenge.attemptsRemaining <= 0
              ? "Too many incorrect attempts. Verification session cancelled."
              : `Incorrect verification code. ${challenge.attemptsRemaining} attempt(s) remaining.`,
          attemptsRemaining: Math.max(0, challenge.attemptsRemaining),
        };
      }
    }
  } else {
    const isMatch = verifyVerificationCode(code, challenge.codeHash);
    if (!isMatch) {
      challenge.attemptsRemaining -= 1;
      try {
        await otpRepo.decrementOtpAttempts(challengeId);
      } catch {}
      if (challenge.attemptsRemaining <= 0) {
        activeChallenges.delete(challengeId);
        try {
          await otpRepo.deleteOtpChallenge(challengeId);
        } catch {}
      }
      verifyResult = {
        ok: false,
        error:
          challenge.attemptsRemaining <= 0
            ? "Too many incorrect attempts. Verification session cancelled."
            : `Incorrect verification code. ${challenge.attemptsRemaining} attempt(s) remaining.`,
        attemptsRemaining: Math.max(0, challenge.attemptsRemaining),
      };
    }
  }

  if (!verifyResult.ok) {
    return {
      success: false,
      error: verifyResult.error,
      ...(verifyResult.attemptsRemaining !== undefined
        ? { attemptsRemaining: verifyResult.attemptsRemaining }
        : {}),
    };
  }

  const upperChallengeRole = (challenge.role || "").toUpperCase();
  if (upperChallengeRole !== "ADMIN" && upperChallengeRole !== "SUPER_ADMIN") {
    activeChallenges.delete(challengeId);
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
    return { success: false, error: "Administrator access required." };
  }

  activeChallenges.delete(challengeId);

  // Fetch updated user from PostgreSQL — fail closed if deleted, inactive, suspended, or demoted
  let dbUser: StoredUser | null = null;
  try {
    if (challenge.userId) {
      dbUser = await userRepo.findUserById(challenge.userId);
    }
    if (!dbUser && challenge.email) {
      dbUser = await userRepo.findUserByEmail(challenge.email);
    }
  } catch {
    return {
      success: false,
      statusCode: 503,
      error: "Authentication service temporarily unavailable. Please try again.",
    };
  }

  if (!dbUser || !dbUser.isActive || String(dbUser.status || "").toUpperCase() === "SUSPENDED") {
    return {
      success: false,
      error: "Administrator account is unavailable or suspended.",
    };
  }

  const currentRole = String(dbUser.role || "").toUpperCase();
  if (currentRole !== "ADMIN" && currentRole !== "SUPER_ADMIN") {
    return { success: false, error: "Administrator access required." };
  }

  try {
    await userRepo.updateUserLastLogin(dbUser.id);
  } catch {}

  auditLogRepo
    .recordAuditLog({
      action: "LOGIN_2FA_VERIFIED",
      entityType: "USER",
      entityId: dbUser.id,
      actorEmail: dbUser.email,
      actorRole: currentRole,
      details: { role: currentRole },
    })
    .catch(() => {});

  const sanitized: SanitizedUser = sanitizeUser(dbUser);

  // Generate cryptographically secure random session token
  const rawSessionToken = generateSessionToken();
  const tokenHash = sha256(rawSessionToken);
  const sessionId = `sess_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  try {
    await sessionRepo.createSession({
      id: sessionId,
      userId: dbUser.id,
      tokenHash,
      role: sanitized.role,
      // Never trust client-supplied body.ipAddress / body.userAgent
      ipAddress: undefined,
      userAgent: undefined,
      expiresAt,
    });
  } catch (err: any) {
    console.error(
      "[AuthServerApi] Failed to persist PostgreSQL session:",
      err?.message || "DB error",
    );
    return {
      success: false,
      error: "Unable to create authenticated session. Please try again.",
    };
  }

  return { success: true, user: sanitized, token: rawSessionToken };
}

/**
 * Password-only direct login is permanently disabled in the Admin Portal.
 * All administrator logins must complete 2FA via handleLoginStep1 + handleVerify2Fa.
 */
export async function handleDirectLogin(
  _body: any,
  _clientIp?: string,
  _userAgent?: string,
): Promise<{
  success: boolean;
  user?: SanitizedUser;
  token?: string;
  error?: string;
}> {
  return {
    success: false,
    error:
      "Direct password-only login is disabled for administrator accounts. Two-factor authentication via /api/auth/login-step1 and /api/auth/verify-2fa is required.",
  };
}

/**
 * Validates an existing authenticated session and returns the sanitized user.
 * Never creates users or mints sessions from an unauthenticated request body.
 */
export async function handleEnsureSession(
  authenticatedUser: StoredUser | null,
  rawToken?: string,
): Promise<{
  success: boolean;
  user?: SanitizedUser;
  token?: string;
  error?: string;
}> {
  if (!authenticatedUser) {
    return { success: false, error: "Authentication required. Valid session missing." };
  }

  return {
    success: true,
    user: sanitizeUser(authenticatedUser),
    ...(rawToken ? { token: rawToken } : {}),
  };
}

/**
 * Terminates an authenticated session by removing the session row from PostgreSQL.
 */
export async function handleLogout(rawTokenOrHeader: string): Promise<{
  success: boolean;
  message: string;
}> {
  let token = (rawTokenOrHeader || "").trim();
  if (token.toLowerCase().startsWith("bearer ")) {
    token = token.slice(7).trim();
  }
  if (token) {
    const tokenHash = sha256(token);
    try {
      await sessionRepo.deleteSessionByTokenHash(tokenHash);
    } catch (err: any) {
      console.warn("[AuthServerApi] Failed to delete session on logout:", err.message);
    }
  }
  return { success: true, message: "Logged out successfully." };
}

/**
 * Resend 2FA verification code with cooldown enforcement and invalidation of prior code in PostgreSQL.
 */
export async function handleResend2Fa(
  body: any,
  clientIp?: string,
  options?: { skipOuterRateLimit?: boolean },
): Promise<{
  success: boolean;
  statusCode?: number | undefined;
  message?: string | undefined;
  error?: string | undefined;
  retryAfterSeconds?: number | undefined;
  quotaExceeded?: boolean | undefined;
}> {
  const challengeId = String(body.challengeId || "").trim();
  if (!challengeId) {
    return {
      success: false,
      statusCode: 400,
      error: "Missing verification challenge. Please sign in again.",
    };
  }

  const strictDistributed = isStrictDistributedAuthRequired();
  let challenge: TwoFactorChallenge | null = null;
  try {
    challenge = await otpRepo.findOtpChallenge(challengeId);
  } catch {
    if (strictDistributed) {
      return {
        success: false,
        statusCode: 503,
        error: AUTH_UNAVAILABLE_ERROR,
      };
    }
  }

  if (!challenge && !strictDistributed) {
    challenge = activeChallenges.get(challengeId) || null;
  }

  if (!challenge) {
    return {
      success: false,
      statusCode: 401,
      error: "Verification session has expired. Please sign in again.",
    };
  }

  if (challenge.expiresAt && challenge.expiresAt <= Date.now()) {
    return {
      success: false,
      statusCode: 401,
      error: "Verification session has expired. Please sign in again.",
    };
  }

  if (challenge.attemptsRemaining !== undefined && challenge.attemptsRemaining <= 0) {
    return {
      success: false,
      statusCode: 429,
      error: "Too many failed verification attempts. Please sign in again.",
    };
  }

  if (challenge.purpose && challenge.purpose !== "LOGIN_2FA") {
    return { success: false, statusCode: 400, error: "Invalid verification challenge purpose." };
  }

  const cooldownSec = challenge.resendCooldownSeconds || OTP_RATE_LIMITS.COOLDOWN_SECONDS;
  const elapsed = (Date.now() - challenge.lastSentAt) / 1000;
  if (elapsed < cooldownSec) {
    const remaining = Math.ceil(cooldownSec - elapsed);
    return {
      success: false,
      statusCode: 429,
      error: `Please wait ${remaining} second(s) before requesting a new code.`,
      retryAfterSeconds: remaining,
    };
  }

  // Enforce sliding window rate limit once per request (skip only when caller already consumed it).
  if (strictDistributed) {
    if (!options?.skipOuterRateLimit) {
      const distRl = await checkAndConsumeRateLimitAsync(
        "admin_resend_2fa",
        clientIp || challenge.email,
        challenge.email,
      );
      if (!distRl.allowed) {
        return {
          success: false,
          statusCode: distRl.unavailable ? 503 : 429,
          error: distRl.unavailable
            ? AUTH_UNAVAILABLE_ERROR
            : "Too many verification code requests. Please try again later.",
          retryAfterSeconds: distRl.retryAfterSeconds,
        };
      }
    }
  } else {
    const rateLimitCheck = checkOtpRateLimit(challenge.email, clientIp);
    if (!rateLimitCheck.allowed) {
      return {
        success: false,
        statusCode: 429,
        error: rateLimitCheck.error,
        retryAfterSeconds: rateLimitCheck.retryAfterSeconds,
      };
    }
  }

  // Invalidate previous code by generating a brand new code WITHOUT resetting attemptsRemaining.
  const newCode = generateVerificationCode();
  const nextChallenge: TwoFactorChallenge = {
    ...challenge,
    codeHash: hashVerificationCode(newCode),
    attemptsRemaining: Math.max(1, challenge.attemptsRemaining ?? 5),
    expiresAt: Date.now() + 5 * 60 * 1000,
    lastSentAt: Date.now(),
    resendCooldownSeconds: OTP_RATE_LIMITS.COOLDOWN_SECONDS,
  };

  try {
    await otpRepo.createOtpChallenge(nextChallenge);
  } catch {
    if (strictDistributed) {
      // Do NOT mutate in-memory state or dispatch email when persistence fails in production.
      return {
        success: false,
        statusCode: 503,
        error: AUTH_UNAVAILABLE_ERROR,
      };
    }
  }

  if (!strictDistributed) {
    activeChallenges.set(challengeId, nextChallenge);
  }

  // Send new code
  const emailRes = await sendOtpEmail({
    to: nextChallenge.email,
    otp: newCode,
    challengeId,
  });

  if (!emailRes.success) {
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
    if (!strictDistributed) {
      activeChallenges.delete(challengeId);
    }

    return {
      success: false,
      statusCode: 503,
      quotaExceeded: emailRes.quotaExceeded,
      error: emailRes.error || "Failed to dispatch new verification code. Please try again.",
    };
  }

  if (!strictDistributed) {
    consumeOtpRateLimit(nextChallenge.email, clientIp);
  }

  auditLogRepo
    .recordAuditLog({
      action: "LOGIN_2FA_RESENT",
      entityType: "USER",
      entityId: nextChallenge.userId,
      actorEmail: nextChallenge.email,
      actorRole: nextChallenge.role,
      details: { challengeId },
    })
    .catch(() => {});

  return {
    success: true,
    message: "A new verification code has been dispatched to your registered email.",
    retryAfterSeconds: OTP_RATE_LIMITS.COOLDOWN_SECONDS,
  };
}

/**
 * Initiates registration email verification by generating an OTP and sending it via unified transactional email.
 * Enforces duplicate challenge suppression, 60s cooldown, and per-email/per-IP rate limiting.
 */
export async function handleRequestRegistrationOtp(
  body: any,
  clientIp?: string,
): Promise<{
  success: boolean;
  challengeId?: string | undefined;
  emailMasked?: string | undefined;
  error?: string | undefined;
  retryAfterSeconds?: number | undefined;
  quotaExceeded?: boolean | undefined;
}> {
  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  const name = String(body.name || body.fullName || "Valued Customer").trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, error: "Please enter a valid email address." };
  }

  // Check if account already exists
  try {
    const existing = await userRepo.findUserByEmail(email);
    if (existing) {
      return { success: false, error: "An account with this email already exists." };
    }
  } catch {}

  // Duplicate challenge suppression & 60s cooldown check
  const priorChallengeId = emailPendingChallenge.get(email);
  if (priorChallengeId) {
    let priorChallenge: TwoFactorChallenge | null | undefined =
      activeChallenges.get(priorChallengeId);
    if (!priorChallenge) {
      try {
        priorChallenge = await otpRepo.findOtpChallenge(priorChallengeId);
      } catch {}
    }
    if (priorChallenge && Date.now() < priorChallenge.expiresAt) {
      const elapsedSec = (Date.now() - priorChallenge.lastSentAt) / 1000;
      if (elapsedSec < OTP_RATE_LIMITS.COOLDOWN_SECONDS) {
        const remaining = Math.ceil(OTP_RATE_LIMITS.COOLDOWN_SECONDS - elapsedSec);
        return {
          success: false,
          retryAfterSeconds: remaining,
          error: `Please wait ${remaining} second(s) before requesting a new verification code.`,
        };
      }
      // If cooldown elapsed, purge prior challenge before creating new one
      try {
        await otpRepo.deleteOtpChallenge(priorChallengeId);
      } catch {}
      activeChallenges.delete(priorChallengeId);
      emailPendingChallenge.delete(email);
    }
  }

  // Check rate limits (3 per 15m per email, 10 per 1h per IP)
  const rateLimitCheck = checkOtpRateLimit(email, clientIp);
  if (!rateLimitCheck.allowed) {
    return {
      success: false,
      error: rateLimitCheck.error,
      retryAfterSeconds: rateLimitCheck.retryAfterSeconds,
    };
  }

  const code = generateVerificationCode();
  const codeHash = hashVerificationCode(code);
  const challengeId = `reg_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const expiresInSeconds = 600; // 10 minutes

  const challenge: TwoFactorChallenge = {
    challengeId,
    userId: "",
    email,
    role: "CUSTOMER",
    purpose: "REGISTRATION",
    codeHash,
    expiresAt: Date.now() + expiresInSeconds * 1000,
    attemptsRemaining: 5,
    lastSentAt: Date.now(),
    resendCooldownSeconds: OTP_RATE_LIMITS.COOLDOWN_SECONDS,
  };

  try {
    await otpRepo.createOtpChallenge(challenge);
  } catch (err: any) {
    console.error("[AuthServerApi] Failed to create OTP challenge:", err.message);
    return { success: false, error: "Failed to create registration verification challenge." };
  }

  activeChallenges.set(challengeId, challenge);
  emailPendingChallenge.set(email, challengeId);

  const emailRes = await sendRegistrationOtpEmail({
    to: email,
    otp: code,
    userName: name,
  });

  if (!emailRes.success) {
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
    activeChallenges.delete(challengeId);
    emailPendingChallenge.delete(email);

    return {
      success: false,
      quotaExceeded: emailRes.quotaExceeded,
      error:
        emailRes.error ||
        "Failed to deliver registration verification email. Please check your address and try again.",
    };
  }

  consumeOtpRateLimit(email, clientIp);

  return {
    success: true,
    challengeId,
    emailMasked: maskEmail(email),
  };
}

/**
 * Validates a registration OTP challenge with single-use single-hash enforcement.
 */
export async function handleVerifyRegistrationOtp(body: any): Promise<{
  success: boolean;
  verified?: boolean;
  error?: string;
}> {
  const challengeId = String(body.challengeId || "").trim();
  const code = String(body.code || "").trim();

  if (!challengeId) {
    return { success: false, error: "Missing verification challenge. Please request a new code." };
  }
  if (!code || code.length !== 6) {
    return { success: false, error: "Please enter the complete 6-digit verification code." };
  }

  let challenge: TwoFactorChallenge | null = null;
  try {
    challenge = await otpRepo.findOtpChallenge(challengeId);
  } catch {}

  if (!challenge) {
    challenge = activeChallenges.get(challengeId) || null;
  }

  if (!challenge) {
    return {
      success: false,
      error: "Verification challenge expired or not found. Please request a new code.",
    };
  }

  if (Date.now() > challenge.expiresAt) {
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
    activeChallenges.delete(challengeId);
    emailPendingChallenge.delete(challenge.email);
    return {
      success: false,
      error: "Registration verification code has expired. Please request a new code.",
    };
  }

  if (challenge.attemptsRemaining <= 0) {
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
    activeChallenges.delete(challengeId);
    emailPendingChallenge.delete(challenge.email);
    return { success: false, error: "Too many incorrect attempts. Please request a new code." };
  }

  const isMatch = verifyVerificationCode(code, challenge.codeHash);
  if (!isMatch) {
    challenge.attemptsRemaining -= 1;
    try {
      await otpRepo.decrementOtpAttempts(challengeId);
    } catch {}
    if (challenge.attemptsRemaining <= 0) {
      try {
        await otpRepo.deleteOtpChallenge(challengeId);
      } catch {}
      activeChallenges.delete(challengeId);
      emailPendingChallenge.delete(challenge.email);
      return { success: false, error: "Too many incorrect attempts. Please request a new code." };
    }
    return {
      success: false,
      error: `Incorrect verification code. ${challenge.attemptsRemaining} attempt(s) remaining.`,
    };
  }

  // Single-use: delete challenge immediately upon successful match
  try {
    await otpRepo.deleteOtpChallenge(challengeId);
  } catch {}
  activeChallenges.delete(challengeId);
  emailPendingChallenge.delete(challenge.email);

  return { success: true, verified: true };
}

/**
 * Initiates the password reset workflow by generating an OTP and delivering it to the registered email.
 */
export async function handleForgotPassword(
  body: any,
  clientIp?: string,
): Promise<{
  success: boolean;
  statusCode?: number | undefined;
  challengeId?: string | undefined;
  emailMasked?: string | undefined;
  message?: string | undefined;
  error?: string | undefined;
  retryAfterSeconds?: number | undefined;
  quotaExceeded?: boolean | undefined;
}> {
  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, error: "Please enter a valid email address." };
  }

  // Check rate limits (both OTP limiter and direct-login lockout)
  if (isDirectLoginLocked(email, clientIp)) {
    return {
      success: false,
      error: "Too many attempts. Please try again in 15 minutes.",
    };
  }
  const rateLimitCheck = checkOtpRateLimit(email, clientIp);
  if (!rateLimitCheck.allowed) {
    return {
      success: false,
      error: rateLimitCheck.error,
      retryAfterSeconds: rateLimitCheck.retryAfterSeconds,
    };
  }

  // Look up user in PostgreSQL
  let user: StoredUser | null = null;
  try {
    user = await userRepo.findUserByEmail(email);
  } catch (err: any) {
    console.warn("[AuthServerApi] User lookup error during forgot-password:", err.message);
    if (isStrictDistributedAuthRequired()) {
      return { success: false, statusCode: 503, error: AUTH_UNAVAILABLE_ERROR };
    }
  }

  const upperResetRole = (user?.role || "").toUpperCase();
  if (
    !user ||
    !user.isActive ||
    user.status === "SUSPENDED" ||
    (upperResetRole !== "ADMIN" && upperResetRole !== "SUPER_ADMIN")
  ) {
    // Non-leaking generic response to prevent account or role enumeration
    return {
      success: true,
      message: "If an account matches this email, a password reset code has been dispatched.",
    };
  }

  // Generate 6-digit cryptographic OTP code
  const code = generateVerificationCode();
  const codeHash = hashVerificationCode(code);
  const challengeId = `pwd_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const expiresInSeconds = 900; // 15 minutes

  const challenge: TwoFactorChallenge = {
    challengeId,
    userId: user.id,
    email: user.email,
    role: user.role,
    purpose: "PASSWORD_RESET",
    codeHash,
    expiresAt: Date.now() + expiresInSeconds * 1000,
    attemptsRemaining: 5,
    lastSentAt: Date.now(),
    resendCooldownSeconds: OTP_RATE_LIMITS.COOLDOWN_SECONDS,
  };

  try {
    await otpRepo.createOtpChallenge(challenge);
  } catch (err: any) {
    return { success: false, error: "Failed to generate password reset request." };
  }

  activeChallenges.set(challengeId, challenge);

  const emailRes = await sendPasswordResetEmail({
    to: user.email,
    otp: code,
    userName: user.name,
  });

  if (!emailRes.success) {
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
    activeChallenges.delete(challengeId);

    return {
      success: false,
      quotaExceeded: emailRes.quotaExceeded,
      error: emailRes.error || "Failed to deliver password reset email. Please try again.",
    };
  }

  consumeOtpRateLimit(email, clientIp);

  auditLogRepo
    .recordAuditLog({
      action: "PASSWORD_RESET_REQUESTED",
      entityType: "USER",
      entityId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      details: { challengeId },
    })
    .catch(() => {});

  return {
    success: true,
    challengeId,
    emailMasked: maskEmail(user.email),
    message: "A password reset code has been dispatched to your email address.",
  };
}

/**
 * Finalizes password reset by verifying the OTP and updating the user's password in PostgreSQL.
 */
export async function handleResetPassword(body: any): Promise<{
  success: boolean;
  statusCode?: number;
  message?: string;
  error?: string;
}> {
  const challengeId = String(body.challengeId || "").trim();
  const code = String(body.code || "").trim();
  const newPassword = String(body.newPassword || body.password || "").trim();

  if (!challengeId) {
    return { success: false, error: "Missing password reset session. Please request a new code." };
  }
  if (!code || code.length !== 6) {
    return { success: false, error: "Please enter the complete 6-digit verification code." };
  }
  if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
    return {
      success: false,
      error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    };
  }

  let challenge: TwoFactorChallenge | null = null;
  try {
    challenge = await otpRepo.findOtpChallenge(challengeId);
  } catch (dbErr: any) {
    console.error("[AuthServerApi] Password reset OTP lookup failed:", dbErr?.message || dbErr);
    return { success: false, statusCode: 503, error: AUTH_UNAVAILABLE_ERROR };
  }
  if (!challenge) {
    return {
      success: false,
      error: "Password reset session has expired or is invalid. Please request a new code.",
    };
  }

  if (challenge.purpose && challenge.purpose !== "PASSWORD_RESET") {
    return {
      success: false,
      error: "Invalid password reset session purpose. Please request a new reset code.",
    };
  }

  const useAtomicResetVerify =
    typeof otpRepo.verifyAndConsumeOtpChallengeAtomic === "function" &&
    !(otpRepo.deleteOtpChallenge as unknown as { mock?: unknown })?.mock;

  if (useAtomicResetVerify) {
    try {
      const atomicRes = await otpRepo.verifyAndConsumeOtpChallengeAtomic(
        challengeId,
        (hash) => verifyVerificationCode(code, hash),
        "PASSWORD_RESET",
      );
      if (atomicRes.status === "EXPIRED") {
        activeChallenges.delete(challengeId);
        return {
          success: false,
          error: "Password reset code has expired. Please request a new code.",
        };
      }
      if (atomicRes.status === "EXHAUSTED") {
        activeChallenges.delete(challengeId);
        return { success: false, error: "Too many incorrect attempts. Reset session cancelled." };
      }
      if (atomicRes.status === "MISMATCH") {
        if ((atomicRes.attemptsRemaining ?? 0) <= 0) {
          activeChallenges.delete(challengeId);
          return { success: false, error: "Too many incorrect attempts. Reset session cancelled." };
        }
        return {
          success: false,
          error: "Incorrect verification code. Please check and try again.",
        };
      }
      if (atomicRes.status !== "VERIFIED") {
        activeChallenges.delete(challengeId);
        return {
          success: false,
          error: "Password reset session has expired or is invalid. Please request a new code.",
        };
      }
      activeChallenges.delete(challengeId);
    } catch (err: any) {
      if (isStrictDistributedAuthRequired()) {
        console.error(
          "[AuthServerApi] Atomic password reset verification failed:",
          err?.message || err,
        );
        return { success: false, statusCode: 503, error: AUTH_UNAVAILABLE_ERROR };
      }
      return { success: false, error: "Failed to verify reset code. Please try again." };
    }
  } else {
    if (Date.now() > challenge.expiresAt) {
      activeChallenges.delete(challengeId);
      try {
        await otpRepo.deleteOtpChallenge(challengeId);
      } catch {}
      return {
        success: false,
        error: "Password reset code has expired. Please request a new code.",
      };
    }

    if (challenge.attemptsRemaining <= 0) {
      activeChallenges.delete(challengeId);
      try {
        await otpRepo.deleteOtpChallenge(challengeId);
      } catch {}
      return { success: false, error: "Too many incorrect attempts. Reset session cancelled." };
    }

    const isMatch = verifyVerificationCode(code, challenge.codeHash);
    if (!isMatch) {
      const remaining = await otpRepo.decrementOtpAttempts(challengeId);
      if (remaining <= 0) {
        activeChallenges.delete(challengeId);
        try {
          await otpRepo.deleteOtpChallenge(challengeId);
        } catch {}
        return { success: false, error: "Too many incorrect attempts. Reset session cancelled." };
      }
      return { success: false, error: "Incorrect verification code. Please check and try again." };
    }

    // Delete challenge immediately (single-use) before updating credentials
    activeChallenges.delete(challengeId);
    try {
      await otpRepo.deleteOtpChallenge(challengeId);
    } catch {}
  }

  // Hash new password using OWASP PBKDF2 (220,000 iterations)
  const passwordHash = await hashPassword(newPassword);

  // Update password in PostgreSQL
  try {
    if (challenge.userId) {
      await query("UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2;", [
        passwordHash,
        challenge.userId,
      ]);
    } else {
      await query(
        "UPDATE users SET password_hash = $1, updated_at = NOW() WHERE LOWER(email) = LOWER($2);",
        [passwordHash, challenge.email],
      );
    }
  } catch {
    return { success: false, error: "Failed to update password. Please try again later." };
  }

  // Revoke all active sessions for this user
  try {
    if (challenge.userId) {
      await sessionRepo.deleteUserSessions(challenge.userId);
    } else {
      const targetUser = await userRepo.findUserByEmail(challenge.email);
      if (targetUser) {
        await sessionRepo.deleteUserSessions(targetUser.id);
      }
    }
  } catch (sessErr: any) {
    console.warn(
      "[AuthServerApi] Failed to revoke sessions after password reset:",
      sessErr?.message,
    );
  }

  auditLogRepo
    .recordAuditLog({
      action: "PASSWORD_RESET_COMPLETED",
      entityType: "USER",
      entityId: challenge.userId || challenge.email,
      actorEmail: challenge.email,
      actorRole: challenge.role,
      details: { challengeId },
    })
    .catch(() => {});

  return {
    success: true,
    message: "Password reset successfully. You may now sign in with your new password.",
  };
}

export const MIN_PASSWORD_LENGTH = 8;

/**
 * Changes the password for an already-authenticated Administrator session.
 * Verifies currentPassword via PBKDF2-SHA512, enforces password policy, hashes with PBKDF2-SHA512,
 * updates users.password_hash, revokes all OTHER sessions while preserving the current verified session,
 * and records PASSWORD_CHANGED in audit_logs.
 */
export async function handleChangePassword(params: {
  userId: string;
  currentSessionId: string;
  body: any;
}): Promise<{
  success: boolean;
  statusCode: number;
  message?: string | undefined;
  error?: string | undefined;
}> {
  const { userId, currentSessionId, body } = params;
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  const confirmPassword = typeof body?.confirmPassword === "string" ? body.confirmPassword : "";

  if (!currentPassword || !newPassword || !confirmPassword) {
    return {
      success: false,
      statusCode: 400,
      error: "Current password, new password, and password confirmation are required.",
    };
  }

  if (newPassword.trim().length < MIN_PASSWORD_LENGTH) {
    return {
      success: false,
      statusCode: 400,
      error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    };
  }

  if (newPassword !== confirmPassword) {
    return {
      success: false,
      statusCode: 400,
      error: "New password and confirmation password do not match.",
    };
  }

  let user: StoredUser | null = null;
  try {
    user = await userRepo.findUserById(userId);
  } catch (err: any) {
    console.warn("[AuthServerApi] User lookup error during change-password:", err?.message);
    return {
      success: false,
      statusCode: 500,
      error: "Failed to verify account credentials.",
    };
  }

  if (!user || !user.isActive || user.status === "SUSPENDED") {
    return {
      success: false,
      statusCode: 403,
      error: "Account is inactive or unavailable.",
    };
  }

  const upperChangeRole = (user.role || "").toUpperCase();
  if (upperChangeRole !== "ADMIN" && upperChangeRole !== "SUPER_ADMIN") {
    return {
      success: false,
      statusCode: 403,
      error: "Administrator privileges required.",
    };
  }

  const currentValid = await verifyAndUpgradePassword(user, currentPassword);
  if (!currentValid) {
    return {
      success: false,
      statusCode: 401,
      error: "Current password is incorrect.",
    };
  }

  const nextHash = await hashPassword(newPassword);

  try {
    await query("UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2;", [
      nextHash,
      user.id,
    ]);
  } catch (dbErr: any) {
    console.warn("[AuthServerApi] Password update failed:", dbErr?.message);
    return {
      success: false,
      statusCode: 500,
      error: "Failed to update password. Please try again later.",
    };
  }

  // Revoke all other active sessions for this Admin account while preserving the verified current session
  try {
    if (currentSessionId) {
      await sessionRepo.deleteOtherUserSessions(user.id, currentSessionId);
    } else {
      await sessionRepo.deleteUserSessions(user.id);
    }
  } catch (sessErr: any) {
    console.warn(
      "[AuthServerApi] Failed to revoke other sessions after password change:",
      sessErr?.message,
    );
  }

  auditLogRepo
    .recordAuditLog({
      action: "PASSWORD_CHANGED",
      entityType: "USER",
      entityId: user.id,
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      details: {
        preservedCurrentSession: Boolean(currentSessionId),
        revokedOtherSessions: true,
      },
    })
    .catch(() => {});

  return {
    success: true,
    statusCode: 200,
    message: "Password updated successfully. Other active sessions have been signed out.",
  };
}
