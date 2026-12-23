import type { PoolClient } from "pg";
import { query, withTransaction } from "../index";

export type RefundStatus = "REQUESTED" | "PENDING" | "SUCCESS" | "FAILED" | "CANCELLED";

const ALLOWED_REFUND_TRANSITIONS: Record<RefundStatus, readonly RefundStatus[]> = {
  REQUESTED: ["REQUESTED", "PENDING", "SUCCESS", "FAILED", "CANCELLED"],
  PENDING: ["PENDING", "SUCCESS", "FAILED", "CANCELLED"],
  SUCCESS: ["SUCCESS"],
  FAILED: ["FAILED"],
  CANCELLED: ["CANCELLED"],
};

/**
 * Validates monotonic refund state transitions so stale or out-of-order statuses
 * (e.g. PENDING arriving after SUCCESS/FAILED/CANCELLED) are rejected cleanly.
 */
export function isRefundTransitionAllowed(currentStatus: string, nextStatus: string): boolean {
  const from = String(currentStatus || "")
    .trim()
    .toUpperCase() as RefundStatus;
  const to = String(nextStatus || "")
    .trim()
    .toUpperCase() as RefundStatus;
  const allowed = ALLOWED_REFUND_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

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
export async function createRefundRecord(
  input: CreateRefundInput,
  externalClient?: PoolClient,
): Promise<StoredRefundRecord> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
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
export async function findRefundById(
  id: string,
  externalClient?: PoolClient,
): Promise<StoredRefundRecord | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>("SELECT * FROM refunds WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapRefundRow(res.rows[0]);
}

/**
 * Finds a refund by Cashfree refund ID.
 */
export async function findRefundByCfRefundId(
  cfRefundId: string,
  externalClient?: PoolClient,
): Promise<StoredRefundRecord | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>("SELECT * FROM refunds WHERE cf_refund_id = $1 LIMIT 1;", [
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
  externalClient?: PoolClient,
): Promise<StoredRefundRecord | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    "SELECT * FROM refunds WHERE gateway_response->>'idempotencyKey' = $1 LIMIT 1;",
    [idempotencyKey],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapRefundRow(res.rows[0]);
}

/**
 * Returns all refunds for a given order.
 */
export async function findRefundsByOrderId(
  orderId: string,
  externalClient?: PoolClient,
): Promise<StoredRefundRecord[]> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    "SELECT * FROM refunds WHERE order_id = $1 ORDER BY created_at DESC;",
    [orderId],
  );
  return res.rows.map(mapRefundRow);
}

export interface RefundTransitionResult {
  updated: boolean;
  ignored: boolean;
  previousStatus: RefundStatus | null;
  refund: StoredRefundRecord | null;
}

/**
 * Atomically locks the refund row (`FOR UPDATE`) and enforces monotonic status transitions.
 */
export async function transitionRefundStatusWithLock(
  id: string,
  updates: {
    status?: StoredRefundRecord["status"];
    cfRefundId?: string | null;
    gatewayReference?: string | null;
    gatewayResponse?: Record<string, any> | null;
    failureReason?: string | null;
  },
  externalClient?: PoolClient,
): Promise<RefundTransitionResult> {
  const execute = async (client: PoolClient): Promise<RefundTransitionResult> => {
    const lockedRes = await client.query<any>(
      "SELECT * FROM refunds WHERE id = $1 LIMIT 1 FOR UPDATE;",
      [id],
    );
    if (!lockedRes.rowCount || lockedRes.rowCount === 0 || !lockedRes.rows[0]) {
      return { updated: false, ignored: false, previousStatus: null, refund: null };
    }
    const existing = lockedRes.rows[0];
    const currentStatus = String(existing.status || "REQUESTED").toUpperCase() as RefundStatus;

    if (updates.status && !isRefundTransitionAllowed(currentStatus, updates.status)) {
      return {
        updated: false,
        ignored: true,
        previousStatus: currentStatus,
        refund: mapRefundRow(existing),
      };
    }

    const res = await client.query<any>(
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

    return {
      updated: Boolean(res.rowCount && res.rowCount > 0),
      ignored: false,
      previousStatus: currentStatus,
      refund: res.rows[0] ? mapRefundRow(res.rows[0]) : null,
    };
  };

  if (externalClient) {
    return execute(externalClient);
  }
  return withTransaction(execute);
}

/**
 * Updates status and gateway tracking info on a refund, enforcing monotonic state transitions.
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
  externalClient?: PoolClient,
): Promise<StoredRefundRecord | null> {
  const result = await transitionRefundStatusWithLock(id, updates, externalClient);
  return result.refund;
}

/**
 * Returns the total amount refunded (SUCCESS or PENDING) to prevent duplicate or excess refunds.
 */
export async function getTotalRefundedAmountForOrder(
  orderId: string,
  externalClient?: PoolClient,
): Promise<number> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    `SELECT COALESCE(SUM(amount), 0) AS total_refunded 
     FROM refunds 
     WHERE order_id = $1 AND status IN ('SUCCESS', 'PENDING', 'REQUESTED');`,
    [orderId],
  );
  return Number(res.rows[0]?.total_refunded || 0);
}
