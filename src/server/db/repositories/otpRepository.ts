import { query } from "../index";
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
      resend_available_at = EXCLUDED.resend_available_at;`,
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

export async function cleanupExpiredChallenges(): Promise<number> {
  const res = await query("DELETE FROM otp_challenges WHERE expires_at < NOW();");
  return res.rowCount || 0;
}
