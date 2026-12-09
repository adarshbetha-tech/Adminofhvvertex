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
): Promise<StoredCancellationRequest | null> {
  const res = await query<any>(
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
): Promise<StoredDamageClaim | null> {
  const res = await query<any>(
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

export async function createReplacement(input: {
  id: string;
  claimId: string;
  orderId: string;
  orderItemId: string;
  customerId?: string | null | undefined;
  quantity: number;
  adminNotes?: string | null;
}): Promise<StoredReplacement> {
  const res = await query<any>(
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

export async function findReplacementByClaimId(claimId: string): Promise<StoredReplacement | null> {
  const res = await query<any>("SELECT * FROM replacements WHERE claim_id = $1 LIMIT 1;", [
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
): Promise<StoredReplacement | null> {
  const res = await query<any>(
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
