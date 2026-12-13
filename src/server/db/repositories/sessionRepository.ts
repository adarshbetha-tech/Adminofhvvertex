import { query } from "../index";

export interface StoredSession {
  id: string;
  userId: string;
  tokenHash: string;
  role: string;
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
  expiresAt: Date;
  createdAt: Date;
  lastActiveAt: Date;
}

export async function createSession(data: {
  id: string;
  userId: string;
  tokenHash: string;
  role: string;
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
  expiresAt: Date;
}): Promise<void> {
  const now = new Date();
  await query(
    `INSERT INTO sessions (
      id, user_id, token_hash, role, ip_address, user_agent, expires_at, created_at, last_active_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    ON CONFLICT (id) DO UPDATE SET
      token_hash = EXCLUDED.token_hash,
      role = EXCLUDED.role,
      expires_at = EXCLUDED.expires_at,
      last_active_at = EXCLUDED.last_active_at;`,
    [
      data.id,
      data.userId,
      data.tokenHash,
      data.role,
      data.ipAddress || null,
      data.userAgent || null,
      data.expiresAt,
      now,
      now,
    ]
  );
}

export async function findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null> {
  const res = await query<any>(
    `SELECT * FROM sessions
     WHERE token_hash = $1
     LIMIT 1;`,
    [tokenHash]
  );

  if (res.rowCount === 0 || !res.rows[0]) {
    return null;
  }

  const row = res.rows[0];
  return {
    id: String(row.id),
    userId: String(row.user_id),
    tokenHash: String(row.token_hash),
    role: String(row.role),
    ipAddress: row.ip_address ? String(row.ip_address) : undefined,
    userAgent: row.user_agent ? String(row.user_agent) : undefined,
    expiresAt: new Date(row.expires_at),
    createdAt: new Date(row.created_at),
    lastActiveAt: new Date(row.last_active_at),
  };
}

export async function touchSession(sessionId: string): Promise<void> {
  await query("UPDATE sessions SET last_active_at = NOW() WHERE id = $1;", [sessionId]);
}

export async function deleteSession(sessionId: string): Promise<void> {
  await query("DELETE FROM sessions WHERE id = $1;", [sessionId]);
}

export async function deleteSessionByTokenHash(tokenHash: string): Promise<boolean> {
  const res = await query("DELETE FROM sessions WHERE token_hash = $1;", [tokenHash]);
  return (res.rowCount ?? 0) > 0;
}

export async function deleteUserSessions(userId: string): Promise<void> {
  await query("DELETE FROM sessions WHERE user_id = $1;", [userId]);
}

export async function deleteOtherUserSessions(
  userId: string,
  keepSessionId: string,
): Promise<void> {
  await query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2;", [
    userId,
    keepSessionId,
  ]);
}

export async function cleanupExpiredSessions(): Promise<number> {
  const res = await query("DELETE FROM sessions WHERE expires_at < NOW();");
  return res.rowCount || 0;
}

