import { query, withTransaction } from "../index";
import { randomUUID } from "node:crypto";
import type { TwoFactorChallenge } from "../../types";

export async function createOtpChallenge(challenge: TwoFactorChallenge): Promise<void> {
  const expiresAtDate = new Date(challenge.expiresAt);
  const resendAvailableDate = new Date(
    challenge.lastSentAt + challenge.resendCooldownSeconds * 1000,
  );

  // If user_id exists in users table, set it; otherwise leave null
  let userIdVal: string | null = challenge.userId || null;
  if (userIdVal) {
    const userCheck = await query("SELECT id FROM users WHERE id = $1 LIMIT 1;", [userIdVal]);
    if (userCheck.rowCount === 0) {
      userIdVal = null;
    }
  }

  await query(
    `INSERT INTO otp_challenges (
      id, user_id, email, code_hash, purpose, attempts_remaining, expires_at, resend_available_at, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
    ON CONFLICT (id) DO UPDATE SET
      code_hash = EXCLUDED.code_hash,
      attempts_remaining = EXCLUDED.attempts_remaining,
      expires_at = EXCLUDED.expires_at,
      resend_available_at = EXCLUDED.resend_available_at,
      created_at = NOW();`,
    [
      challenge.challengeId,
      userIdVal,
      challenge.email.toLowerCase().trim(),
      challenge.codeHash,
      challenge.purpose || "LOGIN_2FA",
      challenge.attemptsRemaining,
      expiresAtDate,
      resendAvailableDate,
    ],
  );
}

export async function findOtpChallenge(challengeId: string): Promise<TwoFactorChallenge | null> {
  const res = await query<any>(
    `SELECT oc.*, u.role AS user_role FROM otp_challenges oc
     LEFT JOIN users u ON u.id = oc.user_id
     WHERE oc.id = $1
     LIMIT 1;`,
    [challengeId],
  );

  if (res.rowCount === 0 || !res.rows[0]) {
    return null;
  }

  const row = res.rows[0];
  const expiresAt = new Date(row.expires_at).getTime();
  const createdAt = new Date(row.created_at).getTime();
  const resendAt = new Date(row.resend_available_at).getTime();
  const cooldownSec = Math.max(0, Math.round((resendAt - createdAt) / 1000)) || 30;

  return {
    challengeId: String(row.id),
    userId: String(row.user_id || ""),
    email: String(row.email || "").toLowerCase(),
    role: row.user_role || "CUSTOMER",
    codeHash: String(row.code_hash || ""),
    purpose: row.purpose || "LOGIN_2FA",
    expiresAt,
    attemptsRemaining: Number(row.attempts_remaining || 0),
    lastSentAt: createdAt,
    resendCooldownSeconds: cooldownSec,
  };
}

export async function decrementOtpAttempts(challengeId: string): Promise<number> {
  const res = await query<{ attempts_remaining: number }>(
    `UPDATE otp_challenges
     SET attempts_remaining = GREATEST(0, attempts_remaining - 1)
     WHERE id = $1
     RETURNING attempts_remaining;`,
    [challengeId],
  );

  if (res.rowCount === 0 || !res.rows[0]) {
    return 0;
  }
  return Number(res.rows[0].attempts_remaining);
}

export async function deleteOtpChallenge(challengeId: string): Promise<void> {
  await query("DELETE FROM otp_challenges WHERE id = $1;", [challengeId]);
}

export async function deleteOtpChallengesForEmail(email: string): Promise<void> {
  await query("DELETE FROM otp_challenges WHERE LOWER(email) = LOWER($1);", [email.trim()]);
}

export type AtomicOtpVerifyResult =
  | { status: "NOT_FOUND" }
  | { status: "EXPIRED" }
  | { status: "EXHAUSTED" }
  | { status: "MISMATCH"; attemptsRemaining: number }
  | { status: "VERIFIED"; email: string; userId: string };

/**
 * Atomically locks the OTP challenge row (`FOR UPDATE`), checks expiry and remaining attempts,
 * verifies the submitted code, and either decrements attempts or deletes the challenge on match.
 */
export async function verifyAndConsumeOtpChallengeAtomic(
  challengeId: string,
  checkCode: (codeHash: string) => boolean,
  expectedPurpose?: string,
): Promise<AtomicOtpVerifyResult> {
  return withTransaction(async (client) => {
    const res = await client.query<any>(
      "SELECT id, user_id, email, purpose, code_hash, attempts_remaining, expires_at FROM otp_challenges WHERE id = $1 LIMIT 1 FOR UPDATE;",
      [challengeId],
    );
    if (!res.rowCount || !res.rows[0]) {
      return { status: "NOT_FOUND" };
    }
    const row = res.rows[0];
    if (expectedPurpose && String(row.purpose || "") !== expectedPurpose) {
      return { status: "NOT_FOUND" };
    }
    const expiresAt = new Date(row.expires_at).getTime();
    if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) {
      await client.query("DELETE FROM otp_challenges WHERE id = $1;", [challengeId]);
      return { status: "EXPIRED" };
    }
    const remaining = Number(row.attempts_remaining || 0);
    if (remaining <= 0) {
      await client.query("DELETE FROM otp_challenges WHERE id = $1;", [challengeId]);
      return { status: "EXHAUSTED" };
    }
    if (!checkCode(String(row.code_hash || ""))) {
      const nextRemaining = Math.max(0, remaining - 1);
      if (nextRemaining <= 0) {
        await client.query("DELETE FROM otp_challenges WHERE id = $1;", [challengeId]);
      } else {
        await client.query("UPDATE otp_challenges SET attempts_remaining = $1 WHERE id = $2;", [
          nextRemaining,
          challengeId,
        ]);
      }
      return { status: "MISMATCH", attemptsRemaining: nextRemaining };
    }
    await client.query("DELETE FROM otp_challenges WHERE id = $1;", [challengeId]);
    return {
      status: "VERIFIED",
      email: String(row.email || "").toLowerCase(),
      userId: String(row.user_id || ""),
    };
  });
}

export async function cleanupExpiredChallenges(): Promise<number> {
  const res = await query("DELETE FROM otp_challenges WHERE expires_at < NOW();");
  return res.rowCount || 0;
}

export interface SlidingWindowLimitRule {
  scope: string;
  bucketKey: string;
  windowMs: number;
  maxAllowed: number;
  reason?: string;
}

export interface SlidingWindowLimitResult {
  allowed: boolean;
  violatedScope?: string;
  reason?: string;
  retryAfterSeconds?: number;
  count: number;
  insertedIds: string[];
}

function hashAdvisoryKey(scope: string, bucketKey: string): string {
  // Deterministic 32-bit FNV-1a signed integer pair encoded as bigint string for pg_advisory_xact_lock
  let h = 2166136261;
  const input = `${scope}:${bucketKey}`;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return String(h | 0);
}

/**
 * Atomically checks and consumes distributed sliding-window rate limits backed by
 * PostgreSQL `auth_rate_limit_events` with `pg_advisory_xact_lock` (Finding H-05).
 */
export async function checkAndConsumeSlidingWindowRateLimits(
  rules: SlidingWindowLimitRule[],
): Promise<SlidingWindowLimitResult> {
  const normalizedRules = rules
    .map((r) => ({
      scope: String(r.scope || "").trim(),
      bucketKey: String(r.bucketKey || "")
        .trim()
        .toLowerCase(),
      windowMs: Math.max(1000, Math.floor(Number(r.windowMs) || 60000)),
      maxAllowed: Math.max(1, Math.floor(Number(r.maxAllowed) || 1)),
      reason: r.reason || "RATE_LIMIT",
    }))
    .sort((a, b) => `${a.scope}:${a.bucketKey}`.localeCompare(`${b.scope}:${b.bucketKey}`));

  return withTransaction(async (client) => {
    let maxObserved = 0;
    for (const rule of normalizedRules) {
      const lockId = hashAdvisoryKey(rule.scope, rule.bucketKey);
      await client.query("SELECT pg_advisory_xact_lock($1::bigint);", [lockId]);

      const countRes = await client.query<{ cnt: string; retry_after_sec: number }>(
        `SELECT COUNT(*)::text AS cnt,
                GREATEST(1, CEIL(EXTRACT(EPOCH FROM (MIN(created_at) + ($3::bigint * INTERVAL '1 millisecond') - NOW()))))::int AS retry_after_sec
         FROM auth_rate_limit_events
         WHERE scope = $1
           AND bucket_key = $2
           AND created_at > (NOW() - ($3::bigint * INTERVAL '1 millisecond'));`,
        [rule.scope, rule.bucketKey, rule.windowMs],
      );
      const count = parseInt(countRes.rows[0]?.cnt || "0", 10) || 0;
      if (count > maxObserved) maxObserved = count;
      if (count >= rule.maxAllowed) {
        return {
          allowed: false,
          violatedScope: rule.scope,
          reason: rule.reason,
          retryAfterSeconds: Math.max(
            1,
            Number(countRes.rows[0]?.retry_after_sec ?? Math.ceil(rule.windowMs / 1000)),
          ),
          count,
          insertedIds: [],
        };
      }
    }

    const insertedIds: string[] = [];
    for (const rule of normalizedRules) {
      const id = `arl_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      await client.query(
        `INSERT INTO auth_rate_limit_events (id, scope, bucket_key, created_at, expires_at)
         VALUES ($1, $2, $3, NOW(), NOW() + ($4::bigint * INTERVAL '1 millisecond'));`,
        [id, rule.scope, rule.bucketKey, rule.windowMs],
      );
      insertedIds.push(id);
    }

    return {
      allowed: true,
      count: maxObserved,
      insertedIds,
    };
  });
}

export async function cleanupExpiredRateLimitEvents(): Promise<number> {
  const res = await query("DELETE FROM auth_rate_limit_events WHERE expires_at < NOW();");
  return res.rowCount || 0;
}
