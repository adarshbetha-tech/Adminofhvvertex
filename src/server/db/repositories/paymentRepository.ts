import { randomUUID } from "node:crypto";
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
    environment: (row.environment || "sandbox").toLowerCase() === "production" ? "production" : "sandbox",
    paymentMethodType: row.payment_method_type || null,
    bankReference: row.bank_reference || null,
    paymentCompletionTime: row.payment_completion_time ? new Date(row.payment_completion_time).toISOString() : null,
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
): Promise<StoredPaymentRecord | null> {
  const res = await query<any>(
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
export async function upsertPaymentForReconcile(input: {
  id: string;
  orderId: string;
  customerId?: string | null;
  method: string;
  amount: number;
  status: StoredPaymentRecord["status"];
  transactionRef?: string | null;
  currency?: string;
  gatewayName?: string;
  environment?: string;
  errorDetails?: string | null;
}): Promise<StoredPaymentRecord> {
  const res = await query<any>(
    `INSERT INTO payments (
      id, order_id, customer_id, method, amount, status, transaction_ref,
      currency, gateway_name, environment, error_details, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), NOW())
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      transaction_ref = COALESCE(EXCLUDED.transaction_ref, payments.transaction_ref),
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
): Promise<StoredPaymentRecord | null> {
  const res = await query<any>(
    "SELECT * FROM payments WHERE order_id = $1 AND status = 'PAID' ORDER BY created_at DESC LIMIT 1;",
    [orderId],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapPaymentRow(res.rows[0]);
}

/**
 * Calculates the total successfully paid amount for an order.
 */
export async function getTotalPaidAmountForOrder(orderId: string): Promise<number> {
  const res = await query<any>(
    "SELECT COALESCE(SUM(amount), 0) AS total_paid FROM payments WHERE order_id = $1 AND status = 'PAID';",
    [orderId],
  );
  return Number(res.rows[0]?.total_paid || 0);
}

/**
 * Captures payment atomically using PostgreSQL row-level locks (FOR UPDATE)
 * on both the payments and orders tables within a transaction.
 * Prevents concurrent verify and webhook race conditions, double captures,
 * duplicate emails, and protects already PAID orders from being downgraded.
 */
export async function capturePaymentWithRowLock(params: {
  paymentId: string;
  orderId: string;
  cfPaymentId: string;
  transactionRef?: string | null | undefined;
  gatewayResponse?: any;
  gatewayAmount?: number | undefined;
  amount?: number | undefined;
  environment?: "sandbox" | "production" | undefined;
  paymentMethodType?: string | null | undefined;
  bankReference?: string | null | undefined;
  paymentCompletionTime?: string | null | undefined;
  maskedPaymentDetail?: string | null | undefined;
  customerId?: string | null | undefined;
}): Promise<{
  success: boolean;
  alreadyPaid: boolean;
  amountMismatch: boolean;
  error?: string;
  paymentRecord?: StoredPaymentRecord;
}> {
  return withTransaction(async (client) => {
    // 1. Lock payment attempt row FOR UPDATE
    const payRes = await client.query<any>(
      "SELECT * FROM payments WHERE id = $1 FOR UPDATE;",
      [params.paymentId],
    );

    if (payRes.rowCount === 0 || !payRes.rows[0]) {
      return { success: false, alreadyPaid: false, amountMismatch: false, error: "Payment not found" };
    }

    const paymentRow = payRes.rows[0];

    // 2. Lock order row FOR UPDATE
    const orderRes = await client.query<any>(
      "SELECT id, order_status, payment_status, total_amount, order_number, customer_id, customer_email, coupon_code, discount_amount FROM orders WHERE id = $1 FOR UPDATE;",
      [params.orderId],
    );

    if (orderRes.rowCount === 0 || !orderRes.rows[0]) {
      return { success: false, alreadyPaid: false, amountMismatch: false, error: "Order not found" };
    }

    const orderRow = orderRes.rows[0];

    // 3. Idempotency guard: If payment attempt or order is already marked PAID, return without re-processing
    if (paymentRow.status === "PAID" || orderRow.payment_status === "PAID") {
      return {
        success: true,
        alreadyPaid: true,
        amountMismatch: false,
        paymentRecord: mapPaymentRow(paymentRow),
      };
    }

    // 4. Amount mismatch / underpayment validation under row lock against the ORDER's final total
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const expectedOrderTotal = round2(Number(orderRow.total_amount ?? paymentRow.amount ?? 0));
    const resolvedGatewayAmount =
      typeof params.gatewayAmount === "number"
        ? round2(params.gatewayAmount)
        : typeof params.amount === "number"
          ? round2(params.amount)
          : 0;

    if (
      !Number.isFinite(expectedOrderTotal) ||
      expectedOrderTotal <= 0 ||
      !Number.isFinite(resolvedGatewayAmount) ||
      resolvedGatewayAmount <= 0 ||
      resolvedGatewayAmount < expectedOrderTotal - 0.01 ||
      Math.abs(resolvedGatewayAmount - expectedOrderTotal) > 0.01
    ) {
      const mismatchMsg = `Payment amount mismatch: gateway paid INR ${resolvedGatewayAmount}, expected order total INR ${expectedOrderTotal}`;
      // Mark this specific payment attempt as FAILED, and flag order for review without marking PAID
      await client.query(
        `UPDATE payments SET
          status = 'FAILED',
          error_details = $1,
          gateway_response = $2,
          updated_at = NOW()
         WHERE id = $3;`,
        [
          mismatchMsg,
          params.gatewayResponse ? JSON.stringify(params.gatewayResponse) : null,
          params.paymentId,
        ],
      );

      await client.query(
        `UPDATE orders SET
          payment_status = CASE WHEN payment_status = 'PAID' THEN 'PAID' ELSE 'FAILED' END,
          admin_notes = COALESCE(admin_notes, '') || $1,
          updated_at = NOW()
         WHERE id = $2;`,
        [`\n[REVIEW REQUIRED] ${mismatchMsg}`, params.orderId],
      );

      return {
        success: false,
        alreadyPaid: false,
        amountMismatch: true,
        error: "Payment amount mismatch detected. Order flagged for review and not marked PAID.",
      };
    }

    // 5. Update payment to PAID
    const resolvedCustomerId = params.customerId || orderRow.customer_id || paymentRow.customer_id || null;
    const resolvedEnv = params.environment || paymentRow.environment || "sandbox";

    const updatedPayRes = await client.query<any>(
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
        updated_at = NOW()
       WHERE id = $10
       RETURNING *;`,
      [
        params.cfPaymentId,
        params.transactionRef || params.cfPaymentId,
        params.gatewayResponse ? JSON.stringify(params.gatewayResponse) : null,
        resolvedEnv,
        params.paymentMethodType || null,
        params.bankReference || null,
        params.paymentCompletionTime ? new Date(params.paymentCompletionTime) : null,
        params.maskedPaymentDetail || null,
        resolvedCustomerId,
        params.paymentId,
      ],
    );

    // 6. Update order to PAID
    await client.query(
      `UPDATE orders SET
        payment_status = 'PAID',
        transaction_reference = $1,
        admin_notes = COALESCE(admin_notes, '') || $2,
        updated_at = NOW()
       WHERE id = $3;`,
      [
        params.transactionRef || params.cfPaymentId,
        `\nVerified via Cashfree PG (Payment ID: ${params.cfPaymentId})`,
        params.orderId,
      ],
    );

    // 7. Atomic Coupon Redemption Recording
    if (orderRow.coupon_code) {
      const cleanCouponCode = String(orderRow.coupon_code).trim().toUpperCase();
      const coupRow = await client.query<any>(
        "SELECT id, code, times_used, total_uses_limit FROM coupons WHERE UPPER(code) = $1 LIMIT 1;",
        [cleanCouponCode],
      );
      if (coupRow.rowCount && coupRow.rowCount > 0) {
        const coupon = coupRow.rows[0];
        // Idempotency check: verify this order hasn't already redeemed this coupon
        const existingRed = await client.query(
          "SELECT id FROM coupon_redemptions WHERE coupon_id = $1 AND order_id = $2 LIMIT 1;",
          [coupon.id, params.orderId],
        );
        if (existingRed.rowCount === 0) {
          const redId = `red_${Date.now()}_${randomUUID().slice(0, 8)}`;
          const discountAmt = Number(orderRow.discount_amount || 0);
          const custEmail = orderRow.customer_email || "customer@vertex.in";
          const custId = resolvedCustomerId || null;

          await client.query(
            `INSERT INTO coupon_redemptions (
              id, coupon_id, coupon_code, customer_id, customer_email, order_id,
              discount_amount, redemption_date, redemption_status, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), 'COMPLETED', NOW());`,
            [redId, coupon.id, coupon.code, custId, custEmail, params.orderId, discountAmt],
          );

          await client.query(
            "UPDATE coupons SET times_used = times_used + 1, updated_at = NOW() WHERE id = $1;",
            [coupon.id],
          );

          await client.query(
            `INSERT INTO coupon_usages (id, coupon_id, order_id, customer_id, customer_email, discount_applied, used_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW())
             ON CONFLICT (id) DO NOTHING;`,
            [redId, coupon.id, params.orderId, custId, custEmail, discountAmt],
          ).catch(() => {});
        }
      }
    }

    return {
      success: true,
      alreadyPaid: false,
      amountMismatch: false,
      paymentRecord: mapPaymentRow(updatedPayRes.rows[0]),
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
export async function listAdminPayments(
  params: AdminPaymentFilterParams = {},
): Promise<{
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
      orderCreatedAt: r.order_created_at ? new Date(r.order_created_at).toISOString() : new Date().toISOString(),
      paymentStatus: r.payment_status,
      paymentMethod: r.payment_method,
      paymentMethodType: r.payment_method_type,
      gateway: r.gateway ? (String(r.gateway).toUpperCase() === "CASHFREE" ? "Cashfree" : r.gateway) : "Cashfree",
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
      paymentCompletionTime: r.payment_completion_time ? new Date(r.payment_completion_time).toISOString() : null,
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
    orderCreatedAt: r.order_created_at ? new Date(r.order_created_at).toISOString() : new Date().toISOString(),
    paymentStatus: r.payment_status,
    paymentMethod: r.payment_method,
    paymentMethodType: r.payment_method_type,
    gateway: r.gateway ? (String(r.gateway).toUpperCase() === "CASHFREE" ? "Cashfree" : r.gateway) : "Cashfree",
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
    paymentCompletionTime: r.payment_completion_time ? new Date(r.payment_completion_time).toISOString() : null,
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
      [match.orderId, match.id]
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
