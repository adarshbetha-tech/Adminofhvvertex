import { query, withTransaction } from "../index";
import * as orderRepo from "./orderRepository";
import { randomUUID } from "node:crypto";

export interface StoredShipment {
  id: string;
  orderId: string;
  orderNumber?: string | undefined;
  customerName?: string | undefined;
  customerEmail?: string | undefined;
  courierProvider: string;
  trackingNumber?: string | undefined;
  awbCode?: string | undefined;
  status:
    | "MANIFESTED"
    | "PICKED_UP"
    | "IN_TRANSIT"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "RTO"
    | "CANCELLED";
  shippingLabelUrl?: string | undefined;
  manifestId?: string | undefined;
  dispatchedAt?: string | undefined;
  estimatedDelivery?: string | undefined;
  deliveredAt?: string | undefined;
  notes?: string | undefined;
  isLiveCarrier: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateShipmentInput {
  orderId: string;
  courierProvider?: string | undefined;
  trackingNumber?: string | undefined;
  awbCode?: string | undefined;
  manifestId?: string | undefined;
  estimatedDelivery?: string | undefined;
  notes?: string | undefined;
  isLiveCarrier?: boolean | undefined;
}

function mapShipmentRow(r: any): StoredShipment {
  return {
    id: r.id,
    orderId: r.order_id,
    orderNumber: r.order_number || undefined,
    customerName: r.customer_name || undefined,
    customerEmail: r.customer_email || undefined,
    courierProvider: r.courier_provider || "Delhivery",
    trackingNumber: r.tracking_number || undefined,
    awbCode: r.awb_code || r.tracking_number || undefined,
    status: (r.status || "MANIFESTED").toUpperCase() as any,
    shippingLabelUrl: r.shipping_label_url || undefined,
    manifestId: r.manifest_id || undefined,
    dispatchedAt: r.dispatched_at ? new Date(r.dispatched_at).toISOString() : undefined,
    estimatedDelivery: r.estimated_delivery
      ? new Date(r.estimated_delivery).toISOString()
      : undefined,
    deliveredAt: r.delivered_at ? new Date(r.delivered_at).toISOString() : undefined,
    notes: r.notes || undefined,
    isLiveCarrier: Boolean(r.is_live_carrier),
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function listShipments(
  params: {
    search?: string | undefined;
    status?: string | undefined;
    courier?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{ shipments: StoredShipment[]; total: number }> {
  let where = "WHERE 1=1";
  const values: any[] = [];

  if (params.search && params.search.trim()) {
    values.push(`%${params.search.trim().toLowerCase()}%`);
    where += ` AND (LOWER(s.tracking_number) LIKE $${values.length} OR LOWER(s.awb_code) LIKE $${values.length} OR LOWER(o.order_number) LIKE $${values.length} OR LOWER(o.customer_name) LIKE $${values.length})`;
  }

  if (params.status && params.status !== "all" && params.status !== "ALL") {
    values.push(params.status.toUpperCase());
    where += ` AND s.status = $${values.length}`;
  }

  if (params.courier && params.courier !== "all") {
    values.push(`%${params.courier.toLowerCase()}%`);
    where += ` AND LOWER(s.courier_provider) LIKE $${values.length}`;
  }

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM shipments s LEFT JOIN orders o ON o.id = s.order_id ${where};`,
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
    `SELECT s.*, o.order_number, o.customer_name, o.customer_email
     FROM shipments s
     LEFT JOIN orders o ON o.id = s.order_id
     ${where}
     ORDER BY s.created_at DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
    queryValues,
  );

  return { shipments: res.rows.map(mapShipmentRow), total };
}

export async function findShipmentById(id: string): Promise<StoredShipment | null> {
  const res = await query<any>(
    `SELECT s.*, o.order_number, o.customer_name, o.customer_email
     FROM shipments s
     LEFT JOIN orders o ON o.id = s.order_id
     WHERE s.id = $1 OR s.tracking_number = $1 OR s.awb_code = $1
     LIMIT 1;`,
    [id],
  );
  if (res.rowCount === 0) return null;
  return mapShipmentRow(res.rows[0]);
}

export async function findShipmentsByOrderId(orderId: string): Promise<StoredShipment[]> {
  const res = await query<any>(
    `SELECT s.*, o.order_number, o.customer_name, o.customer_email
     FROM shipments s
     LEFT JOIN orders o ON o.id = s.order_id
     WHERE s.order_id = $1
     ORDER BY s.created_at DESC;`,
    [orderId],
  );
  return res.rows.map(mapShipmentRow);
}

export async function createShipment(input: CreateShipmentInput): Promise<StoredShipment> {
  const id = `shp_${Date.now()}_${randomUUID().slice(0, 6)}`;
  const courier = input.courierProvider || "Delhivery";
  const trackingNumber =
    input.trackingNumber ||
    `${courier.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-8)}`;
  const now = new Date();

  const res = await query<any>(
    `INSERT INTO shipments (
      id, order_id, courier_provider, tracking_number, awb_code, status,
      manifest_id, estimated_delivery, notes, is_live_carrier, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, 'MANIFESTED',
      $6, $7, $8, $9, $10, $11
    ) RETURNING *;`,
    [
      id,
      input.orderId,
      courier,
      trackingNumber,
      input.awbCode || trackingNumber,
      input.manifestId || null,
      input.estimatedDelivery ? new Date(input.estimatedDelivery) : null,
      input.notes || null,
      Boolean(input.isLiveCarrier),
      now,
      now,
    ],
  );

  // Also update order with tracking info
  await query(
    `UPDATE orders SET carrier = $1, tracking_number = $2, order_status = CASE WHEN order_status = 'PENDING' OR order_status = 'CONFIRMED' THEN 'PROCESSING' ELSE order_status END, updated_at = NOW() WHERE id = $3;`,
    [courier, trackingNumber, input.orderId],
  );

  return mapShipmentRow(res.rows[0]);
}

export async function updateShipmentStatus(
  id: string,
  status:
    | "MANIFESTED"
    | "PICKED_UP"
    | "IN_TRANSIT"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "RTO"
    | "CANCELLED",
  notes?: string,
): Promise<StoredShipment | null> {
  const now = new Date();
  const deliveredAt = status === "DELIVERED" ? now : null;
  const dispatchedAt = status === "IN_TRANSIT" || status === "PICKED_UP" ? now : null;

  return withTransaction(async (client) => {
    const res = await client.query<any>(
      `UPDATE shipments SET
        status = $1,
        notes = COALESCE($2, notes),
        dispatched_at = COALESCE(dispatched_at, $3),
        delivered_at = COALESCE($4, delivered_at),
        updated_at = $5
      WHERE id = $6 RETURNING *;`,
      [status, notes || null, dispatchedAt, deliveredAt, now, id],
    );

    if (res.rowCount === 0) return null;

    const shipment = res.rows[0];

    // Sync order status via orderRepo.updateOrderStatusInDb inside this transaction
    // so confirmDeductionForOrder runs on DELIVERED. Map OUT_FOR_DELIVERY to SHIPPED
    // to satisfy orders_order_status_check.
    const mappedOrderStatus =
      status === "DELIVERED"
        ? "DELIVERED"
        : status === "OUT_FOR_DELIVERY" || status === "IN_TRANSIT" || status === "PICKED_UP"
          ? "SHIPPED"
          : null;

    if (mappedOrderStatus) {
      await orderRepo.updateOrderStatusInDb(
        shipment.order_id,
        { orderStatus: mappedOrderStatus },
        client,
      );
    }

    return mapShipmentRow(shipment);
  });
}
