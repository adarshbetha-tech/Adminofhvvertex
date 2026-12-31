import { query, withTransaction } from "../index";
import { randomInt, randomUUID } from "node:crypto";
import { createOrderInDb } from "./orderRepository";
import { sendRfqConfirmationEmail, sendQuotationNotificationEmail } from "../../email/emailService";

export type RfqStatus =
  | "NEW"
  | "UNDER_REVIEW"
  | "QUOTATION_SENT"
  | "ACCEPTED"
  | "REJECTED"
  | "CLOSED"
  | "CONVERTED_TO_ORDER";

export interface RfqAttachment {
  id?: string | undefined;
  fileName: string;
  fileUrl: string;
  fileType?: string | undefined;
  fileSize?: number | undefined;
}

export interface StoredRfqAttachment {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  storagePath?: string | undefined;
  storageBackend?: "r2" | "database" | "local" | undefined;
  dataUrl?: string | undefined;
  createdAt: string;
}

export interface StoredQuoteRequest {
  id: string;
  rfqNumber: string;
  customerId?: string | undefined;
  companyName: string;
  contactPerson: string;
  contactName: string;
  email: string;
  phone: string;
  deliveryLocation?: string | undefined;
  productId?: string | undefined;
  productName: string;
  productDetails?: string | undefined;
  technicalSpecs?: string | undefined;
  quantity: number;
  targetPrice?: string | undefined;
  attachments: RfqAttachment[];
  quotedPrice?: number | undefined;
  quotedQuantity?: number | undefined;
  shippingFee: number;
  taxAmount: number;
  quotedAmount?: number | undefined;
  validityDate?: string | undefined;
  currency: string;
  status: RfqStatus;
  deliveryDateRequested?: string | undefined;
  notes?: string | undefined;
  adminNotes?: string | undefined;
  orderId?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface CreateQuoteInput {
  customerId?: string | undefined;
  companyName?: string | undefined;
  contactPerson?: string | undefined;
  customerName?: string | undefined;
  email: string;
  phone: string;
  deliveryLocation?: string | undefined;
  productId?: string | undefined;
  productName: string;
  productDetails?: string | undefined;
  technicalSpecs?: string | undefined;
  quantity: number;
  targetPrice?: string | undefined;
  deliveryDateRequested?: string | undefined;
  attachments?: RfqAttachment[] | undefined;
  notes?: string | undefined;
}

export interface QuotationHistoryItem {
  id: string;
  quoteRequestId: string;
  rfqNumber: string;
  quotedBy?: string | undefined;
  quotedByEmail?: string | undefined;
  quotedPrice: number;
  quotedQuantity: number;
  shippingFee: number;
  taxAmount: number;
  totalAmount: number;
  validityDate?: string | undefined;
  adminNotes?: string | undefined;
  customerResponse: "PENDING" | "ACCEPTED" | "REJECTED";
  responseNotes?: string | undefined;
  createdAt: string;
}

export interface RfqDashboardMetrics {
  totalInquiries: number;
  newInquiries: number;
  underReview: number;
  quotationsSent: number;
  accepted: number;
  rejected: number;
  closed: number;
  totalQuotedValue: number;
}

function normalizeStatus(s?: string): RfqStatus {
  const upper = (s || "NEW")
    .toUpperCase()
    .replace(/[\s-]+/g, "_")
    .trim();
  if (upper === "SUBMITTED" || upper === "PENDING" || upper === "NEW") return "NEW";
  if (upper === "UNDER_REVIEW") return "UNDER_REVIEW";
  if (upper === "QUOTED" || upper === "QUOTATION_SENT" || upper === "PROPOSAL_SENT")
    return "QUOTATION_SENT";
  if (upper === "ACCEPTED") return "ACCEPTED";
  if (upper === "REJECTED") return "REJECTED";
  if (upper === "CLOSED" || upper === "EXPIRED") return "CLOSED";
  if (upper === "CONVERTED_TO_ORDER") return "CONVERTED_TO_ORDER";
  return "NEW";
}

function parseAttachments(val: any): RfqAttachment[] {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return [];
    }
  }
  return [];
}

function mapQuoteRow(r: any): StoredQuoteRequest {
  const quotedPrice = r.quoted_price != null ? Number(r.quoted_price) : undefined;
  const quotedAmount = r.quoted_amount != null ? Number(r.quoted_amount) : undefined;
  const status = normalizeStatus(r.status);
  const contactName = r.contact_person || r.company_name || "Customer";

  return {
    id: r.id,
    rfqNumber: r.rfq_number,
    customerId: r.customer_id || undefined,
    companyName: r.company_name || "HV VERTEX Client",
    contactPerson: contactName,
    contactName,
    email: r.email,
    phone: r.phone,
    deliveryLocation: r.delivery_location || undefined,
    productId: r.product_id || undefined,
    productName: r.product_name,
    productDetails: r.product_details || undefined,
    technicalSpecs: r.technical_specs || r.product_details || undefined,
    quantity: Number(r.quantity || 1),
    targetPrice: r.target_price || undefined,
    attachments: parseAttachments(r.attachments),
    quotedPrice,
    quotedQuantity: r.quoted_quantity != null ? Number(r.quoted_quantity) : Number(r.quantity || 1),
    shippingFee: Number(r.shipping_fee || 0),
    taxAmount: Number(r.tax_amount || 0),
    quotedAmount:
      quotedAmount ??
      (quotedPrice
        ? Math.round(
            (quotedPrice * Number(r.quantity || 1) +
              Number(r.shipping_fee || 0) +
              Number(r.tax_amount || 0)) *
              100,
          ) / 100
        : undefined),
    validityDate: r.validity_date ? new Date(r.validity_date).toISOString() : undefined,
    currency: r.currency || "INR",
    status,
    deliveryDateRequested: r.delivery_date_requested || undefined,
    notes: r.notes || undefined,
    adminNotes: r.admin_notes || undefined,
    orderId: r.order_id || undefined,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

function mapHistoryRow(r: any): QuotationHistoryItem {
  return {
    id: r.id,
    quoteRequestId: r.quote_request_id,
    rfqNumber: r.rfq_number,
    quotedBy: r.quoted_by || undefined,
    quotedByEmail: r.quoted_by_email || undefined,
    quotedPrice: Number(r.quoted_price || 0),
    quotedQuantity: Number(r.quoted_quantity || 1),
    shippingFee: Number(r.shipping_fee || 0),
    taxAmount: Number(r.tax_amount || 0),
    totalAmount: Number(r.total_amount || 0),
    validityDate: r.validity_date ? new Date(r.validity_date).toISOString() : undefined,
    adminNotes: r.admin_notes || undefined,
    customerResponse: (r.customer_response || "PENDING").toUpperCase() as any,
    responseNotes: r.response_notes || undefined,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
  };
}

/**
 * Creates a new customer RFQ with automatic unique RFQ ID generation.
 * Saves directly into PostgreSQL and dispatches email confirmation.
 */
export async function createQuoteRequest(input: CreateQuoteInput): Promise<StoredQuoteRequest> {
  const email = (input.email || "").trim().toLowerCase();
  const phone = (input.phone || "").trim();
  const productName = (input.productName || "").trim();
  const contactPerson = (input.contactPerson || input.customerName || "Customer").trim();

  if (!email || !phone || !productName) {
    throw new Error(
      "Customer email, mobile phone number, and product name are required for RFQ submission.",
    );
  }

  const id = `rfq_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const rfqNumber = `RFQ-${new Date().getFullYear()}-${randomInt(100000, 1000000)}`;
  const now = new Date();
  const quantity = Math.max(1, Number(input.quantity || 1));
  const technicalSpecs = (input.technicalSpecs || input.productDetails || "").trim() || null;
  const attachments = Array.isArray(input.attachments) ? input.attachments : [];

  // Link customer ID if user registered with this email
  let customerId: string | null = input.customerId || null;
  if (!customerId) {
    const userRes = await query<{ id: string }>(
      "SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1;",
      [email],
    );
    if (userRes.rowCount && userRes.rowCount > 0 && userRes.rows[0]) {
      customerId = userRes.rows[0].id;
    }
  }

  const res = await query<any>(
    `INSERT INTO quote_requests (
      id, rfq_number, customer_id, company_name, contact_person, email, phone,
      delivery_location, product_id, product_name, product_details, technical_specs,
      quantity, target_price, attachments, status,
      delivery_date_requested, notes, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11, $12,
      $13, $14, $15, 'NEW',
      $16, $17, $18, $19
    ) RETURNING *;`,
    [
      id,
      rfqNumber,
      customerId,
      (input.companyName || "").trim() || "HV VERTEX Client",
      contactPerson,
      email,
      phone,
      input.deliveryLocation?.trim() || null,
      input.productId?.trim() || null,
      productName,
      technicalSpecs,
      technicalSpecs,
      quantity,
      input.targetPrice?.trim() || null,
      JSON.stringify(attachments),
      input.deliveryDateRequested?.trim() || null,
      input.notes?.trim() || null,
      now,
      now,
    ],
  );

  const quote = mapQuoteRow(res.rows[0]);

  // Dispatch customer confirmation email asynchronously
  sendRfqConfirmationEmail({
    to: email,
    customerName: contactPerson,
    rfqNumber,
    productName,
    quantity,
  }).catch(() => {});

  return quote;
}

/**
 * Lists RFQs with optional customer isolation or admin search and filtering.
 */
export async function listQuotes(
  params: {
    search?: string | undefined;
    status?: string | undefined;
    customerId?: string | undefined;
    customerEmail?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{ quotes: StoredQuoteRequest[]; total: number }> {
  let where = "WHERE 1=1";
  const values: any[] = [];

  // Customer isolation: if customerId or customerEmail is passed, restrict strictly to their records
  if (params.customerId || params.customerEmail) {
    values.push(params.customerId || null);
    values.push(params.customerEmail ? params.customerEmail.toLowerCase().trim() : null);
    where += ` AND (
      ($${values.length - 1}::varchar IS NOT NULL AND customer_id = $${values.length - 1}) OR
      ($${values.length}::varchar IS NOT NULL AND LOWER(email) = $${values.length})
    )`;
  }

  if (params.search && params.search.trim()) {
    values.push(`%${params.search.trim().toLowerCase()}%`);
    where += ` AND (
      LOWER(rfq_number) LIKE $${values.length} OR
      LOWER(company_name) LIKE $${values.length} OR
      LOWER(contact_person) LIKE $${values.length} OR
      LOWER(email) LIKE $${values.length} OR
      LOWER(product_name) LIKE $${values.length} OR
      LOWER(COALESCE(technical_specs, '')) LIKE $${values.length}
    )`;
  }

  if (params.status && params.status !== "all" && params.status !== "ALL") {
    values.push(normalizeStatus(params.status));
    where += ` AND status = $${values.length}`;
  }

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM quote_requests ${where};`,
    values,
  );
  const total = parseInt(countRes.rows[0]?.count || "0", 10);

  const rawLimit = Number(params.limit);
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.trunc(rawLimit)) : 50;
  const rawPage = Number(params.page);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.trunc(rawPage) : 1;
  const offset = (page - 1) * limit;

  const queryValues = [...values, limit, offset];
  const res = await query<any>(
    `SELECT * FROM quote_requests ${where} ORDER BY created_at DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
    queryValues,
  );

  return { quotes: res.rows.map(mapQuoteRow), total };
}

/**
 * Finds a single RFQ by ID or RFQ number, with optional customer ownership validation.
 */
export async function findQuoteById(
  id: string,
  customerEmailOrId?: string,
): Promise<StoredQuoteRequest | null> {
  const res = await query<any>(
    "SELECT * FROM quote_requests WHERE id = $1 OR rfq_number = $1 LIMIT 1;",
    [id.trim()],
  );
  if (res.rowCount === 0) return null;

  const quote = mapQuoteRow(res.rows[0]);

  if (customerEmailOrId) {
    const cleanAuth = customerEmailOrId.toLowerCase().trim();
    const isOwner =
      (quote.customerId && quote.customerId.toLowerCase() === cleanAuth) ||
      quote.email.toLowerCase() === cleanAuth;
    if (!isOwner) return null;
  }

  return quote;
}

/**
 * Updates quotation details, pricing, status, and records quotation history.
 * If status is set to QUOTATION_SENT, dispatches the official proposal email to the customer.
 */
export async function updateQuote(
  id: string,
  updates: {
    quotedPrice?: number | undefined;
    quotedQuantity?: number | undefined;
    shippingFee?: number | undefined;
    taxAmount?: number | undefined;
    validityDate?: string | undefined;
    status?: string | undefined;
    adminNotes?: string | undefined;
    notes?: string | undefined;
  },
  actor?: { id?: string; email?: string } | undefined,
): Promise<StoredQuoteRequest | null> {
  const existing = await findQuoteById(id);
  if (!existing) return null;

  const quotedPrice =
    updates.quotedPrice !== undefined ? updates.quotedPrice : existing.quotedPrice;
  const quotedQuantity =
    updates.quotedQuantity !== undefined
      ? updates.quotedQuantity
      : existing.quotedQuantity || existing.quantity;
  const shippingFee =
    updates.shippingFee !== undefined ? updates.shippingFee : existing.shippingFee;
  const taxAmount = updates.taxAmount !== undefined ? updates.taxAmount : existing.taxAmount;
  const validityDate =
    updates.validityDate !== undefined
      ? updates.validityDate
        ? new Date(updates.validityDate)
        : null
      : existing.validityDate
        ? new Date(existing.validityDate)
        : null;

  let quotedAmount: number | undefined = undefined;
  if (quotedPrice && quotedPrice > 0) {
    quotedAmount = Math.round((quotedPrice * quotedQuantity + shippingFee + taxAmount) * 100) / 100;
  }

  const rawStatus = updates.status ? normalizeStatus(updates.status) : existing.status;
  const status =
    quotedPrice && quotedPrice > 0 && rawStatus === "NEW" ? "QUOTATION_SENT" : rawStatus;
  const adminNotes = updates.adminNotes !== undefined ? updates.adminNotes : existing.adminNotes;
  const notes = updates.notes !== undefined ? updates.notes : existing.notes;
  const now = new Date();

  return withTransaction(async (client) => {
    const res = await client.query<any>(
      `UPDATE quote_requests SET
        quoted_price = $1,
        quoted_quantity = $2,
        quoted_amount = $3,
        shipping_fee = $4,
        tax_amount = $5,
        validity_date = $6,
        status = $7,
        admin_notes = $8,
        notes = $9,
        updated_at = $10
      WHERE id = $11 RETURNING *;`,
      [
        quotedPrice || null,
        quotedQuantity,
        quotedAmount || null,
        shippingFee,
        taxAmount,
        validityDate,
        status,
        adminNotes || null,
        notes || null,
        now,
        existing.id,
      ],
    );

    const updated = mapQuoteRow(res.rows[0]);

    // Record in quotation_history if quotation pricing was issued or updated
    if (quotedPrice && quotedPrice > 0) {
      const historyId = `qhist_${Date.now()}_${randomUUID().slice(0, 8)}`;
      await client.query(
        `INSERT INTO quotation_history (
          id, quote_request_id, rfq_number, quoted_by, quoted_by_email,
          quoted_price, quoted_quantity, shipping_fee, tax_amount, total_amount,
          validity_date, admin_notes, customer_response, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'PENDING', $13);`,
        [
          historyId,
          existing.id,
          existing.rfqNumber,
          actor?.id || null,
          actor?.email || null,
          quotedPrice,
          quotedQuantity,
          shippingFee,
          taxAmount,
          quotedAmount || 0,
          validityDate,
          adminNotes || null,
          now,
        ],
      );

      // If status transitioned to QUOTATION_SENT, send email to customer
      if (status === "QUOTATION_SENT") {
        sendQuotationNotificationEmail({
          to: existing.email,
          customerName: existing.contactPerson,
          rfqNumber: existing.rfqNumber,
          productName: existing.productName,
          quantity: quotedQuantity,
          quotedPrice,
          shippingFee,
          taxAmount,
          totalAmount: quotedAmount || 0,
          validityDate: validityDate ? validityDate.toLocaleDateString("en-IN") : undefined,
          adminNotes: adminNotes || undefined,
        }).catch(() => {});
      }
    }

    return updated;
  });
}

/**
 * Customer action to accept or reject an issued quotation.
 */
export async function respondToQuote(
  id: string,
  response: "ACCEPTED" | "REJECTED",
  responseNotes?: string,
  customerEmailOrId?: string,
): Promise<{ success: boolean; quote?: StoredQuoteRequest; error?: string }> {
  const quote = await findQuoteById(id, customerEmailOrId);
  if (!quote) {
    return { success: false, error: "Quote request not found or unauthorized access." };
  }

  if (quote.status === "ACCEPTED" || quote.status === "CONVERTED_TO_ORDER") {
    return { success: false, error: "This quotation has already been accepted and processed." };
  }

  const nextStatus: RfqStatus = response === "ACCEPTED" ? "ACCEPTED" : "REJECTED";
  const now = new Date();

  await withTransaction(async (client) => {
    await client.query(
      "UPDATE quote_requests SET status = $1, notes = COALESCE(notes, '') || $2, updated_at = NOW() WHERE id = $3;",
      [
        nextStatus,
        responseNotes
          ? `\n[Customer ${response}]: ${responseNotes}`
          : `\n[Customer ${response}] on ${now.toLocaleString("en-IN")}`,
        quote.id,
      ],
    );

    // Update latest quotation history record
    await client.query(
      `UPDATE quotation_history
       SET customer_response = $1, response_notes = $2
       WHERE id = (
         SELECT id FROM quotation_history
         WHERE quote_request_id = $3
         ORDER BY created_at DESC LIMIT 1
       );`,
      [response, responseNotes || null, quote.id],
    );
  });

  const updated = await findQuoteById(quote.id);
  if (updated) {
    return { success: true, quote: updated };
  }
  return { success: true };
}

/**
 * Lists history of quotations issued for an RFQ.
 */
export async function listQuotationHistory(
  quoteRequestId: string,
): Promise<QuotationHistoryItem[]> {
  const res = await query<any>(
    "SELECT * FROM quotation_history WHERE quote_request_id = $1 OR rfq_number = $1 ORDER BY created_at DESC;",
    [quoteRequestId],
  );
  return res.rows.map(mapHistoryRow);
}

/**
 * Aggregates live KPI metrics for the Admin RFQ Dashboard.
 */
export async function getRfqDashboardMetrics(): Promise<RfqDashboardMetrics> {
  const res = await query<any>(`
    SELECT
      COUNT(*) AS total_inquiries,
      COUNT(CASE WHEN status = 'NEW' OR status = 'SUBMITTED' THEN 1 END) AS new_inquiries,
      COUNT(CASE WHEN status = 'UNDER_REVIEW' THEN 1 END) AS under_review,
      COUNT(CASE WHEN status = 'QUOTATION_SENT' OR status = 'QUOTED' THEN 1 END) AS quotations_sent,
      COUNT(CASE WHEN status = 'ACCEPTED' THEN 1 END) AS accepted,
      COUNT(CASE WHEN status = 'REJECTED' THEN 1 END) AS rejected,
      COUNT(CASE WHEN status = 'CLOSED' THEN 1 END) AS closed,
      COALESCE(SUM(CASE WHEN status = 'QUOTATION_SENT' OR status = 'ACCEPTED' OR status = 'CONVERTED_TO_ORDER' THEN quoted_amount ELSE 0 END), 0) AS total_quoted_value
    FROM quote_requests;
  `);

  const row = res.rows[0] || {};
  return {
    totalInquiries: parseInt(row.total_inquiries || "0", 10),
    newInquiries: parseInt(row.new_inquiries || "0", 10),
    underReview: parseInt(row.under_review || "0", 10),
    quotationsSent: parseInt(row.quotations_sent || "0", 10),
    accepted: parseInt(row.accepted || "0", 10),
    rejected: parseInt(row.rejected || "0", 10),
    closed: parseInt(row.closed || "0", 10),
    totalQuotedValue: Math.round(Number(row.total_quoted_value || 0) * 100) / 100,
  };
}

/**
 * Converts an approved quote directly into a customer order in PostgreSQL.
 */
export async function convertQuoteToOrder(
  quoteId: string,
  actor: { id: string; email: string },
): Promise<{ success: boolean; orderId?: string; orderNumber?: string; error?: string }> {
  const quote = await findQuoteById(quoteId);
  if (!quote) return { success: false, error: "Quote request not found." };
  if (quote.status === "CONVERTED_TO_ORDER" || quote.orderId) {
    return {
      success: false,
      error: "Quote has already been converted to an order.",
    };
  }
  if (!quote.quotedPrice || quote.quotedPrice <= 0) {
    return {
      success: false,
      error: "Cannot convert quote: No quoted unit price has been configured.",
    };
  }

  const orderResult = await createOrderInDb({
    customerId: quote.customerId,
    customerName: quote.contactPerson,
    customerEmail: quote.email,
    customerPhone: quote.phone,
    company: quote.companyName,
    shippingAddress: {
      recipientName: quote.contactPerson,
      line1: quote.deliveryLocation || quote.companyName,
      city: "Commercial Order",
      state: "Commercial Order",
      postalCode: "000000",
      phone: quote.phone,
    },
    items: [
      {
        productName: quote.productName,
        sku: `RFQ-${quote.rfqNumber}`,
        quantity: quote.quotedQuantity || quote.quantity,
        unitPrice: quote.quotedPrice,
        variantName: "Custom RFQ Bulk Pack",
        packSize: `${quote.quotedQuantity || quote.quantity} units bulk pack`,
      },
    ],
    allowCustomSkuPrice: true,
    shippingFee: quote.shippingFee,
    taxAmount: quote.taxAmount,
    totalAmount: quote.quotedAmount,
    notes: `Converted from Commercial Quotation ${quote.rfqNumber}. Customer note: ${quote.notes || "None"}`,
  });

  if (!orderResult.success || !orderResult.order) {
    return { success: false, error: orderResult.error || "Failed to create order from quotation." };
  }

  // Update quote status to CONVERTED_TO_ORDER
  await query(
    "UPDATE quote_requests SET status = 'CONVERTED_TO_ORDER', order_id = $1, updated_at = NOW() WHERE id = $2;",
    [orderResult.order.id, quote.id],
  );

  return {
    success: true,
    orderId: orderResult.order.id,
    orderNumber: orderResult.order.orderNumber,
  };
}

/**
 * Persists a validated RFQ attachment as a base64 Data URL in PostgreSQL store_settings
 * (matching product image Data URL storage) and returns the stored record with generated id.
 */
export async function saveRfqAttachment(input: {
  id?: string | undefined;
  fileName: string;
  fileType: string;
  fileSize: number;
  dataUrl: string;
}): Promise<StoredRfqAttachment> {
  const id = (input.id || "").trim() || `rfqatt_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const createdAt = new Date().toISOString();
  const payload: StoredRfqAttachment = {
    id,
    fileName: input.fileName,
    fileType: input.fileType,
    fileSize: input.fileSize,
    dataUrl: input.dataUrl,
    createdAt,
  };

  await query(
    `INSERT INTO store_settings (key, value, description, updated_by, updated_at)
     VALUES ($1, $2, 'RFQ customer engineering attachment (Data URL)', 'STORE_RFQ', NOW())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_at = NOW();`,
    [`rfq_attachment:${id}`, JSON.stringify(payload)],
  );

  return payload;
}

/**
 * Retrieves a stored RFQ attachment record by id.
 */
export async function findRfqAttachmentById(id: string): Promise<StoredRfqAttachment | null> {
  const res = await query<{ value: any }>(
    "SELECT value FROM store_settings WHERE key = $1 LIMIT 1;",
    [`rfq_attachment:${id}`],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  const val = res.rows[0].value;
  return (typeof val === "string" ? JSON.parse(val) : val) as StoredRfqAttachment;
}

/**
 * Lists metadata for stored RFQ attachments (without base64 payload bloat).
 */
export async function listRfqAttachments(
  limit: number = 50,
): Promise<Omit<StoredRfqAttachment, "dataUrl">[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 50)));
  const res = await query<{ key: string; value: any; updated_at: string }>(
    `SELECT key, value, updated_at
     FROM store_settings
     WHERE key LIKE 'rfq_attachment:%'
     ORDER BY updated_at DESC
     LIMIT $1;`,
    [safeLimit],
  );
  return res.rows.map((row) => {
    const val = (typeof row.value === "string" ? JSON.parse(row.value) : row.value) || {};
    const id = String(val.id || row.key.replace(/^rfq_attachment:/, ""));
    return {
      id,
      fileName: String(val.fileName || id),
      fileType: String(val.fileType || "application/octet-stream"),
      fileSize: Number(val.fileSize || 0),
      createdAt: String(val.createdAt || row.updated_at || new Date().toISOString()),
    };
  });
}
