import { pbkdf2, randomBytes, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import pg from "pg";
import { createSupabasePoolOptions } from "../src/server/db/tlsHelper.mjs";

const pbkdf2Async = promisify(pbkdf2);
const CURRENT_ITERATIONS = 220_000;
const KEY_LEN = 64;
const DIGEST = "sha512";

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await pbkdf2Async(password, salt, CURRENT_ITERATIONS, KEY_LEN, DIGEST);
  return `pbkdf2:${DIGEST}:${CURRENT_ITERATIONS}:${salt.toString("hex")}:${hash.toString("hex")}`;
}

function maskEmail(email) {
  const parts = String(email || "").split("@");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return "***";
  const local = parts[0];
  const domain = parts[1];
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  return `${local[0]}${"*".repeat(Math.max(3, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

function resolveConnectionString() {
  const provider = (process.env.DATABASE_PROVIDER || "local").toLowerCase().trim();
  if (provider === "supabase" && process.env.SUPABASE_DATABASE_URL) {
    return { connectionString: process.env.SUPABASE_DATABASE_URL.trim(), isSupabase: true };
  }
  if (process.env.LOCAL_DATABASE_URL) {
    return { connectionString: process.env.LOCAL_DATABASE_URL.trim(), isSupabase: false };
  }
  if (process.env.DATABASE_URL) {
    return {
      connectionString: process.env.DATABASE_URL.trim(),
      isSupabase: process.env.DATABASE_URL.includes("supabase"),
    };
  }
  return null;
}

async function findUserByNormalizedEmail(client, adminEmail, { lock = false } = {}) {
  const lockClause = lock ? "\n       FOR UPDATE" : "";
  const res = await client.query(
    `SELECT id
     FROM users
     WHERE LOWER(email) = LOWER($1)
     ORDER BY (CASE WHEN email = $1 THEN 0 ELSE 1 END), created_at ASC
     LIMIT 1${lockClause};`,
    [adminEmail],
  );
  return res.rows[0] || null;
}

async function main() {
  const isDryRun = process.argv.slice(2).includes("--dry-run");
  const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const adminPassword = (process.env.ADMIN_PASSWORD || "").trim();
  const adminPhone = (process.env.ADMIN_PHONE || "").trim() || "+919182736781";

  const missing = [];
  if (!adminEmail) missing.push("ADMIN_EMAIL");
  if (!adminPassword) missing.push("ADMIN_PASSWORD");

  if (missing.length > 0) {
    console.error(`Error: Missing required environment variable(s): ${missing.join(", ")}`);
    process.exit(1);
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    console.error("Error: ADMIN_EMAIL is not a valid email address.");
    process.exit(1);
  }

  if (adminPassword.length < 8) {
    console.error("Error: ADMIN_PASSWORD must be at least 8 characters long.");
    process.exit(1);
  }

  const dbConfig = resolveConnectionString();
  if (!dbConfig) {
    console.error(
      "Error: Database connection string not configured (SUPABASE_DATABASE_URL, LOCAL_DATABASE_URL, or DATABASE_URL).",
    );
    process.exit(1);
  }

  const pool = new pg.Pool(
    dbConfig.isSupabase
      ? createSupabasePoolOptions(dbConfig.connectionString)
      : { connectionString: dbConfig.connectionString },
  );

  const client = await pool.connect();
  try {
    if (isDryRun) {
      const existingUser = await findUserByNormalizedEmail(client, adminEmail);
      const action = existingUser ? "update" : "create";
      let sessionsToDelete = 0;
      if (existingUser) {
        const sessRes = await client.query(
          "SELECT COUNT(*)::int AS count FROM sessions WHERE user_id = $1;",
          [existingUser.id],
        );
        sessionsToDelete = sessRes.rows[0]?.count ?? 0;
      }
      console.log(
        `[dry-run] Would ${action} admin for ${maskEmail(adminEmail)} (sessions to delete: ${sessionsToDelete})`,
      );
      return;
    }

    await client.query("BEGIN");

    const passwordHash = await hashPassword(adminPassword);

    // Look up strictly by ADMIN_EMAIL (case-insensitive); never match other ADMIN accounts
    const existingUser = await findUserByNormalizedEmail(client, adminEmail, { lock: true });

    let adminId;
    let action;
    if (existingUser) {
      adminId = existingUser.id;
      await client.query(
        `UPDATE users
         SET password_hash = $1,
             role = 'ADMIN',
             status = 'ACTIVE',
             is_active = TRUE,
             mfa_enabled = TRUE,
             email_verified = TRUE,
             updated_at = NOW()
         WHERE id = $2;`,
        [passwordHash, adminId],
      );
      action = "updated";
    } else {
      const newId = `admin_${Date.now()}_${randomUUID().slice(0, 6)}`;
      const upsertRes = await client.query(
        `INSERT INTO users (
           id, full_name, email, phone, role, status, is_active, mfa_enabled, email_verified, password_hash, created_at, updated_at
         ) VALUES (
           $1, 'Administrator', $2, $3, 'ADMIN', 'ACTIVE', TRUE, TRUE, TRUE, $4, NOW(), NOW()
         )
         ON CONFLICT (email) DO UPDATE
           SET password_hash = EXCLUDED.password_hash,
               role = 'ADMIN',
               status = 'ACTIVE',
               is_active = TRUE,
               mfa_enabled = TRUE,
               email_verified = TRUE,
               updated_at = NOW()
         RETURNING id, (xmax = 0) AS inserted;`,
        [newId, adminEmail, adminPhone, passwordHash],
      );
      adminId = upsertRes.rows[0].id;
      action = upsertRes.rows[0].inserted ? "created" : "updated";
    }

    // Invalidate all existing sessions for this admin account
    const sessionsRes = await client.query("DELETE FROM sessions WHERE user_id = $1;", [adminId]);
    const deletedSessions = sessionsRes.rowCount ?? 0;

    await client.query("COMMIT");
    const statusText = action === "created" ? "Admin created" : "Admin updated";
    console.log(
      `${statusText} for ${maskEmail(adminEmail)} (sessions deleted: ${deletedSessions})`,
    );
  } catch (err) {
    if (!isDryRun) {
      await client.query("ROLLBACK").catch(() => {});
    }
    console.error("Error updating admin account:", err?.message || String(err));
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
