import { randomUUID } from "node:crypto";
import { adminQuery, query, withTransaction } from "../index";

export interface AddressRecord {
  id: string;
  userId: string;
  recipientName: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  company?: string | null;
  label?: string | null;
  addressType: "SHIPPING" | "BILLING" | "BOTH";
  isDefault: boolean;
  isDefaultShipping: boolean;
  isDefaultBilling: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAddressInput {
  id?: string;
  userId: string;
  recipientName: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  postalCode: string;
  country?: string | null;
  phone: string;
  company?: string | null;
  label?: string | null;
  addressType?: "SHIPPING" | "BILLING" | "BOTH";
  isDefaultShipping?: boolean;
  isDefaultBilling?: boolean;
  isDefault?: boolean;
}

export interface UpdateAddressInput {
  recipientName?: string;
  line1?: string;
  line2?: string | null;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  phone?: string;
  company?: string | null;
  label?: string | null;
  addressType?: "SHIPPING" | "BILLING" | "BOTH";
  isDefaultShipping?: boolean;
  isDefaultBilling?: boolean;
  isDefault?: boolean;
}

function mapAddressRow(row: any): AddressRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    recipientName: String(row.recipient_name || ""),
    line1: String(row.line1 || ""),
    line2: row.line2 ? String(row.line2) : null,
    city: String(row.city || ""),
    state: String(row.state || ""),
    postalCode: String(row.postal_code || ""),
    country: String(row.country || "India"),
    phone: String(row.phone || ""),
    company: row.company ? String(row.company) : null,
    label: row.label ? String(row.label) : null,
    addressType: (row.address_type || "SHIPPING") as AddressRecord["addressType"],
    isDefault: Boolean(row.is_default || row.is_default_shipping),
    isDefaultShipping: Boolean(row.is_default_shipping ?? row.is_default),
    isDefaultBilling: Boolean(row.is_default_billing ?? row.is_default),
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

/**
 * Retrieve all addresses belonging to a specific customer.
 * Enforces ownership boundary at database query level.
 */
export async function getAddressesByUserId(userId: string): Promise<AddressRecord[]> {
  if (!userId || !userId.trim()) return [];
  const res = await query<any>(
    `SELECT * FROM addresses 
     WHERE user_id = $1 
     ORDER BY is_default_shipping DESC, is_default DESC, created_at DESC;`,
    [userId.trim()],
  );
  return res.rows.map(mapAddressRow);
}

/**
 * Retrieve addresses for multiple customers in one batched query (avoids N+1 directory queries).
 */
export async function getAddressesByUserIds(
  userIds: string[],
): Promise<Map<string, AddressRecord[]>> {
  const byUser = new Map<string, AddressRecord[]>();
  const cleanIds = Array.from(new Set(userIds.map((id) => id.trim()).filter(Boolean)));
  if (cleanIds.length === 0) return byUser;

  const res = await adminQuery<any>(
    `SELECT * FROM addresses
     WHERE user_id = ANY($1::varchar[])
     ORDER BY is_default_shipping DESC, is_default DESC, created_at DESC;`,
    [cleanIds],
  );

  for (const row of res.rows) {
    const rec = mapAddressRow(row);
    const list = byUser.get(rec.userId) || [];
    list.push(rec);
    byUser.set(rec.userId, list);
  }
  return byUser;
}

/**
 * Retrieve a specific address by ID.
 * If userId is provided, validates that the address belongs to that customer.
 */
export async function getAddressById(id: string, userId?: string): Promise<AddressRecord | null> {
  if (!id || !id.trim()) return null;

  if (userId) {
    const res = await query<any>(
      `SELECT * FROM addresses WHERE id = $1 AND user_id = $2 LIMIT 1;`,
      [id.trim(), userId.trim()],
    );
    if (res.rowCount === 0 || !res.rows[0]) return null;
    return mapAddressRow(res.rows[0]);
  }

  const res = await query<any>(`SELECT * FROM addresses WHERE id = $1 LIMIT 1;`, [id.trim()]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapAddressRow(res.rows[0]);
}

/**
 * Add a new delivery or billing address for a customer.
 * Automatically designates as default if it is the customer's first address.
 */
export async function addAddress(input: CreateAddressInput): Promise<AddressRecord> {
  const userId = input.userId?.trim();
  if (!userId) {
    throw new Error("Address requires a valid customer userId.");
  }
  if (!input.recipientName?.trim()) {
    throw new Error("Recipient name is required.");
  }
  if (!input.line1?.trim()) {
    throw new Error("Street address line 1 is required.");
  }
  if (!input.phone?.trim()) {
    throw new Error("Contact phone number is required.");
  }

  const id =
    input.id?.trim() || `addr_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const country = input.country?.trim() || "India";
  const addressType = input.addressType || "SHIPPING";

  return withTransaction(async (client) => {
    // Check existing address count for this user
    const countRes = await client.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM addresses WHERE user_id = $1;`,
      [userId],
    );
    const existingCount = parseInt(countRes.rows[0]?.count || "0", 10);
    const isFirstAddress = existingCount === 0;

    const isShippingDefault = Boolean(isFirstAddress || input.isDefaultShipping || input.isDefault);
    const isBillingDefault = Boolean(isFirstAddress || input.isDefaultBilling);

    if (isShippingDefault) {
      await client.query(
        `UPDATE addresses SET is_default_shipping = FALSE, is_default = FALSE, updated_at = NOW() WHERE user_id = $1;`,
        [userId],
      );
    }
    if (isBillingDefault) {
      await client.query(
        `UPDATE addresses SET is_default_billing = FALSE, updated_at = NOW() WHERE user_id = $1;`,
        [userId],
      );
    }

    const insertRes = await client.query<any>(
      `INSERT INTO addresses (
        id, user_id, recipient_name, line1, line2, city, state, postal_code, country, phone,
        company, label, address_type, is_default, is_default_shipping, is_default_billing, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, NOW(), NOW())
      RETURNING *;`,
      [
        id,
        userId,
        input.recipientName.trim(),
        input.line1.trim(),
        input.line2?.trim() || null,
        input.city?.trim() || "",
        input.state?.trim() || "",
        input.postalCode?.trim() || "",
        country,
        input.phone.trim(),
        input.company?.trim() || null,
        input.label?.trim() || null,
        addressType,
        isShippingDefault,
        isShippingDefault,
        isBillingDefault,
      ],
    );

    return mapAddressRow(insertRes.rows[0]);
  });
}

/**
 * Update an existing address.
 * Strictly verifies customer ownership to prevent cross-account tampering.
 */
export async function updateAddress(
  id: string,
  userId: string,
  patch: UpdateAddressInput,
): Promise<AddressRecord> {
  if (!id || !id.trim()) throw new Error("Address ID is required.");
  if (!userId || !userId.trim()) throw new Error("Customer user ID is required.");

  return withTransaction(async (client) => {
    // 1. Fetch current address with row-level lock
    const existingRes = await client.query<any>(
      `SELECT * FROM addresses WHERE id = $1 FOR UPDATE;`,
      [id.trim()],
    );

    if (existingRes.rowCount === 0 || !existingRes.rows[0]) {
      throw new Error(`Address not found: ${id}`);
    }

    const existing = existingRes.rows[0];
    if (existing.user_id !== userId.trim()) {
      throw new Error("Unauthorized: You do not have permission to modify this address.");
    }

    // 2. Handle default toggles
    const wantsDefaultShipping = patch.isDefaultShipping ?? patch.isDefault;
    if (wantsDefaultShipping === true) {
      await client.query(
        `UPDATE addresses SET is_default_shipping = FALSE, is_default = FALSE, updated_at = NOW() WHERE user_id = $1;`,
        [userId.trim()],
      );
    }

    if (patch.isDefaultBilling === true) {
      await client.query(
        `UPDATE addresses SET is_default_billing = FALSE, updated_at = NOW() WHERE user_id = $1;`,
        [userId.trim()],
      );
    }

    // 3. Construct update query
    const recipientName =
      patch.recipientName !== undefined ? patch.recipientName.trim() : existing.recipient_name;
    const line1 = patch.line1 !== undefined ? patch.line1.trim() : existing.line1;
    const line2 = patch.line2 !== undefined ? patch.line2?.trim() || null : existing.line2;
    const city = patch.city !== undefined ? patch.city.trim() : existing.city;
    const state = patch.state !== undefined ? patch.state.trim() : existing.state;
    const postalCode =
      patch.postalCode !== undefined ? patch.postalCode.trim() : existing.postal_code;
    const country = patch.country !== undefined ? patch.country.trim() : existing.country;
    const phone = patch.phone !== undefined ? patch.phone.trim() : existing.phone;
    const company = patch.company !== undefined ? patch.company?.trim() || null : existing.company;
    const label = patch.label !== undefined ? patch.label?.trim() || null : existing.label;
    const addressType = patch.addressType !== undefined ? patch.addressType : existing.address_type;
    const isDefaultShipping =
      wantsDefaultShipping !== undefined ? wantsDefaultShipping : existing.is_default_shipping;
    const isDefaultBilling =
      patch.isDefaultBilling !== undefined ? patch.isDefaultBilling : existing.is_default_billing;
    const isDefault = isDefaultShipping;

    const updateRes = await client.query<any>(
      `UPDATE addresses SET
        recipient_name = $1,
        line1 = $2,
        line2 = $3,
        city = $4,
        state = $5,
        postal_code = $6,
        country = $7,
        phone = $8,
        company = $9,
        label = $10,
        address_type = $11,
        is_default = $12,
        is_default_shipping = $13,
        is_default_billing = $14,
        updated_at = NOW()
      WHERE id = $15 AND user_id = $16
      RETURNING *;`,
      [
        recipientName,
        line1,
        line2,
        city,
        state,
        postalCode,
        country,
        phone,
        company,
        label,
        addressType,
        isDefault,
        isDefaultShipping,
        isDefaultBilling,
        id.trim(),
        userId.trim(),
      ],
    );

    return mapAddressRow(updateRes.rows[0]);
  });
}

/**
 * Delete a customer address.
 * Strictly verifies ownership. If the deleted address was the default,
 * automatically promotes the most recent remaining address to default.
 */
export async function deleteAddress(id: string, userId: string): Promise<boolean> {
  if (!id || !id.trim() || !userId || !userId.trim()) return false;

  return withTransaction(async (client) => {
    const existingRes = await client.query<any>(
      `SELECT * FROM addresses WHERE id = $1 FOR UPDATE;`,
      [id.trim()],
    );

    if (existingRes.rowCount === 0 || !existingRes.rows[0]) {
      return false;
    }

    const existing = existingRes.rows[0];
    if (existing.user_id !== userId.trim()) {
      throw new Error("Unauthorized: You do not have permission to delete this address.");
    }

    const wasDefaultShipping = Boolean(existing.is_default_shipping || existing.is_default);
    const wasDefaultBilling = Boolean(existing.is_default_billing);

    await client.query(`DELETE FROM addresses WHERE id = $1 AND user_id = $2;`, [
      id.trim(),
      userId.trim(),
    ]);

    // Promote fallback default if deleted address was default
    if (wasDefaultShipping) {
      await client.query(
        `UPDATE addresses 
         SET is_default_shipping = TRUE, is_default = TRUE, updated_at = NOW()
         WHERE id = (
           SELECT id FROM addresses 
           WHERE user_id = $1 
           ORDER BY created_at DESC 
           LIMIT 1
         );`,
        [userId.trim()],
      );
    }

    if (wasDefaultBilling) {
      await client.query(
        `UPDATE addresses 
         SET is_default_billing = TRUE, updated_at = NOW()
         WHERE id = (
           SELECT id FROM addresses 
           WHERE user_id = $1 
           ORDER BY created_at DESC 
           LIMIT 1
         );`,
        [userId.trim()],
      );
    }

    return true;
  });
}

/**
 * Designate an address as the default shipping address.
 */
export async function setDefaultShippingAddress(
  id: string,
  userId: string,
): Promise<AddressRecord> {
  if (!id || !id.trim() || !userId || !userId.trim()) {
    throw new Error("Address ID and User ID are required.");
  }

  return withTransaction(async (client) => {
    const checkRes = await client.query<any>(
      `SELECT id, user_id FROM addresses WHERE id = $1 FOR UPDATE;`,
      [id.trim()],
    );

    if (checkRes.rowCount === 0 || !checkRes.rows[0]) {
      throw new Error(`Address not found: ${id}`);
    }

    if (checkRes.rows[0].user_id !== userId.trim()) {
      throw new Error("Unauthorized: You do not have permission to set this address as default.");
    }

    await client.query(
      `UPDATE addresses SET is_default_shipping = FALSE, is_default = FALSE, updated_at = NOW() WHERE user_id = $1;`,
      [userId.trim()],
    );

    const updateRes = await client.query<any>(
      `UPDATE addresses SET is_default_shipping = TRUE, is_default = TRUE, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *;`,
      [id.trim(), userId.trim()],
    );

    return mapAddressRow(updateRes.rows[0]);
  });
}

/**
 * Designate an address as the default billing address.
 */
export async function setDefaultBillingAddress(id: string, userId: string): Promise<AddressRecord> {
  if (!id || !id.trim() || !userId || !userId.trim()) {
    throw new Error("Address ID and User ID are required.");
  }

  return withTransaction(async (client) => {
    const checkRes = await client.query<any>(
      `SELECT id, user_id FROM addresses WHERE id = $1 FOR UPDATE;`,
      [id.trim()],
    );

    if (checkRes.rowCount === 0 || !checkRes.rows[0]) {
      throw new Error(`Address not found: ${id}`);
    }

    if (checkRes.rows[0].user_id !== userId.trim()) {
      throw new Error("Unauthorized: You do not have permission to set this address as default.");
    }

    await client.query(
      `UPDATE addresses SET is_default_billing = FALSE, updated_at = NOW() WHERE user_id = $1;`,
      [userId.trim()],
    );

    const updateRes = await client.query<any>(
      `UPDATE addresses SET is_default_billing = TRUE, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *;`,
      [id.trim(), userId.trim()],
    );

    return mapAddressRow(updateRes.rows[0]);
  });
}
