import type { PoolClient } from "pg";
import { query } from "../index";

export interface StoredCancellationRequest {
  id: string;
  orderId: string;
  customerId: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  adminNotes?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  refundId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredDamageClaim {
  id: string;
  orderId: string;
  orderItemId: string;
  customerId: string;
  quantity: number;
  description: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "REPLACED" | "REFUNDED";
  resolutionType?: "REPLACEMENT" | "REFUND_EXCEPTION" | "REJECTED" | null;
  adminNotes?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  evidence?: StoredClaimEvidence[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredClaimEvidence {
  id: string;
  claimId: string;
  filePath: string;
  originalName: string;
  mimeType: string;
  fileSizeBytes: number;
  uploadedAt: string;
}

export interface StoredReplacement {
  id: string;
  claimId: string;
  orderId: string;
  orderItemId: string;
  customerId: string;
  quantity: number;
  status: "PROCESSING" | "DISPATCHED" | "DELIVERED" | "CANCELLED";
  carrier?: string | null;
  trackingNumber?: string | null;
  adminNotes?: string | null;
  dispatchedAt?: string | null;
  deliveredAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export const VALID_DAMAGE_CLAIM_STATUSES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "REPLACED",
  "REFUNDED",
] as const;

export const VALID_RESOLUTION_TYPES = ["REPLACEMENT", "REFUND_EXCEPTION", "REJECTED"] as const;

export const VALID_REPLACEMENT_STATUSES = [
  "PROCESSING",
  "DISPATCHED",
  "DELIVERED",
  "CANCELLED",
] as const;

export type DamageClaimStatus = (typeof VALID_DAMAGE_CLAIM_STATUSES)[number];
export type DamageClaimResolutionType = (typeof VALID_RESOLUTION_TYPES)[number];
export type ReplacementShipmentStatus = (typeof VALID_REPLACEMENT_STATUSES)[number];

export function isValidDamageClaimStatus(value: unknown): value is DamageClaimStatus {
  if (typeof value !== "string") return false;
  return (VALID_DAMAGE_CLAIM_STATUSES as readonly string[]).includes(value.trim().toUpperCase());
}

export function isValidResolutionType(value: unknown): value is DamageClaimResolutionType {
  if (typeof value !== "string") return false;
  return (VALID_RESOLUTION_TYPES as readonly string[]).includes(value.trim().toUpperCase());
}

export function isValidReplacementStatus(value: unknown): value is ReplacementShipmentStatus {
  if (typeof value !== "string") return false;
  return (VALID_REPLACEMENT_STATUSES as readonly string[]).includes(value.trim().toUpperCase());
}

export interface EnrichedDamageClaim extends StoredDamageClaim {
  claimId: string;
  orderNumber: string;
  orderStatus?: string | null;
  deliveryDate?: string | null;
  orderCreatedAt?: string | null;
  isWithinWindow: boolean;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  companyName?: string | null;
  customer: {
    fullName: string;
    email: string;
    phone?: string | null;
    companyName?: string | null;
  };
  productId?: string | null;
  productName: string;
  variantName?: string | null;
  sku?: string | null;
  packSize?: string | null;
  orderedQuantity?: number | null;
  reason: string;
  replacementId?: string | null;
  replacementStatus?: StoredReplacement["status"] | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  replacementAdminNotes?: string | null;
  dispatchedAt?: string | null;
  deliveredAt?: string | null;
}

// -------------------------------------------------------------
// 1. Cancellation Requests
// -------------------------------------------------------------

export async function createCancellationRequest(input: {
  id: string;
  orderId: string;
  customerId?: string | null | undefined;
  reason: string;
}): Promise<StoredCancellationRequest> {
  const res = await query<any>(
    `INSERT INTO cancellation_requests (
      id, order_id, customer_id, reason, status, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, 'PENDING', NOW(), NOW())
    RETURNING *;`,
    [input.id, input.orderId, input.customerId || null, input.reason],
  );
  return mapCancellationRow(res.rows[0]);
}

export async function findCancellationById(id: string): Promise<StoredCancellationRequest | null> {
  const res = await query<any>("SELECT * FROM cancellation_requests WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapCancellationRow(res.rows[0]);
}

export async function findCancellationByOrderId(
  orderId: string,
): Promise<StoredCancellationRequest | null> {
  const res = await query<any>(
    "SELECT * FROM cancellation_requests WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1;",
    [orderId],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapCancellationRow(res.rows[0]);
}

export async function getAllCancellationRequests(
  status?: string,
): Promise<StoredCancellationRequest[]> {
  let sql = "SELECT * FROM cancellation_requests";
  const params: any[] = [];
  if (status && status !== "ALL") {
    sql += " WHERE status = $1";
    params.push(status.toUpperCase());
  }
  sql += " ORDER BY created_at DESC;";
  const res = await query<any>(sql, params);
  return res.rows.map(mapCancellationRow);
}

export async function updateCancellationStatus(
  id: string,
  updates: {
    status: "APPROVED" | "REJECTED";
    adminNotes?: string | null;
    reviewedBy?: string | null | undefined;
    refundId?: string | null;
  },
  externalClient?: PoolClient,
): Promise<StoredCancellationRequest | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    `UPDATE cancellation_requests SET
      status = $1,
      admin_notes = COALESCE($2, admin_notes),
      reviewed_by = $3,
      reviewed_at = NOW(),
      refund_id = COALESCE($4, refund_id),
      updated_at = NOW()
    WHERE id = $5
    RETURNING *;`,
    [
      updates.status,
      updates.adminNotes || null,
      updates.reviewedBy || null,
      updates.refundId || null,
      id,
    ],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapCancellationRow(res.rows[0]);
}

function mapCancellationRow(row: any): StoredCancellationRequest {
  return {
    id: row.id,
    orderId: row.order_id,
    customerId: row.customer_id,
    reason: row.reason,
    status: row.status,
    adminNotes: row.admin_notes,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
    refundId: row.refund_id,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

// -------------------------------------------------------------
// 2. Damage Claims
// -------------------------------------------------------------

export async function createDamageClaim(input: {
  id: string;
  orderId: string;
  orderItemId: string;
  customerId?: string | null | undefined;
  quantity: number;
  description: string;
}): Promise<StoredDamageClaim> {
  const res = await query<any>(
    `INSERT INTO damage_claims (
      id, order_id, order_item_id, customer_id, quantity, description, status, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', NOW(), NOW())
    RETURNING *;`,
    [
      input.id,
      input.orderId,
      input.orderItemId,
      input.customerId || null,
      input.quantity,
      input.description,
    ],
  );
  return mapDamageClaimRow(res.rows[0]);
}

export async function findDamageClaimById(id: string): Promise<StoredDamageClaim | null> {
  const res = await query<any>("SELECT * FROM damage_claims WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  const claim = mapDamageClaimRow(res.rows[0]);
  claim.evidence = await getEvidenceByClaimId(claim.id);
  return claim;
}

export async function findDamageClaimsByOrderId(orderId: string): Promise<StoredDamageClaim[]> {
  const res = await query<any>(
    "SELECT * FROM damage_claims WHERE order_id = $1 ORDER BY created_at DESC;",
    [orderId],
  );
  const claims = res.rows.map(mapDamageClaimRow);
  for (const c of claims) {
    c.evidence = await getEvidenceByClaimId(c.id);
  }
  return claims;
}

export async function getAllDamageClaims(status?: string): Promise<StoredDamageClaim[]> {
  let sql = "SELECT * FROM damage_claims";
  const params: any[] = [];
  if (status && status !== "ALL") {
    sql += " WHERE status = $1";
    params.push(status.toUpperCase());
  }
  sql += " ORDER BY created_at DESC;";
  const res = await query<any>(sql, params);
  const claims = res.rows.map(mapDamageClaimRow);
  for (const c of claims) {
    c.evidence = await getEvidenceByClaimId(c.id);
  }
  return claims;
}

export async function updateDamageClaimStatus(
  id: string,
  updates: {
    status: StoredDamageClaim["status"];
    resolutionType?: StoredDamageClaim["resolutionType"];
    adminNotes?: string | null;
    reviewedBy?: string | null | undefined;
  },
  externalClient?: PoolClient,
): Promise<StoredDamageClaim | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    `UPDATE damage_claims SET
      status = $1,
      resolution_type = COALESCE($2, resolution_type),
      admin_notes = COALESCE($3, admin_notes),
      reviewed_by = $4,
      reviewed_at = NOW(),
      updated_at = NOW()
    WHERE id = $5
    RETURNING *;`,
    [
      updates.status,
      updates.resolutionType || null,
      updates.adminNotes || null,
      updates.reviewedBy || null,
      id,
    ],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapDamageClaimRow(res.rows[0]);
}

function mapDamageClaimRow(row: any): StoredDamageClaim {
  return {
    id: row.id,
    orderId: row.order_id,
    orderItemId: row.order_item_id,
    customerId: row.customer_id,
    quantity: Number(row.quantity),
    description: row.description,
    status: row.status,
    resolutionType: row.resolution_type,
    adminNotes: row.admin_notes,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

// -------------------------------------------------------------
// 3. Claim Evidence (Secure server storage)
// -------------------------------------------------------------

export async function addClaimEvidence(input: {
  id: string;
  claimId: string;
  filePath: string;
  originalName: string;
  mimeType: string;
  fileSizeBytes: number;
}): Promise<StoredClaimEvidence> {
  const res = await query<any>(
    `INSERT INTO claim_evidence (
      id, claim_id, file_path, original_name, mime_type, file_size_bytes, uploaded_at
    ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
    RETURNING *;`,
    [
      input.id,
      input.claimId,
      input.filePath,
      input.originalName,
      input.mimeType,
      input.fileSizeBytes,
    ],
  );
  return mapEvidenceRow(res.rows[0]);
}

export async function getEvidenceByClaimId(claimId: string): Promise<StoredClaimEvidence[]> {
  const res = await query<any>(
    "SELECT * FROM claim_evidence WHERE claim_id = $1 ORDER BY uploaded_at ASC;",
    [claimId],
  );
  return res.rows.map(mapEvidenceRow);
}

export async function findEvidenceById(id: string): Promise<StoredClaimEvidence | null> {
  const res = await query<any>("SELECT * FROM claim_evidence WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapEvidenceRow(res.rows[0]);
}

function mapEvidenceRow(row: any): StoredClaimEvidence {
  return {
    id: row.id,
    claimId: row.claim_id,
    filePath: row.file_path,
    originalName: row.original_name,
    mimeType: row.mime_type,
    fileSizeBytes: Number(row.file_size_bytes),
    uploadedAt: row.uploaded_at
      ? new Date(row.uploaded_at).toISOString()
      : new Date().toISOString(),
  };
}

// -------------------------------------------------------------
// 4. Replacements
// -------------------------------------------------------------

export async function createReplacement(
  input: {
    id: string;
    claimId: string;
    orderId: string;
    orderItemId: string;
    customerId?: string | null | undefined;
    quantity: number;
    adminNotes?: string | null;
  },
  externalClient?: PoolClient,
): Promise<StoredReplacement> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    `INSERT INTO replacements (
      id, claim_id, order_id, order_item_id, customer_id, quantity, status, admin_notes, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, 'PROCESSING', $7, NOW(), NOW())
    RETURNING *;`,
    [
      input.id,
      input.claimId,
      input.orderId,
      input.orderItemId,
      input.customerId || null,
      input.quantity,
      input.adminNotes || null,
    ],
  );
  return mapReplacementRow(res.rows[0]);
}

export async function findReplacementById(id: string): Promise<StoredReplacement | null> {
  const res = await query<any>("SELECT * FROM replacements WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapReplacementRow(res.rows[0]);
}

export async function findReplacementByClaimId(
  claimId: string,
  externalClient?: PoolClient,
): Promise<StoredReplacement | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>("SELECT * FROM replacements WHERE claim_id = $1 LIMIT 1;", [
    claimId,
  ]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapReplacementRow(res.rows[0]);
}

export async function getAllReplacements(status?: string): Promise<StoredReplacement[]> {
  let sql = "SELECT * FROM replacements";
  const params: any[] = [];
  if (status && status !== "ALL") {
    sql += " WHERE status = $1";
    params.push(status.toUpperCase());
  }
  sql += " ORDER BY created_at DESC;";
  const res = await query<any>(sql, params);
  return res.rows.map(mapReplacementRow);
}

export async function updateReplacementStatus(
  id: string,
  updates: {
    status: StoredReplacement["status"];
    carrier?: string | null;
    trackingNumber?: string | null;
    adminNotes?: string | null;
    dispatchedAt?: string | null;
    deliveredAt?: string | null;
  },
  externalClient?: PoolClient,
): Promise<StoredReplacement | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    `UPDATE replacements SET
      status = $1,
      carrier = COALESCE($2, carrier),
      tracking_number = COALESCE($3, tracking_number),
      admin_notes = COALESCE($4, admin_notes),
      dispatched_at = COALESCE($5, dispatched_at),
      delivered_at = COALESCE($6, delivered_at),
      updated_at = NOW()
    WHERE id = $7
    RETURNING *;`,
    [
      updates.status,
      updates.carrier || null,
      updates.trackingNumber || null,
      updates.adminNotes || null,
      updates.dispatchedAt ? new Date(updates.dispatchedAt) : null,
      updates.deliveredAt ? new Date(updates.deliveredAt) : null,
      id,
    ],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapReplacementRow(res.rows[0]);
}

function mapReplacementRow(row: any): StoredReplacement {
  return {
    id: row.id,
    claimId: row.claim_id,
    orderId: row.order_id,
    orderItemId: row.order_item_id,
    customerId: row.customer_id,
    quantity: Number(row.quantity),
    status: row.status,
    carrier: row.carrier,
    trackingNumber: row.tracking_number,
    adminNotes: row.admin_notes,
    dispatchedAt: row.dispatched_at ? new Date(row.dispatched_at).toISOString() : null,
    deliveredAt: row.delivered_at ? new Date(row.delivered_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

// -------------------------------------------------------------
// 5. Enriched Admin Damage Claims & Replacements Queries
// -------------------------------------------------------------

export async function getEvidenceByClaimIds(
  claimIds: string[],
): Promise<Record<string, StoredClaimEvidence[]>> {
  const uniqueIds = Array.from(new Set(claimIds.filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  const res = await query<any>(
    "SELECT * FROM claim_evidence WHERE claim_id = ANY($1::varchar[]) ORDER BY uploaded_at ASC;",
    [uniqueIds],
  );
  const grouped: Record<string, StoredClaimEvidence[]> = {};
  for (const row of res.rows) {
    const mapped = mapEvidenceRow(row);
    if (!grouped[mapped.claimId]) {
      grouped[mapped.claimId] = [];
    }
    grouped[mapped.claimId]!.push(mapped);
  }
  return grouped;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function mapEnrichedClaimRow(row: any, evidenceList: StoredClaimEvidence[]): EnrichedDamageClaim {
  const base = mapDamageClaimRow(row);
  const deliveryIso = row.order_delivered_at
    ? new Date(row.order_delivered_at).toISOString()
    : null;
  const orderCreatedIso = row.order_created_at
    ? new Date(row.order_created_at).toISOString()
    : null;

  let isWithinWindow = false;
  if (deliveryIso) {
    const delivMs = new Date(deliveryIso).getTime();
    const claimMs = new Date(base.createdAt).getTime();
    if (Number.isFinite(delivMs) && Number.isFinite(claimMs)) {
      isWithinWindow = claimMs >= delivMs && claimMs - delivMs <= SEVEN_DAYS_MS;
    }
  }

  const customerName = String(
    row.customer_name ||
      row.user_full_name ||
      row.customer_email ||
      row.user_email ||
      "Verified Customer",
  );
  const customerEmail = String(row.customer_email || row.user_email || "");
  const customerPhone = row.customer_phone || row.user_phone || null;
  const companyName = row.order_company || row.user_company_name || null;

  return {
    ...base,
    claimId: base.id,
    orderNumber: String(row.order_number || base.orderId),
    orderStatus: row.order_status || null,
    deliveryDate: deliveryIso,
    orderCreatedAt: orderCreatedIso,
    isWithinWindow,
    customerName,
    customerEmail,
    customerPhone,
    companyName,
    customer: {
      fullName: customerName,
      email: customerEmail,
      phone: customerPhone,
      companyName,
    },
    productId: row.item_product_id || null,
    productName: String(row.item_product_name || "Ordered Component"),
    variantName: row.item_variant_name || null,
    sku: row.item_sku || null,
    packSize: row.item_pack_size || null,
    orderedQuantity:
      row.item_quantity !== undefined && row.item_quantity !== null
        ? Number(row.item_quantity)
        : null,
    reason: base.description,
    evidence: evidenceList,
    replacementId: row.replacement_id || null,
    replacementStatus: row.replacement_status || null,
    carrier: row.replacement_carrier || null,
    trackingNumber: row.replacement_tracking_number || null,
    replacementAdminNotes: row.replacement_admin_notes || null,
    dispatchedAt: row.replacement_dispatched_at
      ? new Date(row.replacement_dispatched_at).toISOString()
      : null,
    deliveredAt: row.replacement_delivered_at
      ? new Date(row.replacement_delivered_at).toISOString()
      : null,
  };
}

const ENRICHED_CLAIM_SELECT = `
  SELECT
    dc.*,
    o.order_number,
    o.order_status,
    o.delivered_at AS order_delivered_at,
    o.created_at AS order_created_at,
    o.customer_name,
    o.customer_email,
    o.customer_phone,
    o.company AS order_company,
    u.full_name AS user_full_name,
    u.email AS user_email,
    u.phone AS user_phone,
    u.company_name AS user_company_name,
    oi.product_id AS item_product_id,
    oi.product_name AS item_product_name,
    oi.variant_name AS item_variant_name,
    oi.sku AS item_sku,
    oi.pack_size AS item_pack_size,
    oi.quantity AS item_quantity,
    r.id AS replacement_id,
    r.status AS replacement_status,
    r.carrier AS replacement_carrier,
    r.tracking_number AS replacement_tracking_number,
    r.admin_notes AS replacement_admin_notes,
    r.dispatched_at AS replacement_dispatched_at,
    r.delivered_at AS replacement_delivered_at
  FROM damage_claims dc
  LEFT JOIN orders o ON o.id = dc.order_id
  LEFT JOIN order_items oi ON oi.id = dc.order_item_id
  LEFT JOIN users u ON u.id = dc.customer_id
  LEFT JOIN replacements r ON r.claim_id = dc.id
`;

export async function listEnrichedDamageClaims(
  options: {
    search?: string | undefined;
    status?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{
  claims: EnrichedDamageClaim[];
  total: number;
  counts: Record<string, number>;
}> {
  const conditions: string[] = [];
  const params: any[] = [];

  const cleanStatus = options.status ? String(options.status).trim().toUpperCase() : "";
  if (cleanStatus && cleanStatus !== "ALL") {
    if (isValidDamageClaimStatus(cleanStatus)) {
      params.push(cleanStatus);
      conditions.push(`dc.status = $${params.length}`);
    } else if (isValidReplacementStatus(cleanStatus)) {
      params.push(cleanStatus);
      conditions.push(`r.status = $${params.length}`);
    }
  }

  const cleanSearch = options.search ? String(options.search).trim() : "";
  if (cleanSearch) {
    params.push(`%${cleanSearch}%`);
    const p = `$${params.length}`;
    conditions.push(
      `(dc.id ILIKE ${p} OR COALESCE(o.order_number, '') ILIKE ${p} OR COALESCE(o.customer_name, '') ILIKE ${p} OR COALESCE(o.customer_email, '') ILIKE ${p} OR COALESCE(u.full_name, '') ILIKE ${p} OR COALESCE(u.email, '') ILIKE ${p} OR COALESCE(oi.product_name, '') ILIKE ${p} OR COALESCE(oi.sku, '') ILIKE ${p} OR dc.description ILIKE ${p} OR COALESCE(r.tracking_number, '') ILIKE ${p})`,
    );
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const page = options.page && options.page >= 1 ? Math.floor(options.page) : 1;
  const limit = options.limit && options.limit >= 1 ? Math.min(200, Math.floor(options.limit)) : 50;
  const offset = (page - 1) * limit;

  const countSql = `
    SELECT COUNT(*)::int AS total
    FROM damage_claims dc
    LEFT JOIN orders o ON o.id = dc.order_id
    LEFT JOIN order_items oi ON oi.id = dc.order_item_id
    LEFT JOIN users u ON u.id = dc.customer_id
    LEFT JOIN replacements r ON r.claim_id = dc.id
    ${whereClause};
  `;
  const countRes = await query<any>(countSql, params);
  const total = Number(countRes.rows[0]?.total ?? 0);

  const summaryRes = await query<any>(
    `SELECT dc.status, COUNT(*)::int AS cnt FROM damage_claims dc GROUP BY dc.status;`,
  );
  const counts: Record<string, number> = {
    all: 0,
    PENDING: 0,
    APPROVED: 0,
    REJECTED: 0,
    REPLACED: 0,
    REFUNDED: 0,
  };
  for (const row of summaryRes.rows) {
    const key = String(row.status || "").toUpperCase();
    const cnt = Number(row.cnt ?? 0);
    counts[key] = cnt;
    counts["all"] = (counts["all"] || 0) + cnt;
  }

  const dataParams = [...params, limit, offset];
  const dataSql = `
    ${ENRICHED_CLAIM_SELECT}
    ${whereClause}
    ORDER BY dc.created_at DESC
    LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length};
  `;
  const dataRes = await query<any>(dataSql, dataParams);

  const claimIds = dataRes.rows.map((r: any) => String(r.id)).filter(Boolean);
  const evidenceByClaim = claimIds.length > 0 ? await getEvidenceByClaimIds(claimIds) : {};

  const claims = dataRes.rows.map((row: any) =>
    mapEnrichedClaimRow(row, evidenceByClaim[String(row.id)] || []),
  );

  return { claims, total, counts };
}

export async function findEnrichedDamageClaimById(id: string): Promise<EnrichedDamageClaim | null> {
  const res = await query<any>(`${ENRICHED_CLAIM_SELECT} WHERE dc.id = $1 LIMIT 1;`, [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  const claimId = String(res.rows[0].id);
  const evidence = await getEvidenceByClaimId(claimId);
  return mapEnrichedClaimRow(res.rows[0], evidence);
}
