import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { adminQuery, normalizeAdminPagination, query, withTransaction } from "../index";

export interface StoredPaymentRecord {
  id: string;
  orderId: string;
  customerId?: string | null;
  method: string;
  amount: number;
  status: "PENDING" | "PAID" | "FAILED" | "EXPIRED" | "USER_DROPPED" | "CANCELLED" | "REFUNDED";
  transactionRef?: string | null;
  cfOrderId?: string | null;
  paymentSessionId?: string | null;
  cfPaymentId?: string | null;
  currency: string;
  gatewayName: string;
  environment: "sandbox" | "production";
  paymentMethodType?: string | null;
  bankReference?: string | null;
  paymentCompletionTime?: string | null;
  maskedPaymentDetail?: string | null;
  gatewayResponse?: Record<string, any> | null;
  errorDetails?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePaymentInput {
  id: string;
  orderId: string;
  customerId?: string | null | undefined;
  method: string;
  amount: number;
  status?: StoredPaymentRecord["status"] | undefined;
  transactionRef?: string | null | undefined;
  cfOrderId?: string | null | undefined;
  paymentSessionId?: string | null | undefined;
  cfPaymentId?: string | null | undefined;
  currency?: string | undefined;
  gatewayName?: string | undefined;
  environment?: "sandbox" | "production" | undefined;
  paymentMethodType?: string | null | undefined;
  bankReference?: string | null | undefined;
  paymentCompletionTime?: string | null | undefined;
  maskedPaymentDetail?: string | null | undefined;
  gatewayResponse?: Record<string, any> | null | undefined;
}

function mapPaymentRow(row: any): StoredPaymentRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    customerId: row.customer_id || null,
    method: row.method,
    amount: Number(row.amount),
    status: row.status,
    transactionRef: row.transaction_ref,
    cfOrderId: row.cf_order_id,
    paymentSessionId: row.payment_session_id,
    cfPaymentId: row.cf_payment_id,
    currency: row.currency || "INR",
    gatewayName: row.gateway_name || "CASHFREE",
    environment:
      (row.environment || "sandbox").toLowerCase() === "production" ? "production" : "sandbox",
    paymentMethodType: row.payment_method_type || null,
    bankReference: row.bank_reference || null,
    paymentCompletionTime: row.payment_completion_time
      ? new Date(row.payment_completion_time).toISOString()
      : null,
    maskedPaymentDetail: row.masked_payment_detail || null,
    gatewayResponse: row.gateway_response,
    errorDetails: row.error_details,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

/**
 * Creates a new payment attempt record in PostgreSQL.
 */
export async function createPaymentAttempt(
  input: CreatePaymentInput,
): Promise<StoredPaymentRecord> {
  const env = input.environment || "sandbox";
  const res = await query<any>(
    `INSERT INTO payments (
      id, order_id, customer_id, method, amount, status, transaction_ref,
      cf_order_id, payment_session_id, cf_payment_id, currency,
      gateway_name, environment, payment_method_type, bank_reference,
      payment_completion_time, masked_payment_detail, gateway_response, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW(), NOW())
    RETURNING *;`,
    [
      input.id,
      input.orderId,
      input.customerId || null,
      input.method,
      input.amount,
      input.status || "PENDING",
      input.transactionRef || null,
      input.cfOrderId || null,
      input.paymentSessionId || null,
      input.cfPaymentId || null,
      input.currency || "INR",
      input.gatewayName || "CASHFREE",
      env,
      input.paymentMethodType || null,
      input.bankReference || null,
      input.paymentCompletionTime ? new Date(input.paymentCompletionTime) : null,
      input.maskedPaymentDetail || null,
      input.gatewayResponse ? JSON.stringify(input.gatewayResponse) : null,
    ],
  );

  return mapPaymentRow(res.rows[0]);
}

/**
 * Finds a payment record by its primary key ID.
 */
export async function findPaymentById(id: string): Promise<StoredPaymentRecord | null> {
  const res = await query<any>("SELECT * FROM payments WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapPaymentRow(res.rows[0]);
}

/**
 * Finds a payment by Cashfree order ID.
 */
export async function findPaymentByCfOrderId(
  cfOrderId: string,
): Promise<StoredPaymentRecord | null> {
  const res = await query<any>(
    "SELECT * FROM payments WHERE cf_order_id = $1 ORDER BY created_at DESC LIMIT 1;",
    [cfOrderId],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapPaymentRow(res.rows[0]);
}

/**
 * Finds a payment by unique Cashfree payment ID.
 */
export async function findPaymentByCfPaymentId(
  cfPaymentId: string,
): Promise<StoredPaymentRecord | null> {
  const res = await query<any>("SELECT * FROM payments WHERE cf_payment_id = $1 LIMIT 1;", [
    cfPaymentId,
  ]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapPaymentRow(res.rows[0]);
}

/**
 * Returns all payment records associated with a specific order.
 */
export async function findPaymentsByOrderId(orderId: string): Promise<StoredPaymentRecord[]> {
  const res = await query<any>(
    "SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at ASC;",
    [orderId],
  );
  return res.rows.map(mapPaymentRow);
}

/**
 * Updates status and metadata on an existing payment.
 */
export async function updatePaymentStatus(
  id: string,
  updates: {
    status?: StoredPaymentRecord["status"];
    transactionRef?: string | null;
    cfPaymentId?: string | null;
    gatewayResponse?: Record<string, any> | null;
    errorDetails?: string | null;
  },
  externalClient?: PoolClient,
): Promise<StoredPaymentRecord | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    `UPDATE payments SET
      status = COALESCE($1, status),
      transaction_ref = COALESCE($2, transaction_ref),
      cf_payment_id = COALESCE($3, cf_payment_id),
      gateway_response = COALESCE($4, gateway_response),
      error_details = COALESCE($5, error_details),
      updated_at = NOW()
    WHERE id = $6
    RETURNING *;`,
    [
      updates.status || null,
      updates.transactionRef || null,
      updates.cfPaymentId || null,
      updates.gatewayResponse ? JSON.stringify(updates.gatewayResponse) : null,
      updates.errorDetails || null,
      id,
    ],
  );

  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapPaymentRow(res.rows[0]);
}

/**
 * Upserts a payments row when reconciling a synthetic `pay-*` order record that has no payments row yet.
 */
export async function upsertPaymentForReconcile(
  input: {
    id: string;
    orderId: string;
    customerId?: string | null;
    method: string;
    amount: number;
    status: StoredPaymentRecord["status"];
    transactionRef?: string | null;
    cfPaymentId?: string | null;
    gatewayResponse?: Record<string, any> | null;
    currency?: string;
    gatewayName?: string;
    environment?: string;
    errorDetails?: string | null;
  },
  externalClient?: PoolClient,
): Promise<StoredPaymentRecord> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    `INSERT INTO payments (
      id, order_id, customer_id, method, amount, status, transaction_ref, cf_payment_id, gateway_response,
      currency, gateway_name, environment, error_details, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), NOW())
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      transaction_ref = COALESCE(EXCLUDED.transaction_ref, payments.transaction_ref),
      cf_payment_id = COALESCE(EXCLUDED.cf_payment_id, payments.cf_payment_id),
      gateway_response = COALESCE(EXCLUDED.gateway_response, payments.gateway_response),
      error_details = COALESCE(EXCLUDED.error_details, payments.error_details),
      updated_at = NOW()
    RETURNING *;`,
    [
      input.id,
      input.orderId,
      input.customerId || null,
      input.method,
      input.amount,
      input.status,
      input.transactionRef || null,
      input.cfPaymentId || null,
      input.gatewayResponse ? JSON.stringify(input.gatewayResponse) : null,
      input.currency || "INR",
      input.gatewayName || "OFFLINE_COD",
      input.environment || "sandbox",
      input.errorDetails || null,
    ],
  );
  return mapPaymentRow(res.rows[0]);
}

/**
 * Retrieves the successfully captured payment for an order if one exists.
 */
export async function getSuccessfulPaymentForOrder(
  orderId: string,
  externalClient?: PoolClient,
): Promise<StoredPaymentRecord | null> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    "SELECT * FROM payments WHERE order_id = $1 AND status = 'PAID' ORDER BY created_at DESC LIMIT 1;",
    [orderId],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapPaymentRow(res.rows[0]);
}

/**
 * Calculates the total successfully paid amount for an order.
 */
export async function getTotalPaidAmountForOrder(
  orderId: string,
  externalClient?: PoolClient,
): Promise<number> {
  const runner = externalClient ? externalClient.query.bind(externalClient) : query;
  const res = await runner<any>(
    "SELECT COALESCE(SUM(amount), 0) AS total_paid FROM payments WHERE order_id = $1 AND status = 'PAID';",
    [orderId],
  );
  return Number(res.rows[0]?.total_paid || 0);
}

/**
 * Classifies whether a payment method/gateway is an online Cashfree flow.
 */
export function isOnlineCashfreeMethod(
  method?: string | null,
  gatewayName?: string | null,
): boolean {
  const m = String(method || "")
    .trim()
    .toUpperCase();
  const g = String(gatewayName || "")
    .trim()
    .toUpperCase();
  if (
    g === "OFFLINE_COD" ||
    m === "COD" ||
    m === "CASH ON DELIVERY" ||
    m === "CASH_ON_DELIVERY" ||
    m === "OFFLINE"
  ) {
    return false;
  }
  return (
    m === "CASHFREE" ||
    m === "UPI_QR" ||
    m === "UPI" ||
    m === "CARD" ||
    m === "ONLINE" ||
    m === "NETBANKING" ||
    g === "CASHFREE"
  );
}

/**
 * Classifies whether a payment method/gateway is an eligible offline settlement method.
 */
export function isOfflineSettlementMethod(
  method?: string | null,
  gatewayName?: string | null,
): boolean {
  const m = String(method || "")
    .trim()
    .toUpperCase();
  const g = String(gatewayName || "")
    .trim()
    .toUpperCase();
  return (
    m === "COD" ||
    m === "CASH ON DELIVERY" ||
    m === "CASH_ON_DELIVERY" ||
    m === "OFFLINE" ||
    g === "OFFLINE_COD"
  );
}

function appendOrderAdminNote(
  client: PoolClient,
  orderId: string,
  note: string,
  nextPaymentStatus?: string | null,
) {
  if (nextPaymentStatus) {
    return client.query(
      `UPDATE orders SET
        payment_status = CASE WHEN payment_status IN ('PAID', 'REFUNDED') THEN payment_status ELSE $1 END,
        admin_notes = COALESCE(admin_notes, '') || $2,
        updated_at = NOW()
       WHERE id = $3;`,
      [nextPaymentStatus, note, orderId],
    );
  }
  return client.query(
    `UPDATE orders SET
      admin_notes = COALESCE(admin_notes, '') || $1,
      updated_at = NOW()
     WHERE id = $2;`,
    [note, orderId],
  );
}

/**
 * Records a completed coupon redemption atomically within the caller's locked transaction.
 * Acquires Level 3 lock on coupons (after orders -> payments) and ensures at-most-once counting.
 */
async function recordCouponRedemptionTx(
  client: PoolClient,
  params: {
    orderRow: any;
    orderId: string;
    customerId?: string | null | undefined;
  },
): Promise<void> {
  if (!params.orderRow?.coupon_code) return;
  const cleanCouponCode = String(params.orderRow.coupon_code).trim().toUpperCase();
  if (!cleanCouponCode) return;

  const coupRow = await client.query<any>(
    "SELECT id, code, times_used, total_uses_limit FROM coupons WHERE UPPER(code) = $1 LIMIT 1 FOR UPDATE;",
    [cleanCouponCode],
  );
  if (!coupRow.rowCount || coupRow.rowCount === 0 || !coupRow.rows[0]) {
    return;
  }

  const coupon = coupRow.rows[0];
  const redId = `red_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const discountAmt = Number(params.orderRow.discount_amount || 0);
  const custEmail = params.orderRow.customer_email || "customer@vertex.in";
  const custId = params.customerId || null;

  const insertRes = await client.query<any>(
    `INSERT INTO coupon_redemptions (
      id, coupon_id, coupon_code, customer_id, customer_email, order_id,
      discount_amount, redemption_date, redemption_status, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), 'COMPLETED', NOW())
    ON CONFLICT (coupon_id, order_id) DO NOTHING
    RETURNING id;`,
    [redId, coupon.id, coupon.code, custId, custEmail, params.orderId, discountAmt],
  );

  if (insertRes.rowCount && insertRes.rowCount > 0) {
    await client.query(
      "UPDATE coupons SET times_used = times_used + 1, updated_at = NOW() WHERE id = $1;",
      [coupon.id],
    );

    await client
      .query(
        `INSERT INTO coupon_usages (id, coupon_id, order_id, customer_id, customer_email, discount_applied, used_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         ON CONFLICT (id) DO NOTHING;`,
        [redId, coupon.id, params.orderId, custId, custEmail, discountAmt],
      )
      .catch(() => {});
  }
}

async function persistAttemptFailureTx(
  client: PoolClient,
  params: {
    targetRow: any | null;
    paymentId: string;
    orderId: string;
    orderRow: any;
    isSynthetic?: boolean | undefined;
    status?: StoredPaymentRecord["status"] | undefined;
    errorDetails: string;
    gatewayResponse?: any;
    environment?: "sandbox" | "production" | undefined;
  },
): Promise<StoredPaymentRecord | undefined> {
  const failureStatus = params.status || "FAILED";
  const rawGatewayJson = params.gatewayResponse ? JSON.stringify(params.gatewayResponse) : null;

  if (params.targetRow) {
    if (params.targetRow.status === "PAID") {
      return mapPaymentRow(params.targetRow);
    }
    const res = await client.query<any>(
      `UPDATE payments SET
        status = $1,
        error_details = $2,
        gateway_response = COALESCE($3, gateway_response),
        updated_at = NOW()
       WHERE id = $4 AND status <> 'PAID'
       RETURNING *;`,
      [failureStatus, params.errorDetails, rawGatewayJson, params.targetRow.id],
    );
    return res.rows[0] ? mapPaymentRow(res.rows[0]) : mapPaymentRow(params.targetRow);
  }

  if (params.isSynthetic) {
    const method = String(params.orderRow?.payment_method || "CASHFREE");
    const gatewayName = isOfflineSettlementMethod(method, null) ? "OFFLINE_COD" : "CASHFREE";
    const res = await client.query<any>(
      `INSERT INTO payments (
        id, order_id, customer_id, method, amount, status, transaction_ref, cf_payment_id, gateway_response,
        currency, gateway_name, environment, error_details, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, 'INR', $9, $10, $11, NOW(), NOW())
      ON CONFLICT (id) DO UPDATE SET
        status = CASE WHEN payments.status = 'PAID' THEN payments.status ELSE EXCLUDED.status END,
        error_details = CASE WHEN payments.status = 'PAID' THEN payments.error_details ELSE EXCLUDED.error_details END,
        gateway_response = COALESCE(EXCLUDED.gateway_response, payments.gateway_response),
        updated_at = NOW()
      RETURNING *;`,
      [
        params.paymentId,
        params.orderId,
        params.orderRow?.customer_id || null,
        method,
        Number(params.orderRow?.total_amount || 0),
        failureStatus,
        params.orderRow?.transaction_reference || params.paymentId,
        rawGatewayJson,
        gatewayName,
        params.environment || "sandbox",
        params.errorDetails,
      ],
    );
    return res.rows[0] ? mapPaymentRow(res.rows[0]) : undefined;
  }

  return undefined;
}

export interface CapturePaymentResult {
  success: boolean;
  alreadyPaid: boolean;
  amountMismatch: boolean;
  orderCancelled?: boolean;
  orderRefunded?: boolean;
  currencyMismatch?: boolean;
  gatewayIdMismatch?: boolean;
  duplicateConflict?: boolean;
  previousStatus?: string;
  newStatus?: string;
  paymentId?: string;
  error?: string;
  paymentRecord?: StoredPaymentRecord | undefined;
}

/**
 * Captures payment atomically using PostgreSQL row-level locks in canonical order:
 * Level 1: orders (FOR UPDATE) -> Level 2: payments (ORDER BY id ASC FOR UPDATE) -> Level 3: coupons (FOR UPDATE).
 * Prevents concurrent race conditions, cancelled/refunded order captures, currency/gateway mismatches,
 * duplicate cf_payment_id conflicts, and sibling PENDING order status downgrades.
 */
export async function capturePaymentWithRowLock(params: {
  paymentId: string;
  orderId: string;
  cfPaymentId: string;
  transactionRef?: string | null | undefined;
  gatewayResponse?: any;
  gatewayAmount?: number | undefined;
  gatewayCurrency?: string | null | undefined;
  gatewayOrderId?: string | null | undefined;
  expectedGatewayOrderId?: string | null | undefined;
  requireStrictGatewayFields?: boolean | undefined;
  isSynthetic?: boolean | undefined;
  adminNotesNote?: string | null | undefined;
  amount?: number | undefined;
  environment?: "sandbox" | "production" | undefined;
  paymentMethodType?: string | null | undefined;
  bankReference?: string | null | undefined;
  paymentCompletionTime?: string | null | undefined;
  maskedPaymentDetail?: string | null | undefined;
  customerId?: string | null | undefined;
}): Promise<CapturePaymentResult> {
  return withTransaction(async (client) => {
    // 1. Level 1 Lock: orders FOR UPDATE
    const orderRes = await client.query<any>(
      "SELECT id, order_status, payment_status, total_amount, order_number, customer_id, customer_email, coupon_code, discount_amount, payment_method, cf_order_id, transaction_reference FROM orders WHERE id = $1 FOR UPDATE;",
      [params.orderId],
    );

    if (orderRes.rowCount === 0 || !orderRes.rows[0]) {
      return {
        success: false,
        alreadyPaid: false,
        amountMismatch: false,
        error: "Order not found",
      };
    }

    const orderRow = orderRes.rows[0];

    // 2. Level 2 Lock: all payments for this order in deterministic order
    const payRes = await client.query<any>(
      "SELECT * FROM payments WHERE order_id = $1 ORDER BY id ASC FOR UPDATE;",
      [params.orderId],
    );

    const orderPayments: any[] = payRes.rows || [];
    let paymentRow = orderPayments.find((p) => p.id === params.paymentId) || null;
    if (!paymentRow && params.isSynthetic && orderPayments.length > 0) {
      paymentRow =
        orderPayments.find((p) => p.status === "PAID") ||
        (params.expectedGatewayOrderId
          ? orderPayments.find((p) => p.cf_order_id === params.expectedGatewayOrderId)
          : undefined) ||
        orderPayments[0] ||
        null;
    }

    if (!paymentRow && !params.isSynthetic) {
      return {
        success: false,
        alreadyPaid: false,
        amountMismatch: false,
        error: "Payment not found",
      };
    }

    const targetPaymentId = paymentRow?.id || params.paymentId;
    const prevStatus = String(paymentRow?.status || orderRow.payment_status || "PENDING");
    const orderStatus = String(orderRow.order_status || "").toUpperCase();
    const orderPayStatus = String(orderRow.payment_status || "").toUpperCase();
    const cleanCfPaymentId = String(params.cfPaymentId || "").trim();

    // 3. DEF-02 Guard: Late payment capture on a CANCELLED order must be rejected and flagged
    if (orderStatus === "CANCELLED") {
      const cancelMsg = `Late payment capture rejected for CANCELLED order ${orderRow.order_number || params.orderId} (Gateway Payment ID: ${cleanCfPaymentId || "UNKNOWN"}).`;
      const savedFailure = await persistAttemptFailureTx(client, {
        targetRow: paymentRow,
        paymentId: targetPaymentId,
        orderId: params.orderId,
        orderRow,
        isSynthetic: params.isSynthetic,
        status: "FAILED",
        errorDetails: cancelMsg,
        gatewayResponse: params.gatewayResponse,
        environment: params.environment,
      });

      await appendOrderAdminNote(client, params.orderId, `\n[REVIEW REQUIRED] ${cancelMsg}`);

      return {
        success: false,
        alreadyPaid: false,
        amountMismatch: false,
        orderCancelled: true,
        previousStatus: prevStatus,
        newStatus: paymentRow?.status === "PAID" ? "PAID" : "FAILED",
        paymentId: targetPaymentId,
        paymentRecord: savedFailure,
        error: "Order is CANCELLED. Payment capture rejected and flagged for manual review.",
      };
    }

    // 4. Refunded order guard: never settle a payment on a REFUNDED order
    if (orderPayStatus === "REFUNDED") {
      const refundMsg = `Payment capture rejected for REFUNDED order ${orderRow.order_number || params.orderId} (Gateway Payment ID: ${cleanCfPaymentId || "UNKNOWN"}).`;
      const savedFailure = await persistAttemptFailureTx(client, {
        targetRow: paymentRow,
        paymentId: targetPaymentId,
        orderId: params.orderId,
        orderRow,
        isSynthetic: params.isSynthetic,
        status: "FAILED",
        errorDetails: refundMsg,
        gatewayResponse: params.gatewayResponse,
        environment: params.environment,
      });

      await appendOrderAdminNote(client, params.orderId, `\n[REVIEW REQUIRED] ${refundMsg}`);

      return {
        success: false,
        alreadyPaid: false,
        amountMismatch: false,
        orderRefunded: true,
        previousStatus: prevStatus,
        newStatus: paymentRow?.status === "PAID" ? "PAID" : "FAILED",
        paymentId: targetPaymentId,
        paymentRecord: savedFailure,
        error: "Order payment is already REFUNDED. Capture rejected and flagged for review.",
      };
    }

    // 5. Idempotency & Duplicate-Gateway-Payment Conflict Guard
    const paidSibling = orderPayments.find((p) => p.status === "PAID") || null;
    if (orderPayStatus === "PAID" || paymentRow?.status === "PAID" || paidSibling) {
      const canonicalPaidRow =
        (paymentRow?.status === "PAID" ? paymentRow : null) || paidSibling || paymentRow;
      const existingCfPayId = String(canonicalPaidRow?.cf_payment_id || "").trim();

      if (existingCfPayId && cleanCfPaymentId && existingCfPayId !== cleanCfPaymentId) {
        const conflictMsg = `Potential duplicate gateway payment ${cleanCfPaymentId} on already-PAID order (existing payment: ${existingCfPayId}).`;
        await appendOrderAdminNote(client, params.orderId, `\n[REVIEW REQUIRED] ${conflictMsg}`);
        return {
          success: false,
          alreadyPaid: false,
          amountMismatch: false,
          duplicateConflict: true,
          previousStatus: String(canonicalPaidRow?.status || orderPayStatus || "PAID"),
          newStatus: String(canonicalPaidRow?.status || orderPayStatus || "PAID"),
          paymentId: canonicalPaidRow?.id || targetPaymentId,
          paymentRecord: canonicalPaidRow ? mapPaymentRow(canonicalPaidRow) : undefined,
          error: conflictMsg,
        };
      }

      return {
        success: true,
        alreadyPaid: true,
        amountMismatch: false,
        previousStatus: String(canonicalPaidRow?.status || orderPayStatus || "PAID"),
        newStatus: "PAID",
        paymentId: canonicalPaidRow?.id || targetPaymentId,
        paymentRecord: canonicalPaidRow ? mapPaymentRow(canonicalPaidRow) : undefined,
      };
    }

    // 6. Strict Gateway Identifier, Currency, and Paise-Accurate Amount Validation
    const hasPendingSibling = orderPayments.some(
      (p) => p.id !== targetPaymentId && p.status === "PENDING",
    );
    const strictFields = Boolean(params.requireStrictGatewayFields);

    let gatewayIdMismatch = !cleanCfPaymentId;
    let idMismatchReason = !cleanCfPaymentId ? "Missing gateway cf_payment_id." : "";

    if (!gatewayIdMismatch && paymentRow?.cf_payment_id) {
      const boundCfPayId = String(paymentRow.cf_payment_id).trim();
      if (boundCfPayId && boundCfPayId !== cleanCfPaymentId) {
        gatewayIdMismatch = true;
        idMismatchReason = `Gateway cf_payment_id mismatch: received ${cleanCfPaymentId}, attempt already bound to ${boundCfPayId}.`;
      }
    }

    if (!gatewayIdMismatch && cleanCfPaymentId) {
      const dupCfRes = await client.query<any>(
        "SELECT id, order_id FROM payments WHERE cf_payment_id = $1 AND id <> $2 LIMIT 1;",
        [cleanCfPaymentId, targetPaymentId],
      );
      if (dupCfRes.rowCount && dupCfRes.rowCount > 0) {
        gatewayIdMismatch = true;
        idMismatchReason = `Gateway cf_payment_id ${cleanCfPaymentId} is already bound to another payment (${dupCfRes.rows[0].id}).`;
      }
    }

    const expectedGatewayOrderId = String(
      params.expectedGatewayOrderId ||
        paymentRow?.cf_order_id ||
        orderRow.cf_order_id ||
        params.orderId ||
        "",
    ).trim();
    const gwOrderId =
      params.gatewayOrderId !== undefined ? String(params.gatewayOrderId || "").trim() : undefined;

    if (!gatewayIdMismatch && (strictFields || gwOrderId !== undefined)) {
      if (!gwOrderId || !expectedGatewayOrderId || gwOrderId !== expectedGatewayOrderId) {
        gatewayIdMismatch = true;
        idMismatchReason = `Gateway order_id mismatch: received '${gwOrderId || ""}', expected '${expectedGatewayOrderId}'.`;
      }
    }

    const expectedCurrency = paymentRow
      ? String(paymentRow.currency || "")
          .trim()
          .toUpperCase()
      : "INR";
    const gwCurrency =
      params.gatewayCurrency !== undefined
        ? String(params.gatewayCurrency || "")
            .trim()
            .toUpperCase()
        : undefined;

    let currencyMismatch = false;
    if (strictFields || gwCurrency !== undefined) {
      if (!expectedCurrency || !gwCurrency || gwCurrency !== expectedCurrency) {
        currencyMismatch = true;
      }
    }

    const expectedOrderTotal = Number(orderRow.total_amount);
    const resolvedGatewayAmount =
      typeof params.gatewayAmount === "number"
        ? params.gatewayAmount
        : typeof params.amount === "number"
          ? params.amount
          : Number.NaN;

    const amountMismatch =
      !Number.isFinite(expectedOrderTotal) ||
      expectedOrderTotal <= 0 ||
      !Number.isFinite(resolvedGatewayAmount) ||
      resolvedGatewayAmount <= 0 ||
      Math.abs(Math.round(resolvedGatewayAmount * 100) - Math.round(expectedOrderTotal * 100)) > 1;

    if (gatewayIdMismatch || currencyMismatch || amountMismatch) {
      const reasons: string[] = [];
      if (gatewayIdMismatch) reasons.push(idMismatchReason);
      if (currencyMismatch) {
        reasons.push(
          `Gateway currency mismatch: received '${gwCurrency || ""}', expected '${expectedCurrency}'.`,
        );
      }
      if (amountMismatch) {
        reasons.push(
          `Payment amount mismatch: gateway paid ${resolvedGatewayAmount}, expected order total INR ${expectedOrderTotal}.`,
        );
      }
      const mismatchMsg = reasons.join(" ");

      const savedFailure = await persistAttemptFailureTx(client, {
        targetRow: paymentRow,
        paymentId: targetPaymentId,
        orderId: params.orderId,
        orderRow,
        isSynthetic: params.isSynthetic,
        status: "FAILED",
        errorDetails: mismatchMsg,
        gatewayResponse: params.gatewayResponse,
        environment: params.environment,
      });

      await appendOrderAdminNote(
        client,
        params.orderId,
        `\n[REVIEW REQUIRED] ${mismatchMsg}`,
        hasPendingSibling ? "PENDING" : "FAILED",
      );

      return {
        success: false,
        alreadyPaid: false,
        amountMismatch,
        currencyMismatch,
        gatewayIdMismatch,
        previousStatus: prevStatus,
        newStatus: "FAILED",
        paymentId: targetPaymentId,
        paymentRecord: savedFailure,
        error: mismatchMsg,
      };
    }

    // 7. Update or materialize payment attempt to PAID
    const resolvedCustomerId =
      params.customerId || orderRow.customer_id || paymentRow?.customer_id || null;
    const resolvedEnv = params.environment || paymentRow?.environment || "sandbox";
    const resolvedTxnRef = params.transactionRef || cleanCfPaymentId;
    const rawGwJson = params.gatewayResponse ? JSON.stringify(params.gatewayResponse) : null;

    let updatedPayRes;
    if (paymentRow) {
      updatedPayRes = await client.query<any>(
        `UPDATE payments SET
          status = 'PAID',
          cf_payment_id = $1,
          transaction_ref = $2,
          gateway_response = $3,
          environment = $4,
          payment_method_type = COALESCE($5, payment_method_type),
          bank_reference = COALESCE($6, bank_reference),
          payment_completion_time = COALESCE($7, payment_completion_time, NOW()),
          masked_payment_detail = COALESCE($8, masked_payment_detail),
          customer_id = COALESCE($9, customer_id),
          error_details = NULL,
          updated_at = NOW()
         WHERE id = $10
         RETURNING *;`,
        [
          cleanCfPaymentId,
          resolvedTxnRef,
          rawGwJson,
          resolvedEnv,
          params.paymentMethodType || null,
          params.bankReference || null,
          params.paymentCompletionTime ? new Date(params.paymentCompletionTime) : null,
          params.maskedPaymentDetail || null,
          resolvedCustomerId,
          targetPaymentId,
        ],
      );
    } else {
      const method = String(orderRow.payment_method || "CASHFREE");
      const gatewayName = isOfflineSettlementMethod(method, null) ? "OFFLINE_COD" : "CASHFREE";
      updatedPayRes = await client.query<any>(
        `INSERT INTO payments (
          id, order_id, customer_id, method, amount, status, transaction_ref, cf_payment_id, gateway_response,
          currency, gateway_name, environment, payment_method_type, bank_reference, payment_completion_time,
          masked_payment_detail, error_details, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, 'PAID', $6, $7, $8, 'INR', $9, $10, $11, $12, COALESCE($13, NOW()), $14, NULL, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET
          status = 'PAID',
          cf_payment_id = EXCLUDED.cf_payment_id,
          transaction_ref = COALESCE(EXCLUDED.transaction_ref, payments.transaction_ref),
          gateway_response = COALESCE(EXCLUDED.gateway_response, payments.gateway_response),
          payment_method_type = COALESCE(EXCLUDED.payment_method_type, payments.payment_method_type),
          bank_reference = COALESCE(EXCLUDED.bank_reference, payments.bank_reference),
          payment_completion_time = COALESCE(EXCLUDED.payment_completion_time, payments.payment_completion_time, NOW()),
          masked_payment_detail = COALESCE(EXCLUDED.masked_payment_detail, payments.masked_payment_detail),
          error_details = NULL,
          updated_at = NOW()
        RETURNING *;`,
        [
          targetPaymentId,
          params.orderId,
          resolvedCustomerId,
          method,
          expectedOrderTotal,
          resolvedTxnRef,
          cleanCfPaymentId,
          rawGwJson,
          gatewayName,
          resolvedEnv,
          params.paymentMethodType || null,
          params.bankReference || null,
          params.paymentCompletionTime ? new Date(params.paymentCompletionTime) : null,
          params.maskedPaymentDetail || null,
        ],
      );
    }

    // 8. Update order to PAID
    const noteSuffix = params.adminNotesNote
      ? `\n${params.adminNotesNote}`
      : `\nVerified via Cashfree PG (Payment ID: ${cleanCfPaymentId})`;
    await client.query(
      `UPDATE orders SET
        payment_status = 'PAID',
        transaction_reference = $1,
        admin_notes = COALESCE(admin_notes, '') || $2,
        updated_at = NOW()
       WHERE id = $3;`,
      [resolvedTxnRef, noteSuffix, params.orderId],
    );

    // 9. Level 3 Lock & Atomic Coupon Redemption Recording
    await recordCouponRedemptionTx(client, {
      orderRow,
      orderId: params.orderId,
      customerId: resolvedCustomerId,
    });

    return {
      success: true,
      alreadyPaid: false,
      amountMismatch: false,
      previousStatus: prevStatus,
      newStatus: "PAID",
      paymentId: updatedPayRes.rows[0]?.id || targetPaymentId,
      paymentRecord: mapPaymentRow(updatedPayRes.rows[0]),
    };
  });
}

export type AdminReconcileLockAction =
  | "VERIFY_OFFLINE_SETTLEMENT"
  | "FLAG_UNRESOLVED"
  | "RESET_PENDING"
  | "GATEWAY_FAILURE"
  | "NOOP_PENDING";

export interface ReconcilePaymentResult {
  success: boolean;
  alreadyPaid: boolean;
  notFound?: boolean;
  orderCancelled?: boolean;
  orderRefunded?: boolean;
  alreadyPaidConflict?: boolean;
  ineligibleOfflineMethod?: boolean;
  previousStatus?: string;
  newStatus?: string;
  paymentId?: string;
  error?: string;
  paymentRecord?: StoredPaymentRecord | undefined;
}

/**
 * Executes non-Cashfree-SUCCESS Admin reconciliation transitions under the canonical
 * orders (FOR UPDATE) -> payments (ORDER BY id ASC FOR UPDATE) -> coupons (FOR UPDATE) lock order.
 */
export async function reconcilePaymentWithRowLock(params: {
  paymentId: string;
  orderId: string;
  action: AdminReconcileLockAction;
  isSynthetic?: boolean | undefined;
  transactionRef?: string | null | undefined;
  gatewayResponse?: any;
  environment?: "sandbox" | "production" | undefined;
  notes?: string | null | undefined;
  failureReason?: string | null | undefined;
}): Promise<ReconcilePaymentResult> {
  return withTransaction(async (client) => {
    // 1. Level 1 Lock: orders FOR UPDATE
    const orderRes = await client.query<any>(
      "SELECT id, order_status, payment_status, total_amount, order_number, customer_id, customer_email, coupon_code, discount_amount, payment_method, cf_order_id, transaction_reference FROM orders WHERE id = $1 FOR UPDATE;",
      [params.orderId],
    );

    if (orderRes.rowCount === 0 || !orderRes.rows[0]) {
      return {
        success: false,
        alreadyPaid: false,
        notFound: true,
        error: "Order not found.",
      };
    }

    const orderRow = orderRes.rows[0];

    // 2. Level 2 Lock: payments FOR UPDATE
    const payRes = await client.query<any>(
      "SELECT * FROM payments WHERE order_id = $1 ORDER BY id ASC FOR UPDATE;",
      [params.orderId],
    );
    const orderPayments: any[] = payRes.rows || [];
    let paymentRow = orderPayments.find((p) => p.id === params.paymentId) || null;
    if (!paymentRow && params.isSynthetic && orderPayments.length > 0) {
      paymentRow = orderPayments.find((p) => p.status === "PAID") || orderPayments[0] || null;
    }

    if (!paymentRow && !params.isSynthetic) {
      return {
        success: false,
        alreadyPaid: false,
        notFound: true,
        error: "Payment transaction not found.",
      };
    }

    const targetPaymentId = paymentRow?.id || params.paymentId;
    const orderStatus = String(orderRow.order_status || "").toUpperCase();
    const orderPayStatus = String(orderRow.payment_status || "").toUpperCase();
    const paidSibling = orderPayments.find((p) => p.status === "PAID") || null;
    const hasPendingSibling = orderPayments.some(
      (p) => p.id !== targetPaymentId && p.status === "PENDING",
    );
    const prevStatus = String(paymentRow?.status || orderRow.payment_status || "PENDING");
    const cleanNotes = String(params.notes || "").trim();

    if (params.action === "VERIFY_OFFLINE_SETTLEMENT") {
      const authMethod = paymentRow?.method || orderRow.payment_method;
      const authGateway = paymentRow?.gateway_name;
      if (
        isOnlineCashfreeMethod(authMethod, authGateway) ||
        !isOfflineSettlementMethod(authMethod, authGateway)
      ) {
        return {
          success: false,
          alreadyPaid: false,
          ineligibleOfflineMethod: true,
          previousStatus: prevStatus,
          newStatus: prevStatus,
          paymentId: targetPaymentId,
          error:
            "Offline settlement override cannot mark an online Cashfree or non-offline payment as PAID. Use gateway verification instead.",
        };
      }

      if (orderStatus === "CANCELLED") {
        return {
          success: false,
          alreadyPaid: false,
          orderCancelled: true,
          previousStatus: prevStatus,
          newStatus: prevStatus,
          paymentId: targetPaymentId,
          error: "Cannot mark an offline payment as PAID on a CANCELLED order.",
        };
      }

      if (orderPayStatus === "REFUNDED") {
        return {
          success: false,
          alreadyPaid: false,
          orderRefunded: true,
          previousStatus: prevStatus,
          newStatus: "REFUNDED",
          paymentId: targetPaymentId,
          error: "Cannot mark an already REFUNDED order as PAID.",
        };
      }

      if (orderPayStatus === "PAID" || paymentRow?.status === "PAID" || paidSibling) {
        const canonicalPaidRow =
          (paymentRow?.status === "PAID" ? paymentRow : null) || paidSibling || paymentRow;
        return {
          success: true,
          alreadyPaid: true,
          previousStatus: String(canonicalPaidRow?.status || orderPayStatus || "PAID"),
          newStatus: "PAID",
          paymentId: canonicalPaidRow?.id || targetPaymentId,
          paymentRecord: canonicalPaidRow ? mapPaymentRow(canonicalPaidRow) : undefined,
        };
      }

      const resolvedRef =
        params.transactionRef ||
        paymentRow?.transaction_ref ||
        orderRow.transaction_reference ||
        targetPaymentId;
      const noteText = cleanNotes
        ? `Offline settlement verified: ${cleanNotes}`
        : `Offline settlement verified (${resolvedRef})`;

      let updatedPayRes;
      if (paymentRow) {
        updatedPayRes = await client.query<any>(
          `UPDATE payments SET
            status = 'PAID',
            transaction_ref = COALESCE($1, transaction_ref),
            error_details = COALESCE($2, error_details),
            updated_at = NOW()
           WHERE id = $3
           RETURNING *;`,
          [resolvedRef, cleanNotes ? `Reconciliation Note: ${cleanNotes}` : null, targetPaymentId],
        );
      } else {
        const method = String(orderRow.payment_method || "COD");
        updatedPayRes = await client.query<any>(
          `INSERT INTO payments (
            id, order_id, customer_id, method, amount, status, transaction_ref, cf_payment_id, gateway_response,
            currency, gateway_name, environment, error_details, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, 'PAID', $6, NULL, NULL, 'INR', 'OFFLINE_COD', $7, $8, NOW(), NOW())
          ON CONFLICT (id) DO UPDATE SET
            status = 'PAID',
            transaction_ref = COALESCE(EXCLUDED.transaction_ref, payments.transaction_ref),
            error_details = COALESCE(EXCLUDED.error_details, payments.error_details),
            updated_at = NOW()
          RETURNING *;`,
          [
            targetPaymentId,
            params.orderId,
            orderRow.customer_id || null,
            method,
            Number(orderRow.total_amount || 0),
            resolvedRef,
            params.environment || "sandbox",
            cleanNotes ? `Reconciliation Note: ${cleanNotes}` : null,
          ],
        );
      }

      await client.query(
        `UPDATE orders SET
          payment_status = 'PAID',
          transaction_reference = $1,
          admin_notes = COALESCE(admin_notes, '') || $2,
          updated_at = NOW()
         WHERE id = $3;`,
        [resolvedRef, `\n${noteText}`, params.orderId],
      );

      await recordCouponRedemptionTx(client, {
        orderRow,
        orderId: params.orderId,
        customerId: orderRow.customer_id || paymentRow?.customer_id || null,
      });

      return {
        success: true,
        alreadyPaid: false,
        previousStatus: prevStatus,
        newStatus: "PAID",
        paymentId: updatedPayRes.rows[0]?.id || targetPaymentId,
        paymentRecord: mapPaymentRow(updatedPayRes.rows[0]),
      };
    }

    if (params.action === "FLAG_UNRESOLVED" || params.action === "GATEWAY_FAILURE") {
      if (orderPayStatus === "REFUNDED") {
        return {
          success: false,
          alreadyPaid: false,
          orderRefunded: true,
          alreadyPaidConflict: true,
          previousStatus: prevStatus,
          newStatus: "REFUNDED",
          paymentId: targetPaymentId,
          error: "Cannot mark a REFUNDED order payment as unresolved/failed.",
        };
      }
      if (orderPayStatus === "PAID" || paymentRow?.status === "PAID" || paidSibling) {
        return {
          success: false,
          alreadyPaid: false,
          alreadyPaidConflict: true,
          previousStatus: prevStatus,
          newStatus: "PAID",
          paymentId: targetPaymentId,
          error: "Cannot mark an already PAID payment as unresolved/failed.",
        };
      }

      const errorText =
        params.failureReason ||
        (cleanNotes
          ? `Reconciliation Note: ${cleanNotes}`
          : "Flagged as FAILED during reconciliation.");

      const savedFailure = await persistAttemptFailureTx(client, {
        targetRow: paymentRow,
        paymentId: targetPaymentId,
        orderId: params.orderId,
        orderRow,
        isSynthetic: params.isSynthetic,
        status: "FAILED",
        errorDetails: errorText,
        gatewayResponse: params.gatewayResponse,
        environment: params.environment,
      });

      const nextOrderPayStatus = hasPendingSibling ? "PENDING" : "FAILED";
      const adminNoteLine = cleanNotes ? `\nReconciliation Note: ${cleanNotes}` : "";
      if (adminNoteLine) {
        await appendOrderAdminNote(client, params.orderId, adminNoteLine, nextOrderPayStatus);
      } else {
        await client.query(
          `UPDATE orders SET
            payment_status = CASE WHEN payment_status IN ('PAID', 'REFUNDED') THEN payment_status ELSE $1 END,
            updated_at = NOW()
           WHERE id = $2;`,
          [nextOrderPayStatus, params.orderId],
        );
      }

      return {
        success: true,
        alreadyPaid: false,
        previousStatus: prevStatus,
        newStatus: "FAILED",
        paymentId: targetPaymentId,
        paymentRecord: savedFailure,
      };
    }

    if (params.action === "RESET_PENDING") {
      if (orderStatus === "CANCELLED") {
        return {
          success: false,
          alreadyPaid: false,
          orderCancelled: true,
          previousStatus: prevStatus,
          newStatus: prevStatus,
          paymentId: targetPaymentId,
          error: "Cannot reset a CANCELLED order back to PENDING.",
        };
      }
      if (orderPayStatus === "REFUNDED") {
        return {
          success: false,
          alreadyPaid: false,
          orderRefunded: true,
          alreadyPaidConflict: true,
          previousStatus: prevStatus,
          newStatus: "REFUNDED",
          paymentId: targetPaymentId,
          error: "Cannot reset a REFUNDED order back to PENDING.",
        };
      }
      if (orderPayStatus === "PAID" || paymentRow?.status === "PAID" || paidSibling) {
        return {
          success: false,
          alreadyPaid: false,
          alreadyPaidConflict: true,
          previousStatus: prevStatus,
          newStatus: "PAID",
          paymentId: targetPaymentId,
          error: "Cannot reset an already PAID payment back to PENDING.",
        };
      }

      let updatedPayRes;
      if (paymentRow) {
        updatedPayRes = await client.query<any>(
          `UPDATE payments SET
            status = 'PENDING',
            transaction_ref = COALESCE($1, transaction_ref),
            gateway_response = COALESCE($2, gateway_response),
            error_details = COALESCE($3, error_details),
            updated_at = NOW()
           WHERE id = $4 AND status <> 'PAID'
           RETURNING *;`,
          [
            params.transactionRef || null,
            params.gatewayResponse ? JSON.stringify(params.gatewayResponse) : null,
            cleanNotes ? `Reconciliation Note: ${cleanNotes}` : null,
            targetPaymentId,
          ],
        );
      } else {
        const method = String(orderRow.payment_method || "CASHFREE");
        const gatewayName = isOfflineSettlementMethod(method, null) ? "OFFLINE_COD" : "CASHFREE";
        updatedPayRes = await client.query<any>(
          `INSERT INTO payments (
            id, order_id, customer_id, method, amount, status, transaction_ref, cf_payment_id, gateway_response,
            currency, gateway_name, environment, error_details, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, 'PENDING', $6, NULL, $7, 'INR', $8, $9, $10, NOW(), NOW())
          ON CONFLICT (id) DO UPDATE SET
            status = CASE WHEN payments.status = 'PAID' THEN payments.status ELSE 'PENDING' END,
            error_details = COALESCE(EXCLUDED.error_details, payments.error_details),
            updated_at = NOW()
          RETURNING *;`,
          [
            targetPaymentId,
            params.orderId,
            orderRow.customer_id || null,
            method,
            Number(orderRow.total_amount || 0),
            params.transactionRef || orderRow.transaction_reference || targetPaymentId,
            params.gatewayResponse ? JSON.stringify(params.gatewayResponse) : null,
            gatewayName,
            params.environment || "sandbox",
            cleanNotes ? `Reconciliation Note: ${cleanNotes}` : null,
          ],
        );
      }

      const resetNote = cleanNotes ? `\nReconciliation Note: ${cleanNotes}` : "";
      if (resetNote) {
        await appendOrderAdminNote(client, params.orderId, resetNote, "PENDING");
      } else {
        await client.query(
          `UPDATE orders SET
            payment_status = CASE WHEN payment_status IN ('PAID', 'REFUNDED') THEN payment_status ELSE 'PENDING' END,
            updated_at = NOW()
           WHERE id = $1;`,
          [params.orderId],
        );
      }

      return {
        success: true,
        alreadyPaid: false,
        previousStatus: prevStatus,
        newStatus: "PENDING",
        paymentId: targetPaymentId,
        paymentRecord: updatedPayRes.rows[0] ? mapPaymentRow(updatedPayRes.rows[0]) : undefined,
      };
    }

    // NOOP_PENDING: reads authoritative locked status without mutating or downgrading
    if (orderPayStatus === "REFUNDED") {
      return {
        success: true,
        alreadyPaid: false,
        orderRefunded: true,
        previousStatus: prevStatus,
        newStatus: "REFUNDED",
        paymentId: targetPaymentId,
        paymentRecord: paymentRow ? mapPaymentRow(paymentRow) : undefined,
      };
    }
    if (orderPayStatus === "PAID" || paymentRow?.status === "PAID" || paidSibling) {
      const canonicalPaidRow =
        (paymentRow?.status === "PAID" ? paymentRow : null) || paidSibling || paymentRow;
      return {
        success: true,
        alreadyPaid: true,
        previousStatus: String(canonicalPaidRow?.status || orderPayStatus || "PAID"),
        newStatus: "PAID",
        paymentId: canonicalPaidRow?.id || targetPaymentId,
        paymentRecord: canonicalPaidRow ? mapPaymentRow(canonicalPaidRow) : undefined,
      };
    }

    return {
      success: true,
      alreadyPaid: false,
      previousStatus: prevStatus,
      newStatus: String(paymentRow?.status || orderRow.payment_status || "PENDING"),
      paymentId: targetPaymentId,
      paymentRecord: paymentRow ? mapPaymentRow(paymentRow) : undefined,
    };
  });
}

/**
 * Extracts masked payment details, method type, and reference numbers
 * from a raw Cashfree payment response or webhook payload.
 * NEVER stores full card numbers, CVVs, PINs, OTPs, or passwords.
 */
export function extractCashfreePaymentMetadata(raw: any): {
  paymentMethodType: string;
  bankReference: string | null;
  paymentCompletionTime: string | null;
  maskedPaymentDetail: string | null;
} {
  const payment = raw?.payment || raw || {};
  const methodObj = payment.payment_method || {};
  let paymentMethodType = "ONLINE";
  let maskedPaymentDetail: string | null = null;
  const bankReference = payment.bank_reference || payment.bank_ref_no || null;
  const paymentCompletionTime = payment.payment_completion_time
    ? new Date(payment.payment_completion_time).toISOString()
    : new Date().toISOString();

  if (methodObj.upi) {
    paymentMethodType = "UPI";
    const vpa = methodObj.upi.upi_id || methodObj.upi.vpa || "";
    if (vpa) {
      const parts = vpa.split("@");
      if (parts.length === 2 && parts[0].length > 2) {
        maskedPaymentDetail = `${parts[0][0]}***${parts[0][parts[0].length - 1]}@${parts[1]}`;
      } else {
        maskedPaymentDetail = vpa;
      }
    } else {
      maskedPaymentDetail = "UPI App (GPay/PhonePe/Paytm/BHIM)";
    }
  } else if (methodObj.card) {
    const card = methodObj.card;
    const cardType = (card.card_type || "card").toLowerCase().includes("debit")
      ? "Debit Card"
      : "Credit Card";
    paymentMethodType = cardType === "Debit Card" ? "DEBIT_CARD" : "CREDIT_CARD";
    const last4 = card.card_number?.slice(-4) || card.last_four || "1234";
    const network = card.card_network || "Card";
    maskedPaymentDetail = `${network} **** ${last4}`;
  } else if (methodObj.netbanking) {
    paymentMethodType = "NETBANKING";
    maskedPaymentDetail = methodObj.netbanking.netbanking_bank_name || "NetBanking";
  } else if (methodObj.app) {
    paymentMethodType = "WALLET";
    maskedPaymentDetail = methodObj.app.provider || "Digital Wallet";
  } else if (payment.payment_group) {
    paymentMethodType = String(payment.payment_group).toUpperCase();
  }

  return {
    paymentMethodType,
    bankReference,
    paymentCompletionTime,
    maskedPaymentDetail,
  };
}

export interface AdminPaymentFilterParams {
  search?: string | null | undefined;
  paymentStatus?: string | null | undefined;
  paymentMethod?: string | null | undefined;
  environment?: string | null | undefined; // 'sandbox' | 'production' | 'all'
  dateRange?: string | null | undefined; // 'today' | 'week' | 'month' | 'all'
  page?: number | null | undefined;
  limit?: number | null | undefined;
}

export interface AdminPaymentDetailItem {
  id: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  orderCreatedAt: string;
  paymentStatus: string;
  paymentMethod: string;
  paymentMethodType: string;
  gateway: string;
  environment: "sandbox" | "production";
  isTest: boolean;
  amount: number; // Total amount paid (including delivery charge!)
  subtotal: number;
  shippingFee: number;
  taxAmount: number;
  discountAmount: number;
  currency: string;
  cfOrderId: string | null;
  cfPaymentId: string | null;
  transactionRef: string | null;
  bankReference: string | null;
  maskedPaymentDetail: string | null;
  paymentCompletionTime: string | null;
  createdAt: string;
  updatedAt: string;
  customer: {
    id: string;
    fullName: string;
    email: string;
    phone: string;
  };
  recipientName: string;
  phone: string;
  city: string;
  state: string;
  postalCode: string;
  line1: string;
  line2: string | null;
  items: Array<{
    id: string;
    productName: string;
    variantName: string;
    sku: string;
    packSize: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  errorDetails?: string | null;
  auditHistory?: Array<{
    id: string;
    action: string;
    actor: string;
    createdAt: string;
    details?: any;
  }>;
}

/**
 * Retrieves all payment records from PostgreSQL with linked orders,
 * customers, product items, and computed KPIs for the Admin Portal.
 */
export async function listAdminPayments(params: AdminPaymentFilterParams = {}): Promise<{
  success: boolean;
  count: number;
  payments: AdminPaymentDetailItem[];
  summary: {
    totalGrossVolume: number;
    paidVolume: number;
    pendingVolume: number;
    failedVolume: number;
    totalCount: number;
    paidCount: number;
    pendingCount: number;
    failedCount: number;
    unresolvedCount: number;
  };
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
}> {
  const { page, limit, offset } = normalizeAdminPagination({
    page: params.page,
    limit: params.limit,
  });

  const whereParts: string[] = [];
  const queryParams: any[] = [];

  if (params.search && params.search.trim()) {
    queryParams.push(`%${params.search.toLowerCase().trim()}%`);
    const idx = queryParams.length;
    whereParts.push(`(
      LOWER(COALESCE(payment_id, '')) LIKE $${idx} OR
      LOWER(COALESCE(order_number, '')) LIKE $${idx} OR
      LOWER(COALESCE(order_id, '')) LIKE $${idx} OR
      LOWER(COALESCE(cf_order_id, '')) LIKE $${idx} OR
      LOWER(COALESCE(cf_payment_id, '')) LIKE $${idx} OR
      LOWER(COALESCE(transaction_ref, '')) LIKE $${idx} OR
      LOWER(COALESCE(display_payment_id, '')) LIKE $${idx} OR
      LOWER(COALESCE(customer_name, '')) LIKE $${idx} OR
      LOWER(COALESCE(customer_email, '')) LIKE $${idx} OR
      LOWER(COALESCE(customer_phone, '')) LIKE $${idx} OR
      LOWER(COALESCE(customer_id, '')) LIKE $${idx}
    )`);
  }

  if (params.paymentStatus && params.paymentStatus !== "all" && params.paymentStatus !== "ALL") {
    const targetStatus = params.paymentStatus.trim().toUpperCase();
    if (targetStatus === "SUCCESS" || targetStatus === "PAID") {
      whereParts.push(`UPPER(COALESCE(payment_status, '')) IN ('PAID', 'CAPTURED', 'SUCCESS')`);
    } else {
      queryParams.push(targetStatus);
      whereParts.push(`UPPER(COALESCE(payment_status, '')) = $${queryParams.length}`);
    }
  }

  if (params.paymentMethod && params.paymentMethod !== "all" && params.paymentMethod !== "ALL") {
    queryParams.push(`%${params.paymentMethod.trim().toUpperCase()}%`);
    const idx = queryParams.length;
    whereParts.push(
      `(UPPER(COALESCE(payment_method, '')) LIKE $${idx} OR UPPER(COALESCE(payment_method_type, '')) LIKE $${idx})`,
    );
  }

  if (params.environment && params.environment !== "all" && params.environment !== "ALL") {
    queryParams.push(params.environment.trim().toLowerCase());
    whereParts.push(`LOWER(COALESCE(environment, 'sandbox')) = $${queryParams.length}`);
  }

  if (params.dateRange && params.dateRange !== "all") {
    if (params.dateRange === "today") {
      whereParts.push(`created_at >= date_trunc('day', NOW())`);
    } else if (params.dateRange === "week") {
      whereParts.push(`created_at >= NOW() - INTERVAL '7 days'`);
    } else if (params.dateRange === "month") {
      whereParts.push(`created_at >= NOW() - INTERVAL '30 days'`);
    }
  }

  const filterWhereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";

  // Base CTE without correlated subqueries on order_items
  const baseCteSql = `
    WITH unified_records AS (
      -- 1. Explicit payment records
      SELECT
        p.id AS payment_id,
        COALESCE(p.cf_payment_id, p.transaction_ref, p.id) AS display_payment_id,
        p.order_id,
        o.order_number,
        COALESCE(o.order_status, 'PENDING') AS order_status,
        COALESCE(o.created_at, p.created_at) AS order_created_at,
        p.status AS payment_status,
        p.method AS payment_method,
        COALESCE(p.payment_method_type, p.method) AS payment_method_type,
        COALESCE(p.gateway_name, 'CASHFREE') AS gateway,
        COALESCE(p.environment, 'sandbox') AS environment,
        p.amount AS amount,
        COALESCE(o.subtotal, p.amount) AS subtotal,
        COALESCE(o.shipping_fee, 0) AS shipping_fee,
        COALESCE(o.tax_amount, 0) AS tax_amount,
        COALESCE(o.discount_amount, 0) AS discount_amount,
        COALESCE(p.currency, 'INR') AS currency,
        p.cf_order_id,
        p.cf_payment_id,
        p.transaction_ref,
        p.bank_reference,
        p.masked_payment_detail,
        p.payment_completion_time,
        p.created_at,
        p.updated_at,
        p.error_details,
        COALESCE(p.customer_id, o.customer_id, u.id, 'GUEST') AS customer_id,
        COALESCE(u.full_name, o.customer_name, 'Guest Customer') AS customer_name,
        COALESCE(u.email, o.customer_email, '—') AS customer_email,
        COALESCE(u.phone, o.customer_phone, '—') AS customer_phone,
        COALESCE(o.shipping_recipient, o.customer_name, 'Guest Customer') AS recipient_name,
        COALESCE(o.shipping_phone, o.customer_phone, '—') AS shipping_phone,
        COALESCE(o.shipping_city, '—') AS city,
        COALESCE(o.shipping_state, '—') AS state,
        COALESCE(o.shipping_postal_code, '—') AS postal_code,
        COALESCE(o.shipping_line1, '—') AS line1,
        o.shipping_line2 AS line2
      FROM payments p
      LEFT JOIN orders o ON o.id = p.order_id
      LEFT JOIN users u ON u.id = COALESCE(p.customer_id, o.customer_id)

      UNION ALL

      -- 2. Standalone orders that do not yet have an explicit payments table entry
      SELECT
        'pay-' || o.id AS payment_id,
        COALESCE(o.transaction_reference, 'ORD-' || o.order_number) AS display_payment_id,
        o.id AS order_id,
        o.order_number,
        o.order_status,
        o.created_at AS order_created_at,
        o.payment_status,
        o.payment_method,
        o.payment_method AS payment_method_type,
        CASE WHEN o.payment_method = 'COD' THEN 'OFFLINE_COD' ELSE 'CASHFREE' END AS gateway,
        'sandbox' AS environment,
        o.total_amount AS amount,
        o.subtotal,
        o.shipping_fee,
        o.tax_amount,
        o.discount_amount,
        'INR' AS currency,
        o.cf_order_id,
        NULL AS cf_payment_id,
        o.transaction_reference AS transaction_ref,
        NULL AS bank_reference,
        NULL AS masked_payment_detail,
        NULL AS payment_completion_time,
        o.created_at,
        o.updated_at,
        NULL AS error_details,
        COALESCE(o.customer_id, u.id, 'GUEST') AS customer_id,
        COALESCE(u.full_name, o.customer_name, 'Guest Customer') AS customer_name,
        COALESCE(u.email, o.customer_email, '—') AS customer_email,
        COALESCE(u.phone, o.customer_phone, '—') AS customer_phone,
        o.shipping_recipient AS recipient_name,
        o.shipping_phone,
        o.shipping_city AS city,
        o.shipping_state AS state,
        o.shipping_postal_code AS postal_code,
        o.shipping_line1 AS line1,
        o.shipping_line2 AS line2
      FROM orders o
      LEFT JOIN users u ON u.id = o.customer_id
      WHERE NOT EXISTS (
        SELECT 1 FROM payments p WHERE p.order_id = o.id
      )
    ),
    filtered_records AS (
      SELECT * FROM unified_records ${filterWhereSql}
    )
  `;

  // 1. SQL-side KPI summary across filtered rows (no order_items fetch)
  const summaryRes = await adminQuery<any>(
    `${baseCteSql}
     SELECT
       COUNT(*)::int AS total_count,
       COALESCE(SUM(COALESCE(amount, 0)), 0)::numeric AS total_gross_volume,
       COALESCE(SUM(CASE WHEN UPPER(COALESCE(payment_status, '')) IN ('PAID', 'CAPTURED', 'SUCCESS') THEN COALESCE(amount, 0) ELSE 0 END), 0)::numeric AS paid_volume,
       COUNT(*) FILTER (WHERE UPPER(COALESCE(payment_status, '')) IN ('PAID', 'CAPTURED', 'SUCCESS'))::int AS paid_count,
       COALESCE(SUM(CASE WHEN UPPER(COALESCE(payment_status, 'PENDING')) = 'PENDING' THEN COALESCE(amount, 0) ELSE 0 END), 0)::numeric AS pending_volume,
       COUNT(*) FILTER (WHERE UPPER(COALESCE(payment_status, 'PENDING')) = 'PENDING')::int AS pending_count,
       COALESCE(SUM(CASE WHEN UPPER(COALESCE(payment_status, '')) IN ('FAILED', 'USER_DROPPED') THEN COALESCE(amount, 0) ELSE 0 END), 0)::numeric AS failed_volume,
       COUNT(*) FILTER (WHERE UPPER(COALESCE(payment_status, '')) IN ('FAILED', 'USER_DROPPED'))::int AS failed_count
     FROM filtered_records;`,
    queryParams,
  );

  const sRow = summaryRes.rows[0] || {};
  const totalItems = Number(sRow.total_count || 0);
  const totalPages = Math.ceil(totalItems / limit) || 1;
  const totalGrossVolume = Number(sRow.total_gross_volume || 0);
  const paidVolume = Number(sRow.paid_volume || 0);
  const pendingVolume = Number(sRow.pending_volume || 0);
  const failedVolume = Number(sRow.failed_volume || 0);
  const paidCount = Number(sRow.paid_count || 0);
  const pendingCount = Number(sRow.pending_count || 0);
  const failedCount = Number(sRow.failed_count || 0);
  const unresolvedCount = failedCount;

  // 2. Paginated records from PostgreSQL (default 50, max 200, ORDER BY created_at DESC)
  const limitIdx = queryParams.length + 1;
  const offsetIdx = queryParams.length + 2;
  const pageRes = await adminQuery<any>(
    `${baseCteSql}
     SELECT * FROM filtered_records
     ORDER BY created_at DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx};`,
    [...queryParams, limit, offset],
  );
  const pagedRows = pageRes.rows || [];

  // 3. Batch-load order_items ONLY for the current page's order_ids (zero correlated subqueries)
  const itemsByOrderId = new Map<string, AdminPaymentDetailItem["items"]>();
  const pagedOrderIds = Array.from(
    new Set(pagedRows.map((r: any) => String(r.order_id || "").trim()).filter(Boolean)),
  );
  if (pagedOrderIds.length > 0) {
    const itemsRes = await adminQuery<any>(
      `SELECT id, order_id, product_name, variant_name, sku, pack_size, quantity, unit_price, line_total
       FROM order_items
       WHERE order_id = ANY($1::varchar[])
       ORDER BY id ASC;`,
      [pagedOrderIds],
    );
    for (const oi of itemsRes.rows) {
      const oid = String(oi.order_id || "");
      const arr = itemsByOrderId.get(oid) || [];
      arr.push({
        id: oi.id,
        productName: oi.product_name,
        variantName: oi.variant_name,
        sku: oi.sku,
        packSize: oi.pack_size,
        quantity: Number(oi.quantity || 0),
        unitPrice: Number(oi.unit_price || 0),
        lineTotal: Number(oi.line_total || 0),
      });
      itemsByOrderId.set(oid, arr);
    }
  }

  // Map to structured output
  const payments: AdminPaymentDetailItem[] = pagedRows.map((r: any) => {
    const isTest = String(r.environment || "sandbox").toLowerCase() !== "production";
    const items = itemsByOrderId.get(String(r.order_id || "")) || [];
    return {
      id: r.payment_id,
      paymentId: r.display_payment_id || r.cf_payment_id || r.transaction_ref || r.payment_id,
      orderId: r.order_id,
      orderNumber: r.order_number,
      orderStatus: r.order_status,
      orderCreatedAt: r.order_created_at
        ? new Date(r.order_created_at).toISOString()
        : new Date().toISOString(),
      paymentStatus: r.payment_status,
      paymentMethod: r.payment_method,
      paymentMethodType: r.payment_method_type,
      gateway: r.gateway
        ? String(r.gateway).toUpperCase() === "CASHFREE"
          ? "Cashfree"
          : r.gateway
        : "Cashfree",
      environment: isTest ? "sandbox" : "production",
      isTest,
      amount: Number(r.amount) || 0,
      subtotal: Number(r.subtotal) || 0,
      shippingFee: Number(r.shipping_fee) || 0,
      taxAmount: Number(r.tax_amount) || 0,
      discountAmount: Number(r.discount_amount) || 0,
      currency: r.currency || "INR",
      cfOrderId: r.cf_order_id || null,
      cfPaymentId: r.cf_payment_id || null,
      transactionRef: r.transaction_ref || null,
      bankReference: r.bank_reference || null,
      maskedPaymentDetail: r.masked_payment_detail || null,
      paymentCompletionTime: r.payment_completion_time
        ? new Date(r.payment_completion_time).toISOString()
        : null,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
      customer: {
        id: r.customer_id,
        fullName: r.customer_name,
        email: r.customer_email,
        phone: r.customer_phone,
      },
      recipientName: r.recipient_name,
      phone: r.shipping_phone,
      city: r.city,
      state: r.state,
      postalCode: r.postal_code,
      line1: r.line1,
      line2: r.line2 || null,
      items,
      errorDetails: r.error_details || null,
    };
  });

  return {
    success: true,
    count: payments.length,
    payments,
    summary: {
      totalGrossVolume,
      paidVolume,
      pendingVolume,
      failedVolume,
      totalCount: totalItems,
      paidCount,
      pendingCount,
      failedCount,
      unresolvedCount,
    },
    pagination: {
      page,
      limit,
      totalItems,
      totalPages,
    },
  };
}

/**
 * Retrieves the full detail of a single payment using indexed lookups (no 50-row list slice).
 */
export async function getAdminPaymentDetail(
  paymentIdOrOrderId: string,
): Promise<AdminPaymentDetailItem | null> {
  const key = String(paymentIdOrOrderId || "").trim();
  if (!key) return null;

  // 1. Direct indexed lookup on payments table
  const paymentRes = await adminQuery<any>(
    `SELECT
        p.id AS payment_id,
        COALESCE(p.cf_payment_id, p.transaction_ref, p.id) AS display_payment_id,
        COALESCE(p.order_id, o.id) AS order_id,
        o.order_number,
        o.order_status,
        o.created_at AS order_created_at,
        p.status AS payment_status,
        p.method AS payment_method,
        COALESCE(p.payment_method_type, p.method) AS payment_method_type,
        COALESCE(p.gateway_name, 'CASHFREE') AS gateway,
        COALESCE(p.environment, 'sandbox') AS environment,
        p.amount,
        o.subtotal,
        o.shipping_fee,
        o.tax_amount,
        o.discount_amount,
        COALESCE(p.currency, 'INR') AS currency,
        COALESCE(p.cf_order_id, o.cf_order_id) AS cf_order_id,
        p.cf_payment_id,
        p.transaction_ref,
        p.bank_reference,
        p.masked_payment_detail,
        p.payment_completion_time,
        p.created_at,
        p.updated_at,
        p.error_details,
        COALESCE(p.customer_id, o.customer_id, u.id, 'GUEST') AS customer_id,
        COALESCE(u.full_name, o.customer_name, 'Guest Customer') AS customer_name,
        COALESCE(u.email, o.customer_email, '—') AS customer_email,
        COALESCE(u.phone, o.customer_phone, '—') AS customer_phone,
        COALESCE(o.shipping_recipient, o.customer_name, 'Guest Customer') AS recipient_name,
        COALESCE(o.shipping_phone, o.customer_phone, '—') AS shipping_phone,
        COALESCE(o.shipping_city, '—') AS city,
        COALESCE(o.shipping_state, '—') AS state,
        COALESCE(o.shipping_postal_code, '—') AS postal_code,
        COALESCE(o.shipping_line1, '—') AS line1,
        o.shipping_line2 AS line2
      FROM payments p
      LEFT JOIN orders o ON o.id = p.order_id
      LEFT JOIN users u ON u.id = COALESCE(p.customer_id, o.customer_id)
      WHERE p.id = $1 OR p.order_id = $1 OR p.cf_payment_id = $1 OR p.cf_order_id = $1 OR p.transaction_ref = $1
      ORDER BY p.created_at DESC
      LIMIT 1;`,
    [key],
  );

  let r = paymentRes.rows[0] || null;

  // 2. Fallback for standalone orders without a payments row (including synthetic pay-* ids)
  if (!r) {
    const orderIdKey = key.startsWith("pay-") ? key.slice(4) : key;
    const orderRes = await adminQuery<any>(
      `SELECT
          'pay-' || o.id AS payment_id,
          COALESCE(o.transaction_reference, 'ORD-' || o.order_number) AS display_payment_id,
          o.id AS order_id,
          o.order_number,
          o.order_status,
          o.created_at AS order_created_at,
          o.payment_status,
          o.payment_method,
          o.payment_method AS payment_method_type,
          CASE WHEN o.payment_method = 'COD' THEN 'OFFLINE_COD' ELSE 'CASHFREE' END AS gateway,
          'sandbox' AS environment,
          o.total_amount AS amount,
          o.subtotal,
          o.shipping_fee,
          o.tax_amount,
          o.discount_amount,
          'INR' AS currency,
          o.cf_order_id,
          NULL AS cf_payment_id,
          o.transaction_reference AS transaction_ref,
          NULL AS bank_reference,
          NULL AS masked_payment_detail,
          NULL AS payment_completion_time,
          o.created_at,
          o.updated_at,
          NULL AS error_details,
          COALESCE(o.customer_id, u.id, 'GUEST') AS customer_id,
          COALESCE(u.full_name, o.customer_name, 'Guest Customer') AS customer_name,
          COALESCE(u.email, o.customer_email, '—') AS customer_email,
          COALESCE(u.phone, o.customer_phone, '—') AS customer_phone,
          o.shipping_recipient AS recipient_name,
          o.shipping_phone,
          o.shipping_city AS city,
          o.shipping_state AS state,
          o.shipping_postal_code AS postal_code,
          o.shipping_line1 AS line1,
          o.shipping_line2 AS line2
        FROM orders o
        LEFT JOIN users u ON u.id = o.customer_id
        WHERE o.id = $1 OR o.order_number = $1 OR o.cf_order_id = $1 OR o.transaction_reference = $1
        LIMIT 1;`,
      [orderIdKey],
    );
    r = orderRes.rows[0] || null;
  }

  if (!r) return null;

  // Load order items for this single order
  let items: AdminPaymentDetailItem["items"] = [];
  if (r.order_id) {
    try {
      const itemsRes = await adminQuery<any>(
        `SELECT id, order_id, product_name, variant_name, sku, pack_size, quantity, unit_price, line_total
         FROM order_items
         WHERE order_id = $1
         ORDER BY id ASC;`,
        [r.order_id],
      );
      items = (itemsRes.rows || []).map((oi: any) => ({
        id: oi.id,
        productName: oi.product_name,
        variantName: oi.variant_name,
        sku: oi.sku,
        packSize: oi.pack_size,
        quantity: Number(oi.quantity || 0),
        unitPrice: Number(oi.unit_price || 0),
        lineTotal: Number(oi.line_total || 0),
      }));
    } catch {
      items = [];
    }
  }

  const isTest = String(r.environment || "sandbox").toLowerCase() !== "production";
  const match: AdminPaymentDetailItem = {
    id: r.payment_id,
    paymentId: r.display_payment_id || r.cf_payment_id || r.transaction_ref || r.payment_id,
    orderId: r.order_id,
    orderNumber: r.order_number,
    orderStatus: r.order_status,
    orderCreatedAt: r.order_created_at
      ? new Date(r.order_created_at).toISOString()
      : new Date().toISOString(),
    paymentStatus: r.payment_status,
    paymentMethod: r.payment_method,
    paymentMethodType: r.payment_method_type,
    gateway: r.gateway
      ? String(r.gateway).toUpperCase() === "CASHFREE"
        ? "Cashfree"
        : r.gateway
      : "Cashfree",
    environment: isTest ? "sandbox" : "production",
    isTest,
    amount: Number(r.amount) || 0,
    subtotal: Number(r.subtotal) || 0,
    shippingFee: Number(r.shipping_fee) || 0,
    taxAmount: Number(r.tax_amount) || 0,
    discountAmount: Number(r.discount_amount) || 0,
    currency: r.currency || "INR",
    cfOrderId: r.cf_order_id || null,
    cfPaymentId: r.cf_payment_id || null,
    transactionRef: r.transaction_ref || null,
    bankReference: r.bank_reference || null,
    maskedPaymentDetail: r.masked_payment_detail || null,
    paymentCompletionTime: r.payment_completion_time
      ? new Date(r.payment_completion_time).toISOString()
      : null,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
    customer: {
      id: r.customer_id,
      fullName: r.customer_name,
      email: r.customer_email,
      phone: r.customer_phone,
    },
    recipientName: r.recipient_name,
    phone: r.shipping_phone,
    city: r.city,
    state: r.state,
    postalCode: r.postal_code,
    line1: r.line1,
    line2: r.line2 || null,
    items,
    errorDetails: r.error_details || null,
  };

  // Retrieve linked audit logs
  try {
    const auditRes = await adminQuery<any>(
      `SELECT id, action, actor_email AS actor, timestamp AS created_at, details
       FROM audit_logs
       WHERE entity_id = $1 OR entity_id = $2
       ORDER BY timestamp DESC
       LIMIT 20;`,
      [match.orderId, match.id],
    );

    match.auditHistory = (auditRes.rows || []).map((row) => ({
      id: row.id,
      action: row.action,
      actor: row.actor || "System",
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
      details: row.details,
    }));
  } catch {
    match.auditHistory = [];
  }

  return match;
}

export const recordSuccessfulPaymentCapture = capturePaymentWithRowLock;
