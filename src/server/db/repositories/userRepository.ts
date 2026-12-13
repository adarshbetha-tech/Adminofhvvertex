import { randomUUID } from "node:crypto";
import { query, withTransaction } from "../index";
import { hashPassword } from "../../crypto";
import type { StoredUser, SanitizedUser } from "../../types";

export interface CreateUserInput {
  id?: string | undefined;
  name: string;
  email: string;
  phone: string;
  company?: string | undefined;
  address?: string | undefined;
  gstin?: string | undefined;
  role: StoredUser["role"];
  passwordHash: string;
  status?: StoredUser["status"] | undefined;
  isActive?: boolean | undefined;
  mfaEnabled?: boolean | undefined;
  emailVerified?: boolean | undefined;
}

function mapUserRow(row: any, address?: string): StoredUser {
  return {
    id: String(row.id),
    name: String(row.full_name || ""),
    fullName: String(row.full_name || ""),
    email: String(row.email || "").toLowerCase(),
    phone: String(row.phone || ""),
    company: row.company_name ? String(row.company_name) : undefined,
    companyName: row.company_name ? String(row.company_name) : undefined,
    address: address || (row.address ? String(row.address) : undefined),
    gstin: row.gstin ? String(row.gstin) : undefined,
    role: (row.role || "CUSTOMER") as StoredUser["role"],
    status: (row.status === "ACTIVE" ? "ACTIVE" : "SUSPENDED") as StoredUser["status"],
    isActive: Boolean(row.is_active),
    mfaEnabled: Boolean(row.mfa_enabled),
    emailVerified: Boolean(row.email_verified),
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
    lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : undefined,
    passwordHash: String(row.password_hash || ""),
  };
}

export async function findUserByEmail(email: string): Promise<StoredUser | null> {
  const cleanEmail = email.trim().toLowerCase();
  const res = await query<any>(
    `SELECT u.*, a.line1 AS address
     FROM users u
     LEFT JOIN addresses a ON a.user_id = u.id AND a.is_default = TRUE
     WHERE LOWER(u.email) = $1
     LIMIT 1;`,
    [cleanEmail]
  );

  if (res.rowCount === 0 || !res.rows[0]) {
    return null;
  }
  return mapUserRow(res.rows[0], res.rows[0].address);
}

export async function findUserByPhone(phone: string): Promise<StoredUser | null> {
  const digits = phone.replace(/\D/g, "");
  if (!digits || digits.length < 10) return null;
  const last10 = digits.slice(-10);
  const res = await query<any>(
    `SELECT u.*, a.line1 AS address
     FROM users u
     LEFT JOIN addresses a ON a.user_id = u.id AND a.is_default = TRUE
     WHERE REPLACE(REPLACE(REPLACE(u.phone, ' ', ''), '-', ''), '+', '') LIKE $1
     LIMIT 1;`,
    [`%${last10}`]
  );

  if (res.rowCount === 0 || !res.rows[0]) {
    return null;
  }
  return mapUserRow(res.rows[0], res.rows[0].address);
}

export async function findUserById(id: string): Promise<StoredUser | null> {
  const res = await query<any>(
    `SELECT u.*, a.line1 AS address
     FROM users u
     LEFT JOIN addresses a ON a.user_id = u.id AND a.is_default = TRUE
     WHERE u.id = $1
     LIMIT 1;`,
    [id]
  );

  if (res.rowCount === 0 || !res.rows[0]) {
    return null;
  }
  return mapUserRow(res.rows[0], res.rows[0].address);
}

export async function createUser(input: CreateUserInput): Promise<StoredUser> {
  const id = input.id || `cust_${Date.now()}_${randomUUID().slice(0, 6)}`;
  const cleanEmail = input.email.trim().toLowerCase();
  const now = new Date();

  return withTransaction(async (client) => {
    const userRes = await client.query<any>(
      `INSERT INTO users (
        id, email, password_hash, full_name, phone, company_name, gstin,
        role, status, is_active, mfa_enabled, email_verified, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      RETURNING *;`,
      [
        id,
        cleanEmail,
        input.passwordHash,
        input.name,
        input.phone,
        input.company || null,
        input.gstin || null,
        input.role,
        input.status || "ACTIVE",
        input.isActive ?? true,
        input.mfaEnabled ?? (input.role === "ADMIN" || input.role === "SUPER_ADMIN"),
        input.emailVerified ?? true,
        now,
        now,
      ]
    );

    const createdRow = userRes.rows[0];

    // Persist default delivery address if provided
    if (input.address && input.address.trim()) {
      const addrId = `addr_${randomUUID().slice(0, 8)}`;
      await client.query(
        `INSERT INTO addresses (
          id, user_id, recipient_name, line1, city, state, postal_code, country, phone, is_default, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        ON CONFLICT DO NOTHING;`,
        [
          addrId,
          id,
          input.name,
          input.address.trim(),
          "",
          "",
          "",
          "India",
          input.phone,
          true,
          now,
          now,
        ]
      );
    }

    return mapUserRow(createdRow, input.address);
  });
}

export async function getAllUsers(): Promise<StoredUser[]> {
  const res = await query<any>(
    `SELECT u.*, a.line1 AS address
     FROM users u
     LEFT JOIN addresses a ON a.user_id = u.id AND a.is_default = TRUE
     ORDER BY u.created_at DESC;`
  );

  return res.rows.map((r) => mapUserRow(r, r.address));
}

export async function countUsers(): Promise<number> {
  const res = await query<{ count: string }>("SELECT COUNT(*) AS count FROM users;");
  const countStr = res.rows[0]?.count;
  return countStr ? parseInt(countStr, 10) : 0;
}

export async function updateUserLastLogin(id: string): Promise<void> {
  await query("UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1;", [id]);
}

export interface UpdateUserProfileInput {
  name?: string;
  fullName?: string;
  phone?: string;
  company?: string;
  companyName?: string;
  gstin?: string;
  role?: StoredUser["role"];
  status?: StoredUser["status"];
  isActive?: boolean;
}

/**
 * Securely update customer user profile information in PostgreSQL.
 */
export async function updateUserProfile(
  idOrEmail: string,
  patch: UpdateUserProfileInput,
  isAdmin: boolean = false
): Promise<StoredUser | null> {
  if (!idOrEmail || !idOrEmail.trim()) return null;
  const cleanId = idOrEmail.trim();

  // Find user by id or email
  const existing = await query<any>(
    `SELECT * FROM users WHERE id = $1 OR LOWER(email) = LOWER($1) LIMIT 1;`,
    [cleanId]
  );

  if (existing.rowCount === 0 || !existing.rows[0]) {
    return null;
  }

  const user = existing.rows[0];
  const nextName = patch.name?.trim() || patch.fullName?.trim() || user.full_name;
  const nextPhone = patch.phone !== undefined ? patch.phone.trim() : user.phone;
  const nextCompany = patch.company !== undefined ? (patch.company?.trim() || null) : (patch.companyName !== undefined ? (patch.companyName?.trim() || null) : user.company_name);
  const nextGstin = patch.gstin !== undefined ? (patch.gstin?.trim() || null) : user.gstin;

  // Role and status changes are restricted to administrators
  let nextRole = user.role;
  let nextStatus = user.status;
  let nextIsActive = user.is_active;

  if (isAdmin) {
    if (patch.role) nextRole = patch.role;
    if (patch.status) nextStatus = patch.status;
    if (patch.isActive !== undefined) nextIsActive = patch.isActive;
  }

  const updatedRes = await query<any>(
    `UPDATE users SET
      full_name = $1,
      phone = $2,
      company_name = $3,
      gstin = $4,
      role = $5,
      status = $6,
      is_active = $7,
      updated_at = NOW()
    WHERE id = $8
    RETURNING *;`,
    [
      nextName,
      nextPhone,
      nextCompany,
      nextGstin,
      nextRole,
      nextStatus,
      nextIsActive,
      user.id,
    ]
  );

  if (updatedRes.rowCount === 0 || !updatedRes.rows[0]) {
    return null;
  }

  return mapUserRow(updatedRes.rows[0]);
}

/**
 * Seed initial users from data/users.json if the PostgreSQL users table is empty.
 * Any plaintext password is automatically upgraded to asynchronous OWASP PBKDF2.
 */
export async function seedUsersIfEmpty(fallbackUsers: StoredUser[]): Promise<number> {
  const currentCount = await countUsers();
  if (currentCount > 0) {
    return 0;
  }

  let seeded = 0;
  for (const u of fallbackUsers) {
    try {
      const existing = await findUserByEmail(u.email);
      if (existing) continue;

      // Ensure password hash conforms to OWASP PBKDF2 format
      let safeHash = u.passwordHash;
      if (!safeHash.startsWith("pbkdf2:")) {
        safeHash = await hashPassword(safeHash);
      }

      await createUser({
        id: u.id,
        name: u.name || u.fullName || "User",
        email: u.email,
        phone: u.phone || "+91 98765 00000",
        company: u.company || u.companyName || undefined,
        address: u.address || undefined,
        gstin: u.gstin || undefined,
        role: u.role || "CUSTOMER",
        status: u.status || "ACTIVE",
        isActive: u.isActive ?? true,
        mfaEnabled: u.mfaEnabled ?? (u.role === "ADMIN" || u.role === "SUPER_ADMIN"),
        emailVerified: u.emailVerified ?? true,
        passwordHash: safeHash,
      });
      seeded++;
    } catch (err: any) {
      console.warn(`[UserRepo Seed Warning] Failed to seed user ${u.email}:`, err.message);
    }
  }

  return seeded;
}

