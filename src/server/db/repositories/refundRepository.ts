import { query } from "../index";

export interface StoredRefundRecord {
  id: string;
  orderId: string;
  paymentId?: string | null;
  cfRefundId?: string | null;
  amount: number;
  currency: string;
  reason: string;
  status: "REQUESTED" | "PENDING" | "SUCCESS" | "FAILED" | "CANCELLED";
  gatewayReference?: string | null;
  gatewayResponse?: Record<string, any> | null;
  initiatedBy: string;
  initiatedByRole: string;
  failureReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRefundInput {
  id: string;
  orderId: string;
  paymentId?: string | null;
  cfRefundId?: string | null;
  amount: number;
  currency?: string;
  reason: string;
  status?: StoredRefundRecord["status"];
  gatewayReference?: string | null;
  gatewayResponse?: Record<string, any> | null;
  initiatedBy?: string | null | undefined;
  initiatedByRole?: string;
}

function mapRefundRow(row: any): StoredRefundRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    paymentId: row.payment_id,
    cfRefundId: row.cf_refund_id,
    amount: Number(row.amount),
    currency: row.currency || "INR",
    reason: row.reason,
    status: row.status,
    gatewayReference: row.gateway_reference,
    gatewayResponse: row.gateway_response,
    initiatedBy: row.initiated_by,
    initiatedByRole: row.initiated_by_role || "ADMIN",
    failureReason: row.failure_reason,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

/**
 * Creates a new refund record in PostgreSQL.
 */
export async function createRefundRecord(input: CreateRefundInput): Promise<StoredRefundRecord> {
  const res = await query<any>(
    `INSERT INTO refunds (
      id, order_id, payment_id, cf_refund_id, amount, currency,
      reason, status, gateway_reference, gateway_response,
      initiated_by, initiated_by_role, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
    RETURNING *;`,
    [
      input.id,
      input.orderId,
      input.paymentId || null,
      input.cfRefundId || null,
      input.amount,
      input.currency || "INR",
      input.reason,
      input.status || "REQUESTED",
      input.gatewayReference || null,
      input.gatewayResponse ? JSON.stringify(input.gatewayResponse) : null,
      input.initiatedBy || null,
      input.initiatedByRole || "ADMIN",
    ],
  );

  return mapRefundRow(res.rows[0]);
}

/**
 * Finds a refund by its ID.
 */
export async function findRefundById(id: string): Promise<StoredRefundRecord | null> {
  const res = await query<any>("SELECT * FROM refunds WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapRefundRow(res.rows[0]);
}

/**
 * Finds a refund by Cashfree refund ID.
 */
export async function findRefundByCfRefundId(
  cfRefundId: string,
): Promise<StoredRefundRecord | null> {
  const res = await query<any>("SELECT * FROM refunds WHERE cf_refund_id = $1 LIMIT 1;", [
    cfRefundId,
  ]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapRefundRow(res.rows[0]);
}

/**
 * Finds a refund by internal idempotency key stored in gateway_response.idempotencyKey.
 */
export async function findRefundByIdempotencyKey(
  idempotencyKey: string,
): Promise<StoredRefundRecord | null> {
  const res = await query<any>(
    "SELECT * FROM refunds WHERE gateway_response->>'idempotencyKey' = $1 LIMIT 1;",
    [idempotencyKey],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapRefundRow(res.rows[0]);
}

/**
 * Returns all refunds for a given order.
 */
export async function findRefundsByOrderId(orderId: string): Promise<StoredRefundRecord[]> {
  const res = await query<any>(
    "SELECT * FROM refunds WHERE order_id = $1 ORDER BY created_at DESC;",
    [orderId],
  );
  return res.rows.map(mapRefundRow);
}

/**
 * Updates status and gateway tracking info on a refund.
 */
export async function updateRefundStatus(
  id: string,
  updates: {
    status?: StoredRefundRecord["status"];
    cfRefundId?: string | null;
    gatewayReference?: string | null;
    gatewayResponse?: Record<string, any> | null;
    failureReason?: string | null;
  },
): Promise<StoredRefundRecord | null> {
  const res = await query<any>(
    `UPDATE refunds SET
      status = COALESCE($1, status),
      cf_refund_id = COALESCE($2, cf_refund_id),
      gateway_reference = COALESCE($3, gateway_reference),
      gateway_response = COALESCE($4, gateway_response),
      failure_reason = COALESCE($5, failure_reason),
      updated_at = NOW()
    WHERE id = $6
    RETURNING *;`,
    [
      updates.status || null,
      updates.cfRefundId || null,
      updates.gatewayReference || null,
      updates.gatewayResponse ? JSON.stringify(updates.gatewayResponse) : null,
      updates.failureReason || null,
      id,
    ],
  );

  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapRefundRow(res.rows[0]);
}

/**
 * Returns the total amount refunded (SUCCESS or PENDING) to prevent duplicate or excess refunds.
 */
export async function getTotalRefundedAmountForOrder(orderId: string): Promise<number> {
  const res = await query<any>(
    `SELECT COALESCE(SUM(amount), 0) AS total_refunded 
     FROM refunds 
     WHERE order_id = $1 AND status IN ('SUCCESS', 'PENDING', 'REQUESTED');`,
    [orderId],
  );
  return Number(res.rows[0]?.total_refunded || 0);
}
