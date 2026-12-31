import { randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { adminQuery, normalizeAdminPagination, query, withTransaction } from "../index";
import type { OrderLineItem, StoredOrder, OrderStatusUpdates } from "../../ordersApi";
import { releaseStockForOrder, confirmDeductionForOrder } from "./inventoryRepository";
import { releaseCouponRedemptionForOrderTx } from "./couponRepository";
import { isOneRupeeCategory } from "../../../lib/pricing";

export interface CreateOrderDbInput {
  id?: string | undefined;
  orderNumber?: string | undefined;
  customerId?: string | undefined;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  company?: string | undefined;
  gstin?: string | undefined;
  shippingAddress: {
    recipientName?: string | undefined;
    line1: string;
    line2?: string | undefined;
    city: string;
    state: string;
    postalCode: string;
    phone?: string | undefined;
    country?: string | undefined;
  };
  items: Array<{
    productId?: string | undefined;
    productName: string;
    variantId?: string | undefined;
    variantName?: string | undefined;
    sku: string;
    packSize?: string | undefined;
    quantity: number;
    unitPrice: number;
  }>;
  couponCode?: string | undefined;
  shippingFee?: number | undefined;
  taxAmount?: number | undefined;
  discountAmount?: number | undefined;
  totalAmount?: number | undefined;
  paymentMethod?: string | undefined;
  transactionReference?: string | undefined;
  notes?: string | undefined;
  allowCustomSkuPrice?: boolean | undefined;
}

function normalizeOrderStatus(
  status?: string,
):
  | "PENDING"
  | "CONFIRMED"
  | "PROCESSING"
  | "SHIPPED"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED"
  | "REFUNDED" {
  const upper = (status || "").toUpperCase();
  if (upper === "CONFIRMED") return "CONFIRMED";
  if (upper === "PROCESSING") return "PROCESSING";
  if (upper === "SHIPPED") return "SHIPPED";
  if (upper === "OUT_FOR_DELIVERY" || upper === "OUT FOR DELIVERY" || upper === "DISPATCHED")
    return "OUT_FOR_DELIVERY";
  if (upper === "DELIVERED") return "DELIVERED";
  if (upper === "CANCELLED" || upper === "CANCELED") return "CANCELLED";
  if (upper === "REFUNDED") return "REFUNDED";
  return "PENDING";
}

function normalizePaymentStatus(
  status?: string,
): "PENDING" | "PAID" | "FAILED" | "EXPIRED" | "REFUNDED" | "CANCELLED" {
  const upper = (status || "").toUpperCase();
  if (upper === "PAID" || upper === "CAPTURED" || upper === "SUCCESS" || upper === "SETTLED")
    return "PAID";
  if (upper === "FAILED") return "FAILED";
  if (upper === "EXPIRED") return "EXPIRED";
  if (upper === "REFUNDED") return "REFUNDED";
  if (upper === "CANCELLED") return "CANCELLED";
  return "PENDING";
}

export function mapOrderRow(row: any, items: OrderLineItem[]): StoredOrder {
  const subtotal = Number(row.subtotal || 0);
  const shippingFee = Number(row.shipping_fee || 0);
  const taxAmount = Number(row.tax_amount || 0);
  const discountAmount = Number(row.discount_amount || 0);
  const totalAmount = Number(row.total_amount || 0);
  const createdAtIso = row.created_at
    ? new Date(row.created_at).toISOString()
    : new Date().toISOString();
  const orderStatus = String(row.order_status || "PENDING");
  const paymentStatus = String(row.payment_status || "PENDING");

  const shippingAddress = {
    recipientName: row.shipping_recipient || row.customer_name || "",
    fullName: row.shipping_recipient || row.customer_name || "",
    company: row.company || undefined,
    addressLine1: row.shipping_line1 || "",
    line1: row.shipping_line1 || "",
    addressLine2: row.shipping_line2 || undefined,
    line2: row.shipping_line2 || undefined,
    city: row.shipping_city || "",
    state: row.shipping_state || "",
    postalCode: row.shipping_postal_code || "",
    phone: row.shipping_phone || row.customer_phone || "",
    country: row.shipping_country || "India",
  };

  return {
    id: String(row.id),
    orderNumber: String(row.order_number),
    createdAt: createdAtIso,
    date: createdAtIso,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
    customerId: row.customer_id ? String(row.customer_id) : undefined,
    userId: row.customer_id ? String(row.customer_id) : undefined,
    customerName: String(row.customer_name),
    name: String(row.customer_name),
    customerEmail: String(row.customer_email),
    email: String(row.customer_email),
    customerPhone: String(row.customer_phone),
    phone: String(row.customer_phone),
    company: row.company ? String(row.company) : undefined,
    gstin: row.gstin ? String(row.gstin) : undefined,
    shippingAddress,
    shippingRecipient: shippingAddress.recipientName,
    shippingPhone: shippingAddress.phone,
    shippingLine1: shippingAddress.line1,
    shippingLine2: shippingAddress.line2,
    shippingCity: shippingAddress.city,
    shippingState: shippingAddress.state,
    shippingPostalCode: shippingAddress.postalCode,
    shippingCountry: shippingAddress.country,
    items,
    lines: items as unknown as Record<string, unknown>[],
    subtotal,
    shippingFee,
    shippingAmount: shippingFee,
    shipping: shippingFee,
    taxAmount,
    taxTotal: taxAmount,
    discountAmount,
    discount: discountAmount,
    couponCode: row.coupon_code ? String(row.coupon_code) : undefined,
    coupon: row.coupon_code ? String(row.coupon_code) : undefined,
    totalAmount,
    total: totalAmount,
    paymentMethod: String(row.payment_method || "UPI"),
    payment: String(row.payment_method || "UPI"),
    paymentStatus,
    transactionReference: row.transaction_reference ? String(row.transaction_reference) : undefined,
    orderStatus,
    status: orderStatus,
    carrier: row.carrier ? String(row.carrier) : undefined,
    trackingNumber: row.tracking_number ? String(row.tracking_number) : undefined,
    tracking: row.tracking_number ? String(row.tracking_number) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    adminNotes: row.admin_notes ? String(row.admin_notes) : undefined,
    deliveredAt: row.delivered_at ? new Date(row.delivered_at).toISOString() : undefined,
    cancellationReason: row.cancellation_reason ? String(row.cancellation_reason) : undefined,
  };
}

function mapItemRow(row: any): OrderLineItem {
  const unitPrice = Number(row.unit_price || 0);
  const qty = Number(row.quantity || 1);
  const lineTotal = Number(row.line_total || unitPrice * qty);

  return {
    id: String(row.id),
    orderId: String(row.order_id),
    productId: row.product_id ? String(row.product_id) : undefined,
    productName: String(row.product_name),
    name: String(row.product_name),
    sku: String(row.sku),
    variantId: row.variant_id ? String(row.variant_id) : undefined,
    variantName: row.variant_name ? String(row.variant_name) : undefined,
    packSize: String(row.pack_size || "Pack of 100"),
    variant: String(row.pack_size || "Pack of 100"),
    quantity: qty,
    unitPrice,
    price: unitPrice,
    lineTotal,
    total: lineTotal,
  };
}

class OrderValidationAbortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderValidationAbortError";
  }
}

/**
 * Creates customer order and order items inside a single atomic database transaction.
 */
export async function createOrderInDb(input: CreateOrderDbInput): Promise<{
  success: boolean;
  order?: StoredOrder;
  error?: string;
}> {
  if (!input.customerName || !input.customerEmail || !input.customerPhone) {
    return { success: false, error: "Customer name, email and phone number are required." };
  }
  if (!input.items || input.items.length === 0) {
    return { success: false, error: "Order must contain at least one item." };
  }

  // Validate items and quantities
  for (const it of input.items) {
    if (!it.productName || !it.sku) {
      return { success: false, error: "Each order item must specify product name and SKU." };
    }
    if (!Number.isInteger(it.quantity) || it.quantity <= 0) {
      return {
        success: false,
        error: `Invalid quantity for item ${it.productName}: must be a positive integer.`,
      };
    }
    if (it.quantity > 1000) {
      return {
        success: false,
        error: `Quantity for item ${it.productName} exceeds maximum allowed limit of 1000 units.`,
      };
    }
    if (typeof it.unitPrice !== "number" || it.unitPrice < 0 || !Number.isFinite(it.unitPrice)) {
      return { success: false, error: `Invalid unit price for item ${it.productName}.` };
    }
  }

  const orderId = input.id || `ord_${Date.now()}_${randomUUID().slice(0, 6)}`;
  const orderNumber = input.orderNumber || `HV-${randomBytes(4).toString("hex").toUpperCase()}`;
  const now = new Date();

  try {
    return await withTransaction(async (client) => {
      // 1. Prevent duplicate order ID or orderNumber
      const dupCheck = await client.query(
        "SELECT id FROM orders WHERE id = $1 OR order_number = $2 LIMIT 1;",
        [orderId, orderNumber],
      );
      if (dupCheck.rowCount && dupCheck.rowCount > 0) {
        return {
          success: false,
          error: `Duplicate order: Order with reference ${orderNumber} already exists.`,
        };
      }

      // 2. Obtain authoritative catalog prices from PostgreSQL (never trust client-submitted prices)
      let subtotal = 0;
      const processedItems: Array<{
        id: string;
        productId: string | null;
        productName: string;
        variantId: string | null;
        variantName: string;
        sku: string;
        packSize: string;
        quantity: number;
        unitPrice: number;
        lineTotal: number;
      }> = [];

      for (const [idx, it] of input.items.entries()) {
        if (!Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 1000) {
          return {
            success: false,
            error: `Invalid quantity for item '${it.sku || it.productName}': must be an integer between 1 and 1000.`,
          };
        }
        let unitPrice = Math.round(it.unitPrice * 100) / 100;
        let variantId = it.variantId || null;
        let productId = it.productId || null;
        let productName = it.productName;
        let variantName = it.variantName || it.packSize || "Standard";
        let packSize = it.packSize || "1 Piece";

        // Query PostgreSQL catalog for authoritative pricing, MOQ and availability
        const catCheck = await client.query<any>(
          `SELECT v.id AS variant_id, v.product_id, v.name AS variant_name, v.price, v.pack_size,
                v.minimum_order_quantity,
                p.name AS product_name, p.slug AS product_slug, p.status AS product_status,
                c.slug AS category_slug, c.name AS category_name
         FROM product_variants v
         JOIN products p ON p.id = v.product_id
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE LOWER(v.sku) = LOWER($1) OR v.id = $1
         LIMIT 1;`,
          [it.sku.trim()],
        );

        if (catCheck.rowCount && catCheck.rowCount > 0) {
          const catItem = catCheck.rows[0];
          if (catItem.product_status === "INACTIVE" || catItem.product_status === "ARCHIVED") {
            return {
              success: false,
              error: `Product '${catItem.product_name}' is currently unavailable.`,
            };
          }

          const minOrderQty = Math.max(1, Number((catItem as any).minimum_order_quantity) || 1);
          if (it.quantity < minOrderQty) {
            return {
              success: false,
              error: `Minimum order quantity for '${catItem.product_name}' is ${minOrderQty} pcs.`,
            };
          }

          // Enforce authoritative catalog price from PostgreSQL - client price override rejected
          unitPrice =
            Number(catItem.price) > 0 ? Math.round(Number(catItem.price) * 100) / 100 : 1.0;
          variantId = catItem.variant_id;
          productId = catItem.product_id;
          productName = catItem.product_name;
          variantName = catItem.variant_name;
          packSize = "1 Piece";
        } else {
          if (!input.allowCustomSkuPrice) {
            return {
              success: false,
              error: `Unknown SKU '${it.sku}'. Only catalog SKUs or approved quotation conversions may be ordered.`,
            };
          }
          unitPrice = unitPrice > 0 ? unitPrice : 1.0;
        }

        const qty = it.quantity;
        const lineTotal = Math.round(qty * unitPrice * 100) / 100;
        subtotal += lineTotal;

        processedItems.push({
          id: `item_${orderId}_${idx + 1}`,
          productId,
          productName,
          variantId,
          variantName,
          sku: it.sku,
          packSize,
          quantity: qty,
          unitPrice,
          lineTotal,
        });
      }

      // 2b. Validate & lock multi-SKU inventory rows deterministically in variant_id ASC order
      const qtyByVariant = new Map<string, { sku: string; productName: string; qty: number }>();
      for (const it of processedItems) {
        if (!it.variantId) continue;
        const cur = qtyByVariant.get(it.variantId);
        if (cur) {
          cur.qty += it.quantity;
        } else {
          qtyByVariant.set(it.variantId, {
            sku: it.sku,
            productName: it.productName,
            qty: it.quantity,
          });
        }
      }
      const sortedVariantIds = Array.from(qtyByVariant.keys()).sort((a, b) => a.localeCompare(b));
      for (const vId of sortedVariantIds) {
        const reqItem = qtyByVariant.get(vId)!;
        const invRow = await client.query<any>(
          "SELECT quantity_available, quantity_reserved FROM inventory WHERE variant_id = $1 FOR UPDATE;",
          [vId],
        );
        if (!invRow.rowCount || invRow.rowCount === 0 || !invRow.rows[0]) {
          return {
            success: false,
            error: `Inventory unavailable for SKU '${reqItem.sku}' (${reqItem.productName}).`,
          };
        }
        const available = Number(invRow.rows[0].quantity_available) || 0;
        if (available < reqItem.qty) {
          return {
            success: false,
            error: `Insufficient stock for SKU '${reqItem.sku}' (${reqItem.productName}). Available: ${available} pcs, requested: ${reqItem.qty} pcs.`,
          };
        }
      }

      subtotal = Math.round(subtotal * 100) / 100;

      // 2. Validate customerId exists if provided
      let customerIdVal: string | null = input.customerId || null;
      if (customerIdVal) {
        const userCheck = await client.query("SELECT id FROM users WHERE id = $1 LIMIT 1;", [
          customerIdVal,
        ]);
        if (userCheck.rowCount === 0) {
          customerIdVal = null;
        }
      }

      // 2b. Authoritative server-side coupon validation (never trust client-sent discount/shipping/total)
      let resolvedCouponCode: string | null = null;
      let discountAmount = 0;
      let freeShippingCoupon = false;

      const { calculateOrderTotals } = await import("../../orderPricing");
      const baseTotals = calculateOrderTotals({ subtotal });

      if (input.couponCode && input.couponCode.trim()) {
        const { validateCouponForOrder } = await import("./couponRepository");
        const valRes = await validateCouponForOrder({
          code: input.couponCode.trim(),
          subtotal,
          customerEmail: input.customerEmail,
          customerId: customerIdVal || undefined,
          shippingFee: baseTotals.shippingFee,
          items: processedItems.map((pi) => ({
            productId: pi.productId || undefined,
            sku: pi.sku,
            unitPrice: pi.unitPrice,
            quantity: pi.quantity,
          })),
        });

        if (!valRes.valid) {
          return {
            success: false,
            error: valRes.error || `Coupon '${input.couponCode}' is invalid or ineligible.`,
          };
        }

        resolvedCouponCode = valRes.coupon?.code || input.couponCode.trim().toUpperCase();
        discountAmount = valRes.discountAmount;
        freeShippingCoupon = Boolean(valRes.freeShipping);
      }

      const {
        shippingFee,
        taxAmount,
        totalAmount,
        discountAmount: finalDiscount,
      } = calculateOrderTotals({
        subtotal,
        discountAmount,
        freeShippingCoupon,
      });
      discountAmount = finalDiscount;

      // 3. Insert order record
      const orderRes = await client.query<any>(
        `INSERT INTO orders (
        id, order_number, customer_id, customer_name, customer_email, customer_phone,
        company, gstin, order_status, payment_status,
        subtotal, shipping_fee, tax_amount, discount_amount, coupon_code, total_amount,
        payment_method, transaction_reference,
        shipping_recipient, shipping_phone, shipping_line1, shipping_line2,
        shipping_city, shipping_state, shipping_postal_code, shipping_country,
        notes, admin_notes, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16,
        $17, $18,
        $19, $20, $21, $22,
        $23, $24, $25, $26,
        $27, $28, $29, $30
      ) RETURNING *;`,
        [
          orderId,
          orderNumber,
          customerIdVal,
          input.customerName.trim(),
          input.customerEmail.toLowerCase().trim(),
          input.customerPhone.trim(),
          input.company || null,
          input.gstin || null,
          "PENDING",
          "PENDING",
          subtotal,
          shippingFee,
          taxAmount,
          discountAmount,
          resolvedCouponCode,
          totalAmount,
          input.paymentMethod || "UPI",
          input.transactionReference || null,
          input.shippingAddress?.recipientName || input.customerName,
          input.shippingAddress?.phone || input.customerPhone,
          input.shippingAddress?.line1 || "—",
          input.shippingAddress?.line2 || null,
          input.shippingAddress?.city || "—",
          input.shippingAddress?.state || "—",
          input.shippingAddress?.postalCode || "—",
          input.shippingAddress?.country || "India",
          input.notes || null,
          null,
          now,
          now,
        ],
      );

      const insertedOrderRow = orderRes.rows[0];

      // 4. Insert order line items
      const insertedItems: OrderLineItem[] = [];
      for (const it of processedItems) {
        const itemRes = await client.query<any>(
          `INSERT INTO order_items (
          id, order_id, product_id, product_name, variant_id, variant_name, sku,
          pack_size, quantity, unit_price, line_total, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING *;`,
          [
            it.id,
            orderId,
            it.productId,
            it.productName,
            it.variantId,
            it.variantName,
            it.sku,
            it.packSize,
            it.quantity,
            it.unitPrice,
            it.lineTotal,
            now,
          ],
        );
        insertedItems.push(mapItemRow(itemRes.rows[0]));
      }

      // 5. Concurrency-safe Stock Reservation in Inventory & Movement Audit Ledger (sorted by variant_id ASC)
      const reservationItems = [...processedItems]
        .filter((it) => Boolean(it.variantId))
        .sort((a, b) => String(a.variantId || "").localeCompare(String(b.variantId || "")));
      for (const it of reservationItems) {
        if (it.variantId) {
          const invTarget = await client.query<any>(
            "SELECT quantity_available, quantity_reserved FROM inventory WHERE variant_id = $1 FOR UPDATE;",
            [it.variantId],
          );
          if (!invTarget.rowCount || invTarget.rowCount === 0 || !invTarget.rows[0]) {
            throw new OrderValidationAbortError(
              `Inventory unavailable for SKU '${it.sku}' (${it.productName}).`,
            );
          }
          const avail = Number(invTarget.rows[0].quantity_available) || 0;
          if (avail < it.quantity) {
            throw new OrderValidationAbortError(
              `Insufficient stock for SKU '${it.sku}'. Available: ${avail}, requested: ${it.quantity}.`,
            );
          }

          const newAvail = avail - it.quantity;

          const updInvRes = await client.query(
            `UPDATE inventory
           SET quantity_available = quantity_available - $1,
               quantity_reserved = quantity_reserved + $1,
               updated_at = NOW()
           WHERE variant_id = $2
             AND quantity_available >= $1;`,
            [it.quantity, it.variantId],
          );
          if (!updInvRes.rowCount || updInvRes.rowCount !== 1) {
            throw new OrderValidationAbortError(
              `Insufficient stock for SKU '${it.sku}'. Unable to reserve ${it.quantity} pcs.`,
            );
          }

          const movId = `mov_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
          await client.query(
            `INSERT INTO stock_movements (
             id, variant_id, product_id, sku, movement_type, reference_type, reference_id,
             order_id, previous_quantity, new_quantity, delta, reason, actor_id, created_at
           ) VALUES ($1, $2, $3, $4, 'RESERVATION', 'ORDER', $5, $5, $6, $7, $8, $9, $10, NOW());`,
            [
              movId,
              it.variantId,
              it.productId,
              it.sku,
              orderId,
              avail,
              newAvail,
              -it.quantity,
              `Order ${orderNumber} stock reservation`,
              input.customerId || "SYSTEM",
            ],
          );
        }
      }

      const completedOrder = mapOrderRow(insertedOrderRow, insertedItems);
      return { success: true, order: completedOrder };
    });
  } catch (err: any) {
    if (err instanceof OrderValidationAbortError) {
      return { success: false, error: err.message };
    }
    throw err;
  }
}

/**
 * Fetch individual order details by ID or Order Number.
 * If customerIdOrEmail is specified, enforces strict customer ownership.
 */
export async function findOrderById(
  idOrNumber: string,
  customerIdOrEmail?: string,
): Promise<{ order?: StoredOrder; error?: string }> {
  const orderRes = await query<any>(
    "SELECT * FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1;",
    [idOrNumber],
  );

  if (orderRes.rowCount === 0 || !orderRes.rows[0]) {
    return { error: `Order ${idOrNumber} not found.` };
  }

  const row = orderRes.rows[0];

  // Enforce customer ownership check if customer context provided
  if (customerIdOrEmail) {
    const cleanAuth = customerIdOrEmail.toLowerCase().trim();
    const orderCustId = (row.customer_id || "").toLowerCase();
    const orderEmail = (row.customer_email || "").toLowerCase();

    if (orderCustId !== cleanAuth && orderEmail !== cleanAuth) {
      return { error: "Access denied: You do not have permission to view this order." };
    }
  }

  const itemsRes = await query<any>(
    "SELECT * FROM order_items WHERE order_id = $1 ORDER BY id ASC;",
    [row.id],
  );
  const items = itemsRes.rows.map(mapItemRow);

  return { order: mapOrderRow(row, items) };
}

async function fetchItemsByOrderIds(
  orderIds: string[],
  useAdminTimeout = false,
): Promise<Map<string, OrderLineItem[]>> {
  const itemsByOrder = new Map<string, OrderLineItem[]>();
  if (orderIds.length === 0) return itemsByOrder;

  const exec = useAdminTimeout ? adminQuery : query;
  const itemsRes = await exec<any>(
    `SELECT * FROM order_items WHERE order_id = ANY($1::varchar[]) ORDER BY id ASC;`,
    [orderIds],
  );

  for (const itRow of itemsRes.rows) {
    const it = mapItemRow(itRow);
    const orderId = it.orderId || "";
    if (!itemsByOrder.has(orderId)) {
      itemsByOrder.set(orderId, []);
    }
    itemsByOrder.get(orderId)!.push(it);
  }
  return itemsByOrder;
}

/**
 * Fetch all orders belonging to a specific customer.
 */
export async function findOrdersByCustomer(customerIdOrEmail: string): Promise<StoredOrder[]> {
  const cleanId = customerIdOrEmail.trim();
  const cleanEmail = customerIdOrEmail.toLowerCase().trim();

  const ordersRes = await query<any>(
    `SELECT * FROM orders
     WHERE customer_id = $1 OR LOWER(customer_email) = $2
     ORDER BY created_at DESC;`,
    [cleanId, cleanEmail],
  );

  if (ordersRes.rowCount === 0) {
    return [];
  }

  const orderIds = ordersRes.rows.map((r) => r.id);
  const itemsByOrder = await fetchItemsByOrderIds(orderIds, false);

  return ordersRes.rows.map((r) => mapOrderRow(r, itemsByOrder.get(r.id) || []));
}

/**
 * Batched order fetch for a page of customers in the Admin Customer Directory.
 * Avoids unbounded full-table order fetches and per-customer N+1 queries.
 */
export async function findOrdersForCustomersBatch(
  customerIds: string[],
  customerEmails: string[],
): Promise<StoredOrder[]> {
  const cleanIds = Array.from(new Set(customerIds.map((id) => id.trim()).filter(Boolean)));
  const cleanEmails = Array.from(
    new Set(customerEmails.map((email) => email.trim().toLowerCase()).filter(Boolean)),
  );
  if (cleanIds.length === 0 && cleanEmails.length === 0) {
    return [];
  }

  const ordersRes = await adminQuery<any>(
    `SELECT * FROM orders
     WHERE ($1::varchar[] IS NOT NULL AND cardinality($1::varchar[]) > 0 AND customer_id = ANY($1::varchar[]))
        OR ($2::varchar[] IS NOT NULL AND cardinality($2::varchar[]) > 0 AND LOWER(customer_email) = ANY($2::varchar[]))
     ORDER BY created_at DESC;`,
    [cleanIds, cleanEmails],
  );

  if (ordersRes.rowCount === 0) {
    return [];
  }

  const orderIds = ordersRes.rows.map((r) => r.id);
  const itemsByOrder = await fetchItemsByOrderIds(orderIds, true);
  return ordersRes.rows.map((r) => mapOrderRow(r, itemsByOrder.get(r.id) || []));
}

/**
 * Fetch paginated orders for administrator with search, status, payment, and date filtering.
 * Enforces server-side pagination (default limit 50, max 200) ordered by created_at DESC.
 */
export async function getAllOrdersAdmin(
  params: {
    search?: string | undefined;
    status?: string | undefined;
    paymentStatus?: string | undefined;
    dateRange?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{
  orders: StoredOrder[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  let whereClause = "WHERE 1=1";
  const queryParams: any[] = [];

  if (params.search && params.search.trim()) {
    const q = `%${params.search.trim().toLowerCase()}%`;
    queryParams.push(q);
    const idx = queryParams.length;
    whereClause += ` AND (LOWER(order_number) LIKE $${idx} OR LOWER(customer_name) LIKE $${idx} OR LOWER(customer_email) LIKE $${idx})`;
  }

  if (params.status && params.status !== "ALL" && params.status !== "all") {
    const normalized = normalizeOrderStatus(params.status);
    queryParams.push(normalized);
    whereClause += ` AND order_status = $${queryParams.length}`;
  }

  if (params.paymentStatus && params.paymentStatus !== "ALL" && params.paymentStatus !== "all") {
    const normalizedPay = normalizePaymentStatus(params.paymentStatus);
    queryParams.push(normalizedPay);
    whereClause += ` AND UPPER(COALESCE(payment_status, 'PENDING')) = $${queryParams.length}`;
  }

  if (params.dateRange && params.dateRange !== "all") {
    if (params.dateRange === "today") {
      whereClause += ` AND created_at >= date_trunc('day', NOW())`;
    } else if (params.dateRange === "week") {
      whereClause += ` AND created_at >= NOW() - INTERVAL '7 days'`;
    } else if (params.dateRange === "month") {
      whereClause += ` AND created_at >= NOW() - INTERVAL '30 days'`;
    }
  }

  // Count total matching orders
  const countRes = await adminQuery<{ count: string }>(
    `SELECT COUNT(*) AS count FROM orders ${whereClause};`,
    queryParams,
  );
  const total = parseInt(countRes.rows[0]?.count || "0", 10);

  // Enforce server-side pagination bounds (default 50, max 200)
  const { page, limit, offset } = normalizeAdminPagination({
    page: params.page,
    limit: params.limit,
  });
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const limitParamIdx = queryParams.length + 1;
  const offsetParamIdx = queryParams.length + 2;

  const ordersRes = await adminQuery<any>(
    `SELECT * FROM orders ${whereClause} ORDER BY created_at DESC LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx};`,
    [...queryParams, limit, offset],
  );

  if (ordersRes.rowCount === 0) {
    return { orders: [], total, page, limit, totalPages };
  }

  const orderIds = ordersRes.rows.map((r) => r.id);
  const itemsByOrder = await fetchItemsByOrderIds(orderIds, true);

  const orders = ordersRes.rows.map((r) => mapOrderRow(r, itemsByOrder.get(r.id) || []));
  return { orders, total, page, limit, totalPages };
}

/**
 * Updates order status and administrative metadata according to domain business rules.
 */
export async function updateOrderStatusInDb(
  id: string,
  updates: OrderStatusUpdates,
  externalClient?: PoolClient,
): Promise<{ success: boolean; order?: StoredOrder; error?: string }> {
  const execute = async (
    client: PoolClient,
  ): Promise<{ success: boolean; order?: StoredOrder; error?: string }> => {
    // 1. Acquire FOR UPDATE lock on the order row before inspecting or mutating state
    const lockRes = await client.query<any>(
      "SELECT * FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
      [id],
    );
    if (lockRes.rowCount === 0 || !lockRes.rows[0]) {
      return { success: false, error: `Order ${id} not found.` };
    }

    const lockedOrderRow = lockRes.rows[0];
    const itemsRes = await client.query<any>(
      "SELECT * FROM order_items WHERE order_id = $1 ORDER BY id ASC;",
      [lockedOrderRow.id],
    );
    const existing = mapOrderRow(lockedOrderRow, (itemsRes.rows || []).map(mapItemRow));

    let nextStatus = existing.orderStatus;
    if (updates.orderStatus || updates.status) {
      let candidate = normalizeOrderStatus(updates.orderStatus || updates.status);
      if (candidate === "OUT_FOR_DELIVERY") {
        candidate = "SHIPPED";
      }
      if (candidate === "REFUNDED") {
        return {
          success: false,
          error: "Invalid orderStatus 'REFUNDED': use paymentStatus or refund workflow instead.",
        };
      }

      // Preserve explicit friendly messages for cancelling shipped/delivered orders
      if (candidate === "CANCELLED") {
        if (existing.orderStatus === "SHIPPED") {
          return { success: false, error: "Cannot cancel order: Order has already been shipped." };
        }
        if (existing.orderStatus === "DELIVERED") {
          return {
            success: false,
            error: "Cannot cancel order: Order has already been delivered.",
          };
        }
      }

      // Enforce monotonic order status transitions (CANCELLED and DELIVERED are terminal)
      const ALLOWED_ORDER_STATUS_TRANSITIONS: Record<string, readonly string[]> = {
        PENDING: ["PENDING", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED"],
        CONFIRMED: ["CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED"],
        PROCESSING: ["PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED"],
        SHIPPED: ["SHIPPED", "DELIVERED"],
        DELIVERED: ["DELIVERED"],
        CANCELLED: ["CANCELLED"],
      };
      const allowedNext = ALLOWED_ORDER_STATUS_TRANSITIONS[existing.orderStatus] || [
        existing.orderStatus,
      ];
      if (!allowedNext.includes(candidate)) {
        return {
          success: false,
          error: `Invalid order status transition from '${existing.orderStatus}' to '${candidate}'.`,
        };
      }
      nextStatus = candidate;
    }

    let nextPaymentStatus = existing.paymentStatus;
    const existingPayUpper = String(existing.paymentStatus || "").toUpperCase();
    // F-04: Derive payment state strictly from persisted DB row — never trust caller-supplied paymentStatus
    // to bypass refund processing when cancelling a PAID order.
    if (
      nextStatus === "CANCELLED" &&
      existing.orderStatus !== "CANCELLED" &&
      existingPayUpper === "PAID"
    ) {
      const requestedPayUpper = updates.paymentStatus
        ? normalizePaymentStatus(updates.paymentStatus)
        : null;
      // F-04: Fail CLOSED by default — only explicit trusted internal refund-completion callers may pass _allowManualPaymentStatus: true.
      const allowRefundedCancel =
        requestedPayUpper === "REFUNDED" && (updates as any)._allowManualPaymentStatus === true;
      if (!allowRefundedCancel) {
        return {
          success: false,
          error:
            "Cannot cancel PAID order without refund processing; order payment_status is already PAID.",
        };
      }
    }
    if (updates.paymentStatus) {
      const candidatePay = normalizePaymentStatus(updates.paymentStatus);
      const lockedPayUpper = String(existing.paymentStatus || "").toUpperCase();
      // F-04: Default closed (=== true) so omitted flags never grant manual PAID/REFUNDED overrides.
      const allowManualPaymentStatus = (updates as any)._allowManualPaymentStatus === true;
      const isOnlineOrder = /cashfree|upi|card|netbanking|online/i.test(
        String(existing.paymentMethod || ""),
      );

      if (
        !allowManualPaymentStatus &&
        isOnlineOrder &&
        candidatePay !== lockedPayUpper &&
        (candidatePay === "PAID" || candidatePay === "REFUNDED")
      ) {
        return {
          success: false,
          error:
            "Cannot manually set paymentStatus to PAID or REFUNDED on an online order. Use payment reconciliation or the refund workflow.",
        };
      }

      if (lockedPayUpper === "REFUNDED") {
        nextPaymentStatus = "REFUNDED";
      } else if (lockedPayUpper === "PAID") {
        if (candidatePay === "PAID" || candidatePay === "REFUNDED") {
          nextPaymentStatus = candidatePay;
        } else if (nextStatus === "CANCELLED" && candidatePay === "CANCELLED") {
          return {
            success: false,
            error:
              "Cannot cancel PAID order without refund processing; order payment_status is already PAID.",
          };
        } else {
          // Never downgrade PAID payment_status to PENDING/FAILED/EXPIRED/CANCELLED
          nextPaymentStatus = "PAID";
        }
      } else {
        nextPaymentStatus = candidatePay;
      }
    }

    const carrier = updates.carrier !== undefined ? updates.carrier : existing.carrier;
    const tracking =
      updates.trackingNumber !== undefined
        ? updates.trackingNumber
        : updates.tracking !== undefined
          ? updates.tracking
          : existing.trackingNumber;
    const adminNotes =
      updates.adminNotes !== undefined
        ? updates.adminNotes
        : updates.notes !== undefined
          ? updates.notes
          : existing.adminNotes;
    const paymentMethod =
      updates.paymentMethod !== undefined ? updates.paymentMethod : existing.paymentMethod;
    const transactionRef =
      updates.transactionReference !== undefined
        ? updates.transactionReference
        : existing.transactionReference;
    const deliveredAt =
      nextStatus === "DELIVERED" && !existing.deliveredAt
        ? new Date()
        : existing.deliveredAt
          ? new Date(existing.deliveredAt)
          : null;

    // 2. Execute inventory side effects strictly AFTER holding orders FOR UPDATE lock
    if (nextStatus === "CANCELLED" && existing.orderStatus !== "CANCELLED") {
      await releaseStockForOrder(
        client,
        existing.id,
        updates.cancellationReason || "Order cancellation requested",
      );
      await releaseCouponRedemptionForOrderTx(client, existing.id);
    }

    if (nextStatus === "DELIVERED" && existing.orderStatus !== "DELIVERED") {
      await confirmDeductionForOrder(client, existing.id);
    }

    const res = await client.query<any>(
      `UPDATE orders SET
        order_status = $1,
        payment_status = $2,
        carrier = $3,
        tracking_number = $4,
        admin_notes = $5,
        delivered_at = $6,
        payment_method = $7,
        transaction_reference = $8,
        updated_at = NOW()
       WHERE id = $9
       RETURNING *;`,
      [
        nextStatus,
        nextPaymentStatus,
        carrier || null,
        tracking || null,
        adminNotes || null,
        deliveredAt,
        paymentMethod || null,
        transactionRef || null,
        existing.id,
      ],
    );

    const updatedOrder = mapOrderRow(res.rows[0], existing.items);

    // Record audit log for order status change
    import("./auditLogRepository")
      .then(({ recordAuditLog }) => {
        recordAuditLog({
          action: nextStatus === "CANCELLED" ? "ORDER_CANCELLED" : "ORDER_STATUS_UPDATE",
          entityType: "ORDER",
          entityId: existing.id,
          actorEmail: (updates as any)._actorEmail || "admin@system",
          details: {
            orderNumber: existing.orderNumber,
            previousStatus: existing.orderStatus,
            newStatus: nextStatus,
            cancellationReason: updates.cancellationReason,
          },
        }).catch(() => {});
      })
      .catch(() => {});

    return { success: true, order: updatedOrder };
  };

  return externalClient ? execute(externalClient) : withTransaction(execute);
}

/**
 * Seed historical orders from data/orders.json into PostgreSQL if the orders table is empty.
 */
export async function seedOrdersIfEmpty(fallbackOrders: StoredOrder[]): Promise<number> {
  const countRes = await query<{ count: string }>("SELECT COUNT(*) AS count FROM orders;");
  const count = parseInt(countRes.rows[0]?.count || "0", 10);
  if (count > 0 || !fallbackOrders || fallbackOrders.length === 0) {
    return 0;
  }

  let seeded = 0;
  for (const o of fallbackOrders) {
    try {
      const items = (o.items || []).map((it) => ({
        productId: it.productId,
        productName: it.productName || it.name || "Fastener Product",
        variantId: it.variantId,
        variantName: it.variantName || it.variant,
        sku: it.sku || `SKU-${randomBytes(3).toString("hex").toUpperCase()}`,
        packSize: it.packSize || it.variant || "Pack of 100",
        quantity: it.quantity || 1,
        unitPrice: it.unitPrice ?? it.price ?? 0,
      }));

      await createOrderInDb({
        id: o.id,
        orderNumber: o.orderNumber,
        customerId: o.customerId || o.userId,
        customerName: o.customerName || o.name || "Customer",
        customerEmail: o.customerEmail || o.email || "customer@vertex.in",
        customerPhone: o.customerPhone || o.phone || "+91 98765 00000",
        company: o.company,
        gstin: o.gstin,
        shippingAddress: {
          recipientName:
            o.shippingRecipient || o.shippingAddress?.recipientName || o.customerName || "Customer",
          line1:
            o.shippingLine1 ||
            o.shippingAddress?.line1 ||
            o.shippingAddress?.addressLine1 ||
            "Industrial Area",
          line2: o.shippingLine2 || o.shippingAddress?.line2,
          city: o.shippingCity || o.shippingAddress?.city || "Bangalore",
          state: o.shippingState || o.shippingAddress?.state || "Karnataka",
          postalCode: o.shippingPostalCode || o.shippingAddress?.postalCode || "560058",
          phone: o.shippingPhone || o.shippingAddress?.phone || o.customerPhone,
          country: o.shippingCountry || o.shippingAddress?.country || "India",
        },
        items:
          items.length > 0
            ? items
            : [
                {
                  productName: "Stainless Steel Fastener",
                  sku: "SS304-GENERIC",
                  quantity: 1,
                  unitPrice: o.totalAmount || o.total || 500,
                },
              ],
        paymentMethod: o.paymentMethod || o.payment || "UPI",
        transactionReference: o.transactionReference,
        notes: o.notes || o.adminNotes,
      });
      seeded++;
    } catch (err: any) {
      console.warn(`[OrderRepo Seed Warning] Could not seed order ${o.orderNumber}:`, err.message);
    }
  }

  return seeded;
}

export interface DashboardStatsAdmin {
  revenue: {
    totalRevenue: number;
    paidRevenue: number;
    pendingRevenue: number;
  };
  orders: {
    total: number;
    pending: number;
    confirmed: number;
    processing: number;
    shipped: number;
    outForDelivery: number;
    delivered: number;
    cancelled: number;
    refunded: number;
  };
  payments: {
    total: number;
    successful: number;
    pending: number;
    failed: number;
    refunded: number;
  };
  customers: {
    total: number;
    recent: Array<{
      id: string;
      name: string;
      email: string;
      phone: string;
      role: string;
      status: string;
      createdAt: string;
    }>;
  };
  products: {
    total: number;
    lowStock: number;
    outOfStock: number;
  };
  recentOrders: StoredOrder[];
  recentTransactions: any[];
  salesAnalytics: Array<{
    date: string;
    revenue: number;
    orderCount: number;
  }>;
  bestSellingProducts: Array<{
    productName: string;
    sku: string;
    totalQuantity: number;
    totalSales: number;
  }>;
}

/**
 * Authoritative live dashboard statistics from PostgreSQL.
 */
export async function getDashboardStatsAdmin(): Promise<DashboardStatsAdmin> {
  // 1. Orders and Revenue Aggregation
  let totalRevenue = 0;
  let paidRevenue = 0;
  let pendingRevenue = 0;
  let ordersCount = {
    total: 0,
    pending: 0,
    confirmed: 0,
    processing: 0,
    shipped: 0,
    outForDelivery: 0,
    delivered: 0,
    cancelled: 0,
    refunded: 0,
  };

  try {
    const ordAggRes = await adminQuery<any>(`
      SELECT
        COUNT(*) AS total_orders,
        COALESCE(SUM(CASE WHEN payment_status = 'PAID' AND order_status <> 'CANCELLED' THEN total_amount ELSE 0 END), 0) AS paid_revenue,
        COALESCE(SUM(CASE WHEN payment_status = 'PENDING' AND order_status <> 'CANCELLED' THEN total_amount ELSE 0 END), 0) AS pending_revenue,
        COALESCE(SUM(CASE WHEN order_status <> 'CANCELLED' THEN total_amount ELSE 0 END), 0) AS total_revenue,
        COUNT(CASE WHEN order_status = 'PENDING' THEN 1 END) AS pending_count,
        COUNT(CASE WHEN order_status = 'CONFIRMED' THEN 1 END) AS confirmed_count,
        COUNT(CASE WHEN order_status = 'PROCESSING' THEN 1 END) AS processing_count,
        COUNT(CASE WHEN order_status = 'SHIPPED' THEN 1 END) AS shipped_count,
        COUNT(CASE WHEN order_status = 'OUT_FOR_DELIVERY' THEN 1 END) AS out_for_delivery_count,
        COUNT(CASE WHEN order_status = 'DELIVERED' THEN 1 END) AS delivered_count,
        COUNT(CASE WHEN order_status = 'CANCELLED' THEN 1 END) AS cancelled_count,
        COUNT(CASE WHEN order_status = 'REFUNDED' THEN 1 END) AS refunded_count
      FROM orders;
    `);

    if (ordAggRes.rows.length > 0) {
      const row = ordAggRes.rows[0];
      paidRevenue = Number(row.paid_revenue || 0);
      pendingRevenue = Number(row.pending_revenue || 0);
      totalRevenue = Number(row.total_revenue || 0);
      ordersCount = {
        total: Number(row.total_orders || 0),
        pending: Number(row.pending_count || 0),
        confirmed: Number(row.confirmed_count || 0),
        processing: Number(row.processing_count || 0),
        shipped: Number(row.shipped_count || 0),
        outForDelivery: Number(row.out_for_delivery_count || 0),
        delivered: Number(row.delivered_count || 0),
        cancelled: Number(row.cancelled_count || 0),
        refunded: Number(row.refunded_count || 0),
      };
    }
  } catch (err: any) {
    console.warn("[OrderRepo] Failed to fetch order aggregates for dashboard:", err.message);
  }

  // 2. Payments Aggregation
  let paymentStats = {
    total: 0,
    successful: 0,
    pending: 0,
    failed: 0,
    refunded: 0,
  };

  try {
    const payAggRes = await adminQuery<any>(`
      SELECT
        COUNT(*) AS total_payments,
        COUNT(CASE WHEN status = 'PAID' OR status = 'SUCCESS' THEN 1 END) AS successful_count,
        COUNT(CASE WHEN status = 'PENDING' THEN 1 END) AS pending_count,
        COUNT(CASE WHEN status = 'FAILED' OR status = 'USER_DROPPED' THEN 1 END) AS failed_count,
        COUNT(CASE WHEN status = 'REFUNDED' THEN 1 END) AS refunded_count
      FROM payments;
    `);

    if (payAggRes.rows.length > 0) {
      const pRow = payAggRes.rows[0];
      paymentStats = {
        total: Number(pRow.total_payments || 0),
        successful: Number(pRow.successful_count || 0),
        pending: Number(pRow.pending_count || 0),
        failed: Number(pRow.failed_count || 0),
        refunded: Number(pRow.refunded_count || 0),
      };
    }
  } catch (err: any) {
    console.warn("[OrderRepo] Failed to fetch payment aggregates for dashboard:", err.message);
  }

  // 3. Customers Count & Recent Registrations
  let totalCustomers = 0;
  let recentCustomers: any[] = [];

  try {
    const custCountRes = await adminQuery<any>(
      "SELECT COUNT(*) AS total FROM users WHERE UPPER(role) IN ('CUSTOMER', 'B2B');",
    );
    totalCustomers = Number(custCountRes.rows[0]?.total || 0);

    const recentCustRes = await adminQuery<any>(`
      SELECT id, full_name, email, phone, role, status, created_at
      FROM users
      WHERE UPPER(role) IN ('CUSTOMER', 'B2B')
      ORDER BY created_at DESC
      LIMIT 5;
    `);
    recentCustomers = recentCustRes.rows.map((r) => ({
      id: r.id,
      name: String(r.full_name || ""),
      email: r.email,
      phone: r.phone || "—",
      role: r.role,
      status: r.status,
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    }));
  } catch (err: any) {
    console.warn("[OrderRepo] Failed to fetch customer statistics:", err.message);
  }

  // 4. Products & Inventory Counts
  let totalProducts = 0;
  let lowStockProducts = 0;
  let outOfStockProducts = 0;

  try {
    const prodRes = await adminQuery<any>(`
      SELECT
        COUNT(DISTINCT p.id) AS total_products,
        COUNT(DISTINCT CASE WHEN i.quantity_available = 0 THEN p.id END) AS out_of_stock_count,
        COUNT(DISTINCT CASE WHEN i.quantity_available > 0 AND i.quantity_available <= COALESCE(i.reorder_threshold, 10) THEN p.id END) AS low_stock_count
      FROM products p
      LEFT JOIN product_variants v ON v.product_id = p.id
      LEFT JOIN inventory i ON i.variant_id = v.id
      WHERE p.status != 'ARCHIVED';
    `);

    if (prodRes.rows.length > 0) {
      totalProducts = Number(prodRes.rows[0].total_products || 0);
      outOfStockProducts = Number(prodRes.rows[0].out_of_stock_count || 0);
      lowStockProducts = Number(prodRes.rows[0].low_stock_count || 0);
    }
  } catch (err: any) {
    console.warn("[OrderRepo] Failed to fetch product inventory stats:", err.message);
  }

  // 5. Recent Orders (Last 10)
  let recentOrders: StoredOrder[] = [];
  try {
    const recentRes = await getAllOrdersAdmin({ limit: 10 });
    recentOrders = recentRes.orders;
  } catch (err: any) {
    console.warn("[OrderRepo] Failed to fetch recent orders:", err.message);
  }

  // 6. Recent Payment Transactions (Last 10)
  let recentTransactions: any[] = [];
  try {
    const txRes = await adminQuery<any>(`
      SELECT p.*, o.order_number, o.customer_name, o.customer_email
      FROM payments p
      LEFT JOIN orders o ON o.id = p.order_id
      ORDER BY p.created_at DESC
      LIMIT 10;
    `);
    recentTransactions = txRes.rows.map((r) => ({
      id: r.id,
      paymentId: r.cf_payment_id || r.id,
      orderId: r.order_id,
      orderNumber: r.order_number || r.order_id,
      cfOrderId: r.cf_order_id,
      amount: Number(r.amount || 0),
      currency: r.currency || "INR",
      status: r.status,
      paymentMethod: r.payment_method_type || r.method || "UPI",
      bankReference: r.bank_reference || r.transaction_ref,
      customerName: r.customer_name || "Valued Customer",
      customerEmail: r.customer_email || "customer@vertex.in",
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    }));
  } catch (err: any) {
    console.warn("[OrderRepo] Failed to fetch recent transactions:", err.message);
  }

  // 7. Sales Analytics (Last 30 Days Daily Buckets)
  let salesAnalytics: Array<{ date: string; revenue: number; orderCount: number }> = [];
  try {
    const analyticsRes = await adminQuery<any>(`
      SELECT
        TO_CHAR(created_at, 'YYYY-MM-DD') AS date_key,
        COUNT(*) AS order_count,
        COALESCE(SUM(total_amount), 0) AS day_revenue
      FROM orders
      WHERE created_at >= NOW() - INTERVAL '30 days'
        AND order_status != 'CANCELLED'
      GROUP BY date_key
      ORDER BY date_key ASC;
    `);

    salesAnalytics = analyticsRes.rows.map((r) => ({
      date: r.date_key,
      revenue: Number(r.day_revenue || 0),
      orderCount: Number(r.order_count || 0),
    }));
  } catch (err: any) {
    console.warn("[OrderRepo] Failed to fetch sales analytics:", err.message);
  }

  // 8. Top / Best-Selling Products
  let bestSellingProducts: Array<{
    productName: string;
    sku: string;
    totalQuantity: number;
    totalSales: number;
  }> = [];
  try {
    const bestRes = await adminQuery<any>(`
      SELECT
        product_name,
        sku,
        SUM(quantity) AS total_qty,
        SUM(line_total) AS total_sales
      FROM order_items
      GROUP BY product_name, sku
      ORDER BY total_qty DESC
      LIMIT 5;
    `);

    bestSellingProducts = bestRes.rows.map((r) => ({
      productName: r.product_name,
      sku: r.sku,
      totalQuantity: Number(r.total_qty || 0),
      totalSales: Number(r.total_sales || 0),
    }));
  } catch (err: any) {
    console.warn("[OrderRepo] Failed to fetch best-selling products:", err.message);
  }

  return {
    revenue: {
      totalRevenue,
      paidRevenue,
      pendingRevenue,
    },
    orders: ordersCount,
    payments: paymentStats,
    customers: {
      total: totalCustomers,
      recent: recentCustomers,
    },
    products: {
      total: totalProducts,
      lowStock: lowStockProducts,
      outOfStock: outOfStockProducts,
    },
    recentOrders,
    recentTransactions,
    salesAnalytics,
    bestSellingProducts,
  };
}
