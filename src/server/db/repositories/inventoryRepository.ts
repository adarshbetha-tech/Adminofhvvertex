import { query, withTransaction } from "../index";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

export type StockMovementType =
  "STOCK_IN" | "STOCK_OUT" | "RESERVATION" | "RELEASE" | "ADJUSTMENT" | "RESTOCK";

export interface InventoryRecord {
  variantId: string;
  productId: string;
  productName: string;
  productSlug: string;
  variantName: string;
  sku: string;
  packSize: string;
  price: number;
  quantityAvailable: number;
  quantityReserved: number;
  totalStock: number;
  reorderThreshold: number;
  stockStatus: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";
  stockConversionStatus?: "NOT_AFFECTED" | "NEEDS_RECONCILIATION" | "VERIFIED";
  updatedAt: string;
}

export interface StockMovementRecord {
  id: string;
  variantId: string;
  productId?: string | null | undefined;
  productName?: string | undefined;
  sku: string;
  movementType: StockMovementType | string;
  referenceType?: string | undefined;
  referenceId?: string | null | undefined;
  orderId?: string | null | undefined;
  previousQuantity: number;
  newQuantity: number;
  delta: number;
  reason?: string | null | undefined;
  actorId?: string | null | undefined;
  actorEmail?: string | null | undefined;
  createdAt: string;
}

export interface InventoryFilterParams {
  search?: string | undefined;
  status?: "all" | "in_stock" | "low_stock" | "out_of_stock" | string | undefined;
  lowStockThreshold?: number | undefined;
  category?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface StockMovementFilterParams {
  search?: string | undefined;
  sku?: string | undefined;
  variantId?: string | undefined;
  movementType?: string | undefined;
  type?: string | undefined;
  orderId?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface AddStockInput {
  variantId?: string | undefined;
  sku?: string | undefined;
  quantity: number;
  reason: string;
  actorId?: string | undefined;
  actorEmail?: string | undefined;
}

export interface RemoveStockInput {
  variantId?: string | undefined;
  sku?: string | undefined;
  quantity: number;
  reason: string;
  actorId?: string | undefined;
  actorEmail?: string | undefined;
}

export interface AdjustStockInput {
  variantId?: string | undefined;
  sku?: string | undefined;
  newQuantity: number;
  reason: string;
  actorId?: string | undefined;
  actorEmail?: string | undefined;
}

function mapInventoryRow(row: any, customThreshold?: number): InventoryRecord {
  const available = Number(row.quantity_available) || 0;
  const reserved = Number(row.quantity_reserved) || 0;
  const totalStock = available + reserved;
  const threshold =
    customThreshold !== undefined ? customThreshold : Number(row.reorder_threshold) || 10;

  let stockStatus: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK" = "IN_STOCK";
  if (available <= 0) {
    stockStatus = "OUT_OF_STOCK";
  } else if (available <= threshold) {
    stockStatus = "LOW_STOCK";
  }

  return {
    variantId: row.variant_id || row.id,
    productId: row.product_id,
    productName: row.product_name,
    productSlug: row.product_slug,
    variantName: row.variant_name,
    sku: row.sku,
    packSize: row.pack_size || "Pack of 100",
    price: Number(row.price) || 0,
    quantityAvailable: available,
    quantityReserved: reserved,
    totalStock,
    reorderThreshold: threshold,
    stockStatus,
    ...(row.stock_conversion_status
      ? {
          stockConversionStatus: String(row.stock_conversion_status).toUpperCase() as
            "NOT_AFFECTED" | "NEEDS_RECONCILIATION" | "VERIFIED",
        }
      : {}),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

function mapMovementRow(row: any): StockMovementRecord {
  return {
    id: row.id,
    variantId: row.variant_id,
    productId: row.product_id ?? null,
    productName: row.product_name ?? undefined,
    sku: row.sku,
    movementType: row.movement_type || row.reference_type,
    referenceType: row.reference_type ?? undefined,
    referenceId: row.reference_id ?? null,
    orderId: row.order_id || row.reference_id || null,
    previousQuantity: Number(row.previous_quantity) || 0,
    newQuantity: Number(row.new_quantity) || 0,
    delta: Number(row.delta) || 0,
    reason: row.reason ?? null,
    actorId: row.actor_id ?? null,
    actorEmail: row.actor_email ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

// ----------------------------------------------------
// Inventory Query Operations
// ----------------------------------------------------

export async function getStockByVariantId(variantId: string): Promise<InventoryRecord | null> {
  const res = await query<any>(
    `SELECT i.*, v.product_id, v.name AS variant_name, v.sku, v.pack_size, v.price,
            p.name AS product_name, p.slug AS product_slug
     FROM inventory i
     JOIN product_variants v ON v.id = i.variant_id
     JOIN products p ON p.id = v.product_id
     WHERE i.variant_id = $1 LIMIT 1;`,
    [variantId],
  );
  if (res.rowCount === 0) return null;
  return mapInventoryRow(res.rows[0]);
}

export async function getStockBySku(sku: string): Promise<InventoryRecord | null> {
  const res = await query<any>(
    `SELECT i.*, v.product_id, v.name AS variant_name, v.sku, v.pack_size, v.price,
            p.name AS product_name, p.slug AS product_slug
     FROM inventory i
     JOIN product_variants v ON v.id = i.variant_id
     JOIN products p ON p.id = v.product_id
     WHERE LOWER(v.sku) = LOWER($1) LIMIT 1;`,
    [sku.trim()],
  );
  if (res.rowCount === 0) return null;
  return mapInventoryRow(res.rows[0]);
}

export async function getAllInventory(filters: InventoryFilterParams = {}): Promise<{
  inventory: InventoryRecord[];
  total: number;
  page: number;
  limit: number;
}> {
  const conditions: string[] = [];
  const params: any[] = [];
  let paramIdx = 1;

  if (filters.search) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push(
      `(LOWER(v.sku) LIKE $${paramIdx} OR LOWER(v.name) LIKE $${paramIdx} OR LOWER(p.name) LIKE $${paramIdx} OR LOWER(p.slug) LIKE $${paramIdx})`,
    );
    params.push(q);
    paramIdx++;
  }

  if (filters.category) {
    const cat = filters.category.trim().toLowerCase();
    conditions.push(
      `(LOWER(p.category_id) = $${paramIdx} OR EXISTS (
         SELECT 1 FROM categories c WHERE (c.id = p.category_id OR c.slug = p.category_id) AND (LOWER(c.slug) = $${paramIdx} OR LOWER(c.id) = $${paramIdx})
       ))`,
    );
    params.push(cat);
    paramIdx++;
  }

  const threshold =
    filters.lowStockThreshold !== undefined ? Number(filters.lowStockThreshold) : null;

  if (filters.status && filters.status !== "all" && filters.status !== "ALL") {
    const st = filters.status.toLowerCase();
    if (st === "out_of_stock") {
      conditions.push("i.quantity_available <= 0");
    } else if (st === "low_stock") {
      if (threshold !== null) {
        conditions.push(`i.quantity_available > 0 AND i.quantity_available <= $${paramIdx++}`);
        params.push(threshold);
      } else {
        conditions.push("i.quantity_available > 0 AND i.quantity_available <= i.reorder_threshold");
      }
    } else if (st === "in_stock") {
      if (threshold !== null) {
        conditions.push(`i.quantity_available > $${paramIdx++}`);
        params.push(threshold);
      } else {
        conditions.push("i.quantity_available > i.reorder_threshold");
      }
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const countRes = await query<any>(
    `SELECT COUNT(*) AS total
     FROM inventory i
     JOIN product_variants v ON v.id = i.variant_id
     JOIN products p ON p.id = v.product_id
     ${whereClause};`,
    params,
  );
  const total = Number(countRes.rows[0]?.total) || 0;

  const page = Math.max(1, filters.page || 1);
  const limit = Math.max(1, Math.min(200, filters.limit || 50));
  const offset = (page - 1) * limit;

  const listRes = await query<any>(
    `SELECT i.*, v.product_id, v.name AS variant_name, v.sku, v.pack_size, v.price,
            p.name AS product_name, p.slug AS product_slug
     FROM inventory i
     JOIN product_variants v ON v.id = i.variant_id
     JOIN products p ON p.id = v.product_id
     ${whereClause}
     ORDER BY p.name ASC, v.price ASC
     LIMIT $${paramIdx++} OFFSET $${paramIdx++};`,
    [...params, limit, offset],
  );

  const inventory = listRes.rows.map((r) =>
    mapInventoryRow(r, threshold !== null ? threshold : undefined),
  );

  return {
    inventory,
    total,
    page,
    limit,
  };
}

export async function getLowStockProducts(customThreshold?: number): Promise<InventoryRecord[]> {
  const params: any[] = [];
  let filterClause = "i.quantity_available <= i.reorder_threshold";
  if (customThreshold !== undefined) {
    filterClause = "i.quantity_available <= $1";
    params.push(customThreshold);
  }

  const res = await query<any>(
    `SELECT i.*, v.product_id, v.name AS variant_name, v.sku, v.pack_size, v.price,
            p.name AS product_name, p.slug AS product_slug
     FROM inventory i
     JOIN product_variants v ON v.id = i.variant_id
     JOIN products p ON p.id = v.product_id
     WHERE ${filterClause}
     ORDER BY i.quantity_available ASC;`,
    params,
  );
  return res.rows.map((r) => mapInventoryRow(r, customThreshold));
}

// ----------------------------------------------------
// Stock Mutation & Movement Operations (With Concurrency Row Locking)
// ----------------------------------------------------

export async function addStock(input: AddStockInput): Promise<{
  success: boolean;
  inventory?: InventoryRecord;
  movement?: StockMovementRecord;
  error?: string;
}> {
  if (input.quantity <= 0 || !Number.isInteger(input.quantity)) {
    return { success: false, error: "Quantity to add must be a positive integer." };
  }

  return withTransaction(async (client) => {
    // 1. Lock target variant and inventory record
    const target = await client.query<any>(
      `SELECT i.*, v.product_id, v.name AS variant_name, v.sku, v.pack_size, v.price,
              p.name AS product_name, p.slug AS product_slug
       FROM inventory i
       JOIN product_variants v ON v.id = i.variant_id
       JOIN products p ON p.id = v.product_id
       WHERE (LOWER(v.sku) = LOWER($1) OR v.id = $1 OR i.variant_id = $1)
       LIMIT 1
       FOR UPDATE OF i;`,
      [input.sku || input.variantId],
    );

    if (target.rowCount === 0) {
      return { success: false, error: "Product variant not found in inventory." };
    }

    const current = target.rows[0];
    const prevAvailable = Number(current.quantity_available) || 0;
    const newAvailable = prevAvailable + input.quantity;
    const now = new Date();

    // 2. Update inventory row
    const updRes = await client.query<any>(
      `UPDATE inventory
       SET quantity_available = $1, updated_at = $2
       WHERE variant_id = $3
       RETURNING *;`,
      [newAvailable, now, current.variant_id],
    );

    // 3. Record append-only movement in stock_movements
    const movementId = `mov_${Date.now()}_${randomUUID().slice(0, 6)}`;
    const movRes = await client.query<any>(
      `INSERT INTO stock_movements (
         id, variant_id, product_id, sku, movement_type, reference_type,
         previous_quantity, new_quantity, delta, reason, actor_id, actor_email, created_at
       ) VALUES ($1, $2, $3, $4, 'STOCK_IN', 'MANUAL_ADD', $5, $6, $7, $8, $9, $10, $11)
       RETURNING *;`,
      [
        movementId,
        current.variant_id,
        current.product_id,
        current.sku,
        prevAvailable,
        newAvailable,
        input.quantity,
        input.reason || "Manual stock addition",
        input.actorId || "ADMIN",
        input.actorEmail || null,
        now,
      ],
    );

    const merged = { ...current, ...updRes.rows[0] };

    // Record administrative audit log
    import("./auditLogRepository")
      .then(({ recordAuditLog }) => {
        recordAuditLog({
          action: "INVENTORY_RESTOCKED",
          entityType: "INVENTORY",
          entityId: current.variant_id,
          actorId: input.actorId || "ADMIN",
          actorEmail: input.actorEmail || null,
          details: {
            sku: current.sku,
            productName: current.product_name,
            previousQuantity: prevAvailable,
            newQuantity: newAvailable,
            delta: input.quantity,
            reason: input.reason || "Manual stock addition",
          },
        }).catch(() => {});
      })
      .catch(() => {});

    return {
      success: true,
      inventory: mapInventoryRow(merged),
      movement: mapMovementRow(movRes.rows[0]),
    };
  });
}

export async function removeStock(input: RemoveStockInput): Promise<{
  success: boolean;
  inventory?: InventoryRecord;
  movement?: StockMovementRecord;
  error?: string;
}> {
  if (input.quantity <= 0 || !Number.isInteger(input.quantity)) {
    return { success: false, error: "Quantity to remove must be a positive integer." };
  }

  return withTransaction(async (client) => {
    // 1. Lock target variant and inventory record
    const target = await client.query<any>(
      `SELECT i.*, v.product_id, v.name AS variant_name, v.sku, v.pack_size, v.price,
              p.name AS product_name, p.slug AS product_slug
       FROM inventory i
       JOIN product_variants v ON v.id = i.variant_id
       JOIN products p ON p.id = v.product_id
       WHERE (LOWER(v.sku) = LOWER($1) OR v.id = $1 OR i.variant_id = $1)
       LIMIT 1
       FOR UPDATE OF i;`,
      [input.sku || input.variantId],
    );

    if (target.rowCount === 0) {
      return { success: false, error: "Product variant not found in inventory." };
    }

    const current = target.rows[0];
    const prevAvailable = Number(current.quantity_available) || 0;
    if (prevAvailable < input.quantity) {
      return {
        success: false,
        error: `Insufficient available stock to remove. Current available: ${prevAvailable}, requested: ${input.quantity}.`,
      };
    }

    const newAvailable = prevAvailable - input.quantity;
    const now = new Date();

    // 2. Update inventory row
    const updRes = await client.query<any>(
      `UPDATE inventory
       SET quantity_available = $1, updated_at = $2
       WHERE variant_id = $3
       RETURNING *;`,
      [newAvailable, now, current.variant_id],
    );

    // 3. Record append-only movement in stock_movements
    const movementId = `mov_${Date.now()}_${randomUUID().slice(0, 6)}`;
    const movRes = await client.query<any>(
      `INSERT INTO stock_movements (
         id, variant_id, product_id, sku, movement_type, reference_type,
         previous_quantity, new_quantity, delta, reason, actor_id, actor_email, created_at
       ) VALUES ($1, $2, $3, $4, 'STOCK_OUT', 'MANUAL_REMOVE', $5, $6, $7, $8, $9, $10, $11)
       RETURNING *;`,
      [
        movementId,
        current.variant_id,
        current.product_id,
        current.sku,
        prevAvailable,
        newAvailable,
        -input.quantity,
        input.reason || "Manual stock reduction",
        input.actorId || "ADMIN",
        input.actorEmail || null,
        now,
      ],
    );

    const merged = { ...current, ...updRes.rows[0] };

    // Record administrative audit log
    import("./auditLogRepository")
      .then(({ recordAuditLog }) => {
        recordAuditLog({
          action: "INVENTORY_REMOVED",
          entityType: "INVENTORY",
          entityId: current.variant_id,
          actorId: input.actorId || "ADMIN",
          actorEmail: input.actorEmail || null,
          details: {
            sku: current.sku,
            productName: current.product_name,
            previousQuantity: prevAvailable,
            newQuantity: newAvailable,
            delta: -input.quantity,
            reason: input.reason || "Manual stock reduction",
          },
        }).catch(() => {});
      })
      .catch(() => {});

    return {
      success: true,
      inventory: mapInventoryRow(merged),
      movement: mapMovementRow(movRes.rows[0]),
    };
  });
}

export async function adjustStock(input: AdjustStockInput): Promise<{
  success: boolean;
  inventory?: InventoryRecord;
  movement?: StockMovementRecord;
  error?: string;
}> {
  if (input.newQuantity < 0 || !Number.isInteger(input.newQuantity)) {
    return { success: false, error: "New stock quantity must be a non-negative integer." };
  }

  return withTransaction(async (client) => {
    // 1. Lock target variant and inventory record
    const target = await client.query<any>(
      `SELECT i.*, v.product_id, v.name AS variant_name, v.sku, v.pack_size, v.price,
              p.name AS product_name, p.slug AS product_slug
       FROM inventory i
       JOIN product_variants v ON v.id = i.variant_id
       JOIN products p ON p.id = v.product_id
       WHERE (LOWER(v.sku) = LOWER($1) OR v.id = $1 OR i.variant_id = $1)
       LIMIT 1
       FOR UPDATE OF i;`,
      [input.sku || input.variantId],
    );

    if (target.rowCount === 0) {
      return { success: false, error: "Product variant not found in inventory." };
    }

    const current = target.rows[0];
    const prevAvailable = Number(current.quantity_available) || 0;
    const delta = input.newQuantity - prevAvailable;
    const now = new Date();

    // 2. Update inventory row
    const updRes = await client.query<any>(
      `UPDATE inventory
       SET quantity_available = $1, updated_at = $2
       WHERE variant_id = $3
       RETURNING *;`,
      [input.newQuantity, now, current.variant_id],
    );

    // 3. Record append-only movement in stock_movements
    const movementId = `mov_${Date.now()}_${randomUUID().slice(0, 6)}`;
    const movRes = await client.query<any>(
      `INSERT INTO stock_movements (
         id, variant_id, product_id, sku, movement_type, reference_type,
         previous_quantity, new_quantity, delta, reason, actor_id, actor_email, created_at
       ) VALUES ($1, $2, $3, $4, 'ADJUSTMENT', 'MANUAL_ADJUST', $5, $6, $7, $8, $9, $10, $11)
       RETURNING *;`,
      [
        movementId,
        current.variant_id,
        current.product_id,
        current.sku,
        prevAvailable,
        input.newQuantity,
        delta,
        input.reason || "Manual inventory adjustment",
        input.actorId || "ADMIN",
        input.actorEmail || null,
        now,
      ],
    );

    const merged = { ...current, ...updRes.rows[0] };

    // Record administrative audit log
    import("./auditLogRepository")
      .then(({ recordAuditLog }) => {
        recordAuditLog({
          action: "INVENTORY_ADJUSTED",
          entityType: "INVENTORY",
          entityId: current.variant_id,
          actorId: input.actorId || "ADMIN",
          actorEmail: input.actorEmail || null,
          details: {
            sku: current.sku,
            productName: current.product_name,
            previousQuantity: prevAvailable,
            newQuantity: input.newQuantity,
            delta,
            reason: input.reason || "Manual inventory adjustment",
          },
        }).catch(() => {});
      })
      .catch(() => {});

    return {
      success: true,
      inventory: mapInventoryRow(merged),
      movement: mapMovementRow(movRes.rows[0]),
    };
  });
}

// ----------------------------------------------------
// Order-Level Idempotent Stock Reservation & Release
// ----------------------------------------------------

/**
 * Atomically reserves inventory for an order with row-level locks.
 * Idempotent: If stock was already reserved for this orderId, returns true without double-deduction.
 */
export async function reserveStockForOrder(
  client: PoolClient,
  items: Array<{ variantId?: string | null | undefined; sku: string; quantity: number }>,
  orderId: string,
  actorId?: string,
): Promise<{ success: boolean; error?: string }> {
  // Idempotence check: Has this order already had stock reserved?
  const existingRes = await client.query(
    "SELECT id FROM stock_movements WHERE order_id = $1 AND movement_type = 'RESERVATION' LIMIT 1;",
    [orderId],
  );
  if (existingRes.rowCount && existingRes.rowCount > 0) {
    return { success: true }; // Already reserved safely
  }

  const now = new Date();

  // Validate and reserve each item with row locks
  for (const it of items) {
    const target = await client.query<any>(
      `SELECT i.*, v.product_id, v.sku, v.name AS variant_name, p.name AS product_name
       FROM inventory i
       JOIN product_variants v ON v.id = i.variant_id
       JOIN products p ON p.id = v.product_id
       WHERE (LOWER(v.sku) = LOWER($1) OR v.id = $1 OR i.variant_id = $1)
       LIMIT 1
       FOR UPDATE OF i;`,
      [it.sku || it.variantId],
    );

    if (target.rowCount === 0) {
      return { success: false, error: `Inventory record for SKU '${it.sku}' not found.` };
    }

    const current = target.rows[0];
    const available = Number(current.quantity_available) || 0;
    const reserved = Number(current.quantity_reserved) || 0;

    if (available < it.quantity) {
      return {
        success: false,
        error: `Insufficient stock for SKU '${it.sku}' (${current.variant_name}). Available: ${available}, requested: ${it.quantity}.`,
      };
    }

    const newAvailable = available - it.quantity;
    const newReserved = reserved + it.quantity;

    await client.query(
      `UPDATE inventory
       SET quantity_available = $1, quantity_reserved = $2, updated_at = $3
       WHERE variant_id = $4;`,
      [newAvailable, newReserved, now, current.variant_id],
    );

    const movId = `mov_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await client.query(
      `INSERT INTO stock_movements (
         id, variant_id, product_id, sku, movement_type, reference_type, reference_id,
         order_id, previous_quantity, new_quantity, delta, reason, actor_id, created_at
       ) VALUES ($1, $2, $3, $4, 'RESERVATION', 'ORDER', $5, $5, $6, $7, $8, $9, $10, $11);`,
      [
        movId,
        current.variant_id,
        current.product_id,
        current.sku,
        orderId,
        available,
        newAvailable,
        -it.quantity,
        `Order ${orderId} checkout stock reservation`,
        actorId || "SYSTEM",
        now,
      ],
    );
  }

  return { success: true };
}

/**
 * Atomically releases reserved stock back to available stock upon order cancellation.
 * Idempotent: If stock was already released for this orderId, does nothing.
 */
export async function releaseStockForOrder(
  client: PoolClient,
  orderId: string,
  reason?: string,
  actorId?: string,
): Promise<{ success: boolean; releasedCount: number; error?: string }> {
  // 1. Verify that reservation occurred and release has not already taken place
  const resMovements = await client.query<any>(
    "SELECT * FROM stock_movements WHERE order_id = $1 AND movement_type = 'RESERVATION' ORDER BY variant_id ASC, id ASC;",
    [orderId],
  );
  if (resMovements.rowCount === 0) {
    return { success: true, releasedCount: 0 }; // No stock was reserved for this order
  }

  const alreadyReleased = await client.query(
    "SELECT id FROM stock_movements WHERE order_id = $1 AND movement_type = 'RELEASE' LIMIT 1;",
    [orderId],
  );
  if (alreadyReleased.rowCount && alreadyReleased.rowCount > 0) {
    return { success: true, releasedCount: 0 }; // Already released idempotently
  }

  const now = new Date();
  let count = 0;

  const sortedMovements = [...resMovements.rows].sort((a, b) =>
    String(a.variant_id || "").localeCompare(String(b.variant_id || "")),
  );

  for (const mov of sortedMovements) {
    const qtyToRestore = Math.abs(Number(mov.delta));
    if (qtyToRestore <= 0) continue;

    // Lock inventory row
    const target = await client.query<any>(
      "SELECT * FROM inventory WHERE variant_id = $1 FOR UPDATE;",
      [mov.variant_id],
    );

    if (target.rowCount && target.rowCount > 0) {
      const current = target.rows[0];
      const prevAvailable = Number(current.quantity_available) || 0;
      const prevReserved = Number(current.quantity_reserved) || 0;

      const newAvailable = prevAvailable + qtyToRestore;
      const newReserved = Math.max(0, prevReserved - qtyToRestore);

      await client.query(
        `UPDATE inventory
         SET quantity_available = $1, quantity_reserved = $2, updated_at = $3
         WHERE variant_id = $4;`,
        [newAvailable, newReserved, now, mov.variant_id],
      );

      const releaseMovId = `mov_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      await client.query(
        `INSERT INTO stock_movements (
           id, variant_id, product_id, sku, movement_type, reference_type, reference_id,
           order_id, previous_quantity, new_quantity, delta, reason, actor_id, created_at
         ) VALUES ($1, $2, $3, $4, 'RELEASE', 'ORDER_CANCEL', $5, $5, $6, $7, $8, $9, $10, $11);`,
        [
          releaseMovId,
          mov.variant_id,
          mov.product_id,
          mov.sku,
          orderId,
          prevAvailable,
          newAvailable,
          qtyToRestore,
          reason || `Order ${orderId} cancelled — stock released`,
          actorId || "SYSTEM",
          now,
        ],
      );
      count++;
    }
  }

  return { success: true, releasedCount: count };
}

/**
 * Confirms stock deduction upon order fulfillment/delivery (removes from reserved stock).
 */
export async function confirmDeductionForOrder(
  client: PoolClient,
  orderId: string,
  actorId?: string,
): Promise<{ success: boolean; deductedCount: number; error?: string }> {
  const resMovements = await client.query<any>(
    "SELECT * FROM stock_movements WHERE order_id = $1 AND movement_type = 'RESERVATION' ORDER BY variant_id ASC, id ASC;",
    [orderId],
  );
  if (resMovements.rowCount === 0) {
    return { success: true, deductedCount: 0 };
  }

  const alreadyDeducted = await client.query(
    "SELECT id FROM stock_movements WHERE order_id = $1 AND movement_type = 'STOCK_OUT' LIMIT 1;",
    [orderId],
  );
  if (alreadyDeducted.rowCount && alreadyDeducted.rowCount > 0) {
    return { success: true, deductedCount: 0 }; // Idempotent
  }

  const now = new Date();
  let count = 0;

  const sortedMovements = [...resMovements.rows].sort((a, b) =>
    String(a.variant_id || "").localeCompare(String(b.variant_id || "")),
  );

  for (const mov of sortedMovements) {
    const qty = Math.abs(Number(mov.delta));
    if (qty <= 0) continue;

    const target = await client.query<any>(
      "SELECT * FROM inventory WHERE variant_id = $1 FOR UPDATE;",
      [mov.variant_id],
    );

    if (target.rowCount && target.rowCount > 0) {
      const current = target.rows[0];
      const prevReserved = Number(current.quantity_reserved) || 0;
      const newReserved = Math.max(0, prevReserved - qty);

      await client.query(
        `UPDATE inventory
         SET quantity_reserved = $1, updated_at = $2
         WHERE variant_id = $3;`,
        [newReserved, now, mov.variant_id],
      );

      const outMovId = `mov_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      await client.query(
        `INSERT INTO stock_movements (
           id, variant_id, product_id, sku, movement_type, reference_type, reference_id,
           order_id, previous_quantity, new_quantity, delta, reason, actor_id, created_at
         ) VALUES ($1, $2, $3, $4, 'STOCK_OUT', 'ORDER_FULFILLED', $5, $5, $6, $7, $8, $9, $10, $11);`,
        [
          outMovId,
          mov.variant_id,
          mov.product_id,
          mov.sku,
          orderId,
          Number(current.quantity_available),
          Number(current.quantity_available),
          -qty,
          `Order ${orderId} delivered and fulfilled`,
          actorId || "SYSTEM",
          now,
        ],
      );
      count++;
    }
  }

  return { success: true, deductedCount: count };
}

// ----------------------------------------------------
// Stock Movement Audit Ledger Querying
// ----------------------------------------------------

export async function getStockMovements(filters: StockMovementFilterParams = {}): Promise<{
  movements: StockMovementRecord[];
  total: number;
  page: number;
  limit: number;
}> {
  const conditions: string[] = [];
  const params: any[] = [];
  let paramIdx = 1;

  if (filters.search) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push(
      `(LOWER(m.sku) LIKE $${paramIdx} OR LOWER(m.reason) LIKE $${paramIdx} OR LOWER(COALESCE(p.name, '')) LIKE $${paramIdx} OR LOWER(COALESCE(m.order_id, '')) LIKE $${paramIdx} OR LOWER(COALESCE(m.actor_id, '')) LIKE $${paramIdx})`,
    );
    params.push(q);
    paramIdx++;
  }

  if (filters.sku) {
    conditions.push(`LOWER(m.sku) = LOWER($${paramIdx++})`);
    params.push(filters.sku.trim());
  }

  if (filters.variantId) {
    conditions.push(`m.variant_id = $${paramIdx++}`);
    params.push(filters.variantId.trim());
  }

  const movType = filters.movementType || filters.type;
  if (movType && movType !== "all" && movType !== "ALL") {
    conditions.push(
      `(UPPER(m.movement_type) = UPPER($${paramIdx}) OR UPPER(m.reference_type) = UPPER($${paramIdx}))`,
    );
    params.push(movType.trim());
    paramIdx++;
  }

  if (filters.orderId) {
    conditions.push(`(m.order_id = $${paramIdx} OR m.reference_id = $${paramIdx})`);
    params.push(filters.orderId.trim());
    paramIdx++;
  }

  if (filters.startDate) {
    conditions.push(`m.created_at >= $${paramIdx++}`);
    params.push(new Date(filters.startDate));
  }

  if (filters.endDate) {
    conditions.push(`m.created_at <= $${paramIdx++}`);
    params.push(new Date(filters.endDate));
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const countRes = await query<any>(
    `SELECT COUNT(*) AS total
     FROM stock_movements m
     LEFT JOIN products p ON p.id = m.product_id
     ${whereClause};`,
    params,
  );
  const total = Number(countRes.rows[0]?.total) || 0;

  const page = Math.max(1, filters.page || 1);
  const limit = Math.max(1, Math.min(200, filters.limit || 50));
  const offset = (page - 1) * limit;

  const listRes = await query<any>(
    `SELECT m.*, p.name AS product_name
     FROM stock_movements m
     LEFT JOIN products p ON p.id = m.product_id
     ${whereClause}
     ORDER BY m.created_at DESC
     LIMIT $${paramIdx++} OFFSET $${paramIdx++};`,
    [...params, limit, offset],
  );

  return {
    movements: listRes.rows.map(mapMovementRow),
    total,
    page,
    limit,
  };
}
