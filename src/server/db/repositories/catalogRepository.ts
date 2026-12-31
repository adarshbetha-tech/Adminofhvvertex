import { query, withTransaction } from "../index";
import { randomUUID } from "node:crypto";

export class ProductInUseError extends Error {
  readonly code = "PRODUCT_IN_USE";
  readonly status = 409;
  constructor(
    message = "Cannot hard-delete product because it is referenced by order history. Archive it (status='INACTIVE') instead.",
  ) {
    super(message);
    this.name = "ProductInUseError";
  }
}

export function assertValidCatalogPrice(rawPrice: unknown, label = "price"): number {
  const num = Number(rawPrice);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Invalid ${label}: must be a finite positive number greater than 0.`);
  }
  const rounded = Math.round(num * 100) / 100;
  // Phase 30 (F-07): Broad ALLOW_ONE_RUPEE_PRICE bypass REMOVED — strictly reject placeholder prices <= INR 1.00.
  if (rounded <= 1) {
    throw new Error(
      `Invalid ${label}: placeholder pricing <= INR 1.00 is rejected (Finding H-17/C-03).`,
    );
  }
  return rounded;
}

export interface CategoryRecord {
  id: string;
  parentId?: string | null | undefined;
  name: string;
  slug: string;
  groupName?: string | null | undefined;
  description?: string | null | undefined;
  icon?: string | null | undefined;
  imageUrl?: string | null | undefined;
  isActive: boolean;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
  children?: CategoryRecord[] | undefined;
}

export interface VariantRecord {
  id: string;
  productId: string;
  name: string;
  sku: string;
  threadSize?: string | null | undefined;
  lengthMm?: number | null | undefined;
  packSize: string;
  packQuantity: number;
  price: number;
  mrp: number;
  stockQuantity?: number | undefined;
  inStock?: boolean | undefined;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
}

export interface ProductRecord {
  id: string;
  categoryId?: string | null | undefined;
  categorySlug?: string | undefined;
  categoryName?: string | undefined;
  parentCategorySlug?: string | undefined;
  name: string;
  slug: string;
  brand: string;
  hsnCode?: string | null | undefined;
  description?: string | null | undefined;
  material: string;
  status: string;
  imageUrl?: string | null | undefined;
  imageGallery?: string[] | undefined;
  specs?: Record<string, string> | undefined;
  unit?: string | undefined;
  price: number;
  mrp: number;
  inStock: boolean;
  stockQuantity?: number | undefined;
  variants?: VariantRecord[] | undefined;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
}

export interface ProductFilterParams {
  category?: string | undefined;
  search?: string | undefined;
  material?: string | undefined;
  status?: string | undefined;
  includeInactive?: boolean | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface CreateProductInput {
  id?: string | undefined;
  categoryId?: string | null | undefined;
  name: string;
  slug: string;
  brand?: string | undefined;
  hsnCode?: string | null | undefined;
  description?: string | null | undefined;
  material?: string | undefined;
  status?: string | undefined;
  imageUrl?: string | null | undefined;
  imageGallery?: string[] | null | undefined;
  specs?: Record<string, string> | undefined;
  specifications?: Record<string, unknown> | null | undefined;
  unit?: string | undefined;
  price?: number | undefined;
  mrp?: number | undefined;
  inStock?: boolean | undefined;
  variants?: CreateVariantInput[] | undefined;
}

export interface UpdateProductVariantInput {
  id?: string | undefined;
  sku?: string | undefined;
  name?: string | undefined;
  dimensions?: string | undefined;
  packSize?: string | undefined;
  price?: number | null | undefined;
  mrp?: number | null | undefined;
  stockQuantity?: number | undefined;
  inStock?: boolean | undefined;
}

export interface UpdateProductInput {
  name?: string | undefined;
  slug?: string | undefined;
  categoryId?: string | null | undefined;
  brand?: string | undefined;
  hsnCode?: string | null | undefined;
  description?: string | null | undefined;
  material?: string | undefined;
  status?: string | undefined;
  isActive?: boolean | undefined;
  imageUrl?: string | null | undefined;
  imageGallery?: string[] | null | undefined;
  specs?: Record<string, string> | undefined;
  specifications?: Record<string, unknown> | null | undefined;
  unit?: string | undefined;
  price?: number | undefined;
  mrp?: number | undefined;
  applyPriceToAllVariants?: boolean | undefined;
  inStock?: boolean | undefined;
  variants?: UpdateProductVariantInput[] | undefined;
  removedVariantIds?: string[] | undefined;
}

export interface CreateVariantInput {
  id?: string | undefined;
  productId?: string | undefined;
  name: string;
  sku: string;
  threadSize?: string | null | undefined;
  lengthMm?: number | null | undefined;
  packSize?: string | undefined;
  packQuantity?: number | undefined;
  price: number;
  mrp?: number | undefined;
  stockQuantity?: number | undefined;
  inStock?: boolean | undefined;
}

export interface CreateCategoryInput {
  id?: string | undefined;
  parentId?: string | null | undefined;
  name: string;
  slug: string;
  groupName?: string | null | undefined;
  description?: string | null | undefined;
  icon?: string | null | undefined;
  imageUrl?: string | null | undefined;
  isActive?: boolean | undefined;
}

export interface UpdateCategoryInput {
  name?: string | undefined;
  slug?: string | undefined;
  parentId?: string | null | undefined;
  groupName?: string | null | undefined;
  description?: string | null | undefined;
  icon?: string | null | undefined;
  imageUrl?: string | null | undefined;
  isActive?: boolean | undefined;
}

// ----------------------------------------------------
// Row Mappers
// ----------------------------------------------------

function mapCategoryRow(row: any): CategoryRecord {
  return {
    id: row.id,
    parentId: row.parent_id ?? null,
    name: row.name,
    slug: row.slug,
    groupName: row.group_name ?? null,
    description: row.description ?? null,
    icon: row.icon ?? null,
    imageUrl: row.image_url ?? null,
    isActive: Boolean(row.is_active),
    ...(row.products_count !== undefined ? { productsCount: Number(row.products_count) } : {}),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

function mapVariantRow(row: any): VariantRecord {
  return {
    id: row.id,
    productId: row.product_id,
    name: row.name,
    sku: row.sku,
    threadSize: row.thread_size ?? null,
    lengthMm: row.length_mm !== null && row.length_mm !== undefined ? Number(row.length_mm) : null,
    packSize: row.pack_size || "Pack of 100",
    packQuantity: Number(row.pack_quantity) || 100,
    price: Number(row.price) || 0,
    mrp: Number(row.mrp) || 0,
    stockQuantity:
      row.quantity_available !== undefined && row.quantity_available !== null
        ? Number(row.quantity_available)
        : undefined,
    inStock:
      row.quantity_available !== undefined && row.quantity_available !== null
        ? Number(row.quantity_available) > 0
        : undefined,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

function mapProductRow(row: any, variants?: VariantRecord[]): ProductRecord {
  let specsObj: Record<string, string> = {};
  if (row.specs) {
    if (typeof row.specs === "object") {
      specsObj = row.specs as Record<string, string>;
    } else if (typeof row.specs === "string") {
      try {
        specsObj = JSON.parse(row.specs);
      } catch {}
    }
  }

  let gallery: string[] = [];
  if (Array.isArray(row.image_gallery)) {
    gallery = row.image_gallery.filter(
      (u: unknown): u is string => typeof u === "string" && u.trim().length > 0,
    );
  } else if (typeof row.image_gallery === "string") {
    try {
      const parsed = JSON.parse(row.image_gallery);
      if (Array.isArray(parsed)) {
        gallery = parsed.filter(
          (u: unknown): u is string => typeof u === "string" && u.trim().length > 0,
        );
      }
    } catch {}
  }
  const resolvedImageUrl = row.image_url ?? gallery[0] ?? null;
  if (gallery.length === 0 && resolvedImageUrl) {
    gallery = [resolvedImageUrl];
  }

  const parsedRowPrice = row.price !== null && row.price !== undefined ? Number(row.price) : 0;
  const fallbackVariantPrice = variants?.find((v) => Number(v.price) > 0)?.price ?? 0;

  return {
    id: row.id,
    categoryId: row.category_id ?? null,
    categorySlug: row.category_slug ?? undefined,
    categoryName: row.category_name ?? undefined,
    parentCategorySlug: row.parent_category_slug ?? undefined,
    name: row.name,
    slug: row.slug,
    brand: row.brand || "HV VERTEX",
    hsnCode: row.hsn_code ?? null,
    description: row.description ?? null,
    material: row.material || "SS304",
    status: row.status || "ACTIVE",
    imageUrl: resolvedImageUrl,
    imageGallery: gallery,
    specs: specsObj,
    unit: row.unit || "Pack of 50",
    price: parsedRowPrice > 0 ? parsedRowPrice : fallbackVariantPrice,
    mrp: Number(row.mrp) || 0,
    inStock:
      row.in_stock !== false &&
      (variants && variants.length > 0
        ? variants.some(
            (v) => v.inStock !== false && (v.stockQuantity === undefined || v.stockQuantity > 0),
          )
        : true),
    stockQuantity:
      variants && variants.length > 0
        ? variants.reduce((sum, v) => sum + (v.stockQuantity ?? 0), 0)
        : row.stock_quantity !== undefined && row.stock_quantity !== null
          ? Number(row.stock_quantity)
          : undefined,
    variants: variants ?? undefined,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

// ----------------------------------------------------
// Categories API
// ----------------------------------------------------

export async function getAllCategories(includeInactive = false): Promise<CategoryRecord[]> {
  const where = includeInactive ? "" : "WHERE c.is_active = TRUE";
  const res = await query<any>(
    `SELECT c.id, c.parent_id, c.name, c.slug, c.group_name, c.description, c.icon, c.image_url, c.is_active, c.created_at, c.updated_at,
            COUNT(p.id)::int AS products_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id
     ${where}
     GROUP BY c.id
     ORDER BY c.group_name ASC NULLS LAST, c.parent_id ASC NULLS FIRST, c.name ASC;`,
  );

  const flatList = res.rows.map(mapCategoryRow);
  const byId = new Map<string, CategoryRecord>();
  flatList.forEach((c) => byId.set(c.id, { ...c, children: [] }));

  const rootNodes: CategoryRecord[] = [];
  for (const c of flatList) {
    const node = byId.get(c.id)!;
    if (c.parentId && byId.has(c.parentId)) {
      const parent = byId.get(c.parentId)!;
      parent.children = parent.children || [];
      parent.children.push(node);
    } else {
      rootNodes.push(node);
    }
  }

  return rootNodes;
}

export async function getFlatCategories(includeInactive = false): Promise<CategoryRecord[]> {
  const where = includeInactive ? "" : "WHERE is_active = TRUE";
  const res = await query<any>(
    `SELECT id, parent_id, name, slug, group_name, description, icon, image_url, is_active, created_at, updated_at
     FROM categories
     ${where}
     ORDER BY name ASC;`,
  );
  return res.rows.map(mapCategoryRow);
}

export async function findCategoryById(id: string): Promise<CategoryRecord | null> {
  const res = await query<any>(
    `SELECT id, parent_id, name, slug, group_name, description, icon, image_url, is_active, created_at, updated_at
     FROM categories WHERE id = $1 LIMIT 1;`,
    [id],
  );
  if (res.rowCount === 0) return null;
  return mapCategoryRow(res.rows[0]);
}

export async function findCategoryBySlug(slug: string): Promise<CategoryRecord | null> {
  const res = await query<any>(
    `SELECT id, parent_id, name, slug, group_name, description, icon, image_url, is_active, created_at, updated_at
     FROM categories WHERE slug = $1 LIMIT 1;`,
    [slug],
  );
  if (res.rowCount === 0) return null;
  return mapCategoryRow(res.rows[0]);
}

export async function createCategory(input: CreateCategoryInput): Promise<CategoryRecord> {
  const id = input.id || `cat_${randomUUID().slice(0, 8)}`;
  const now = new Date();
  const res = await query<any>(
    `INSERT INTO categories (
       id, parent_id, name, slug, group_name, description, icon, image_url, is_active, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *;`,
    [
      id,
      input.parentId || null,
      input.name.trim(),
      input.slug.trim().toLowerCase(),
      input.groupName || null,
      input.description || null,
      input.icon || null,
      input.imageUrl || null,
      input.isActive !== false,
      now,
      now,
    ],
  );
  return mapCategoryRow(res.rows[0]);
}

export async function updateCategory(
  id: string,
  updates: UpdateCategoryInput,
): Promise<CategoryRecord | null> {
  const existing = await findCategoryById(id);
  if (!existing) return null;

  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (updates.name !== undefined) {
    fields.push(`name = $${idx++}`);
    values.push(updates.name.trim());
  }
  if (updates.slug !== undefined) {
    fields.push(`slug = $${idx++}`);
    values.push(updates.slug.trim().toLowerCase());
  }
  if (updates.parentId !== undefined) {
    fields.push(`parent_id = $${idx++}`);
    values.push(updates.parentId || null);
  }
  if (updates.groupName !== undefined) {
    fields.push(`group_name = $${idx++}`);
    values.push(updates.groupName || null);
  }
  if (updates.description !== undefined) {
    fields.push(`description = $${idx++}`);
    values.push(updates.description || null);
  }
  if (updates.icon !== undefined) {
    fields.push(`icon = $${idx++}`);
    values.push(updates.icon || null);
  }
  if (updates.imageUrl !== undefined) {
    fields.push(`image_url = $${idx++}`);
    values.push(updates.imageUrl || null);
  }
  if (updates.isActive !== undefined) {
    fields.push(`is_active = $${idx++}`);
    values.push(Boolean(updates.isActive));
  }

  fields.push(`updated_at = $${idx++}`);
  values.push(new Date());

  values.push(id);
  const sql = `UPDATE categories SET ${fields.join(", ")} WHERE id = $${idx} RETURNING *;`;
  const res = await query<any>(sql, values);
  if (res.rowCount === 0) return null;
  return mapCategoryRow(res.rows[0]);
}

export async function deleteCategory(id: string): Promise<boolean> {
  const res = await query("DELETE FROM categories WHERE id = $1;", [id]);
  return (res.rowCount ?? 0) > 0;
}

// ----------------------------------------------------
// Variants API
// ----------------------------------------------------

export async function findVariantBySku(sku: string): Promise<VariantRecord | null> {
  const res = await query<any>(
    `SELECT v.*, i.quantity_available
     FROM product_variants v
     LEFT JOIN inventory i ON i.variant_id = v.id
     WHERE LOWER(v.sku) = LOWER($1) LIMIT 1;`,
    [sku.trim()],
  );
  if (res.rowCount === 0) return null;
  return mapVariantRow(res.rows[0]);
}

export async function findVariantById(id: string): Promise<VariantRecord | null> {
  const res = await query<any>(
    `SELECT v.*, i.quantity_available
     FROM product_variants v
     LEFT JOIN inventory i ON i.variant_id = v.id
     WHERE v.id = $1 LIMIT 1;`,
    [id],
  );
  if (res.rowCount === 0) return null;
  return mapVariantRow(res.rows[0]);
}

export async function getVariantsByProductId(productId: string): Promise<VariantRecord[]> {
  const res = await query<any>(
    `SELECT v.*, i.quantity_available
     FROM product_variants v
     LEFT JOIN inventory i ON i.variant_id = v.id
     WHERE v.product_id = $1
     ORDER BY v.price ASC, v.name ASC;`,
    [productId],
  );
  return res.rows.map(mapVariantRow);
}

export async function createVariant(input: CreateVariantInput): Promise<VariantRecord> {
  if (!input.productId) {
    throw new Error("productId is required to create a variant");
  }
  const id = input.id || `var_${randomUUID().slice(0, 8)}`;
  const now = new Date();
  const price = assertValidCatalogPrice(input.price, "variant price");
  const mrp =
    input.mrp !== undefined && input.mrp !== null
      ? assertValidCatalogPrice(input.mrp, "variant mrp")
      : Math.round(price * 1.25 * 100) / 100;
  const packSize = input.packSize || "Pack of 100";
  const packQuantity = input.packQuantity !== undefined ? Number(input.packQuantity) : 100;

  return withTransaction(async (client) => {
    // 1. Insert product variant
    const res = await client.query<any>(
      `INSERT INTO product_variants (
         id, product_id, name, sku, thread_size, length_mm, pack_size, pack_quantity, price, mrp, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *;`,
      [
        id,
        input.productId,
        input.name.trim(),
        input.sku.trim(),
        input.threadSize || null,
        input.lengthMm !== undefined && input.lengthMm !== null ? Number(input.lengthMm) : null,
        packSize,
        packQuantity,
        price,
        mrp,
        now,
        now,
      ],
    );

    // 2. Initialize inventory row
    const stockQty =
      input.stockQuantity !== undefined ? Math.max(0, Number(input.stockQuantity)) : 100;
    await client.query(
      `INSERT INTO inventory (variant_id, quantity_available, quantity_reserved, reorder_threshold, updated_at)
       VALUES ($1, $2, 0, 10, $3)
       ON CONFLICT (variant_id) DO UPDATE SET quantity_available = EXCLUDED.quantity_available, updated_at = EXCLUDED.updated_at;`,
      [id, stockQty, now],
    );

    const row = res.rows[0];
    row.quantity_available = stockQty;
    return mapVariantRow(row);
  });
}

export async function updateVariantPrice(
  idOrSku: string,
  price: number,
  mrp?: number,
): Promise<VariantRecord | null> {
  const existing = await query<any>(
    "SELECT id, price, mrp FROM product_variants WHERE id = $1 OR LOWER(sku) = LOWER($1) LIMIT 1;",
    [idOrSku.trim()],
  );
  if (existing.rowCount === 0) return null;

  const targetId = existing.rows[0].id;
  const newPrice = assertValidCatalogPrice(price, "variant price");
  const newMrp =
    mrp !== undefined
      ? assertValidCatalogPrice(mrp, "variant mrp")
      : Math.max(Number(existing.rows[0].mrp) || 0, newPrice);

  const res = await query<any>(
    `UPDATE product_variants
     SET price = $1, mrp = $2, updated_at = NOW()
     WHERE id = $3
     RETURNING *;`,
    [newPrice, newMrp, targetId],
  );
  if (res.rowCount === 0) return null;
  const updatedVariant = mapVariantRow(res.rows[0]);

  // Record audit log for variant price change
  import("./auditLogRepository")
    .then(({ recordAuditLog }) => {
      recordAuditLog({
        action: "PRODUCT_PRICE_UPDATED",
        entityType: "VARIANT",
        entityId: updatedVariant.id,
        details: {
          sku: updatedVariant.sku,
          price: newPrice,
          mrp: newMrp,
          previousPrice: existing.rows[0].price,
        },
      }).catch(() => {});
    })
    .catch(() => {});

  return updatedVariant;
}

export async function deleteVariant(id: string): Promise<boolean> {
  // Phase 30 (F-08): Lock product_variants row FIRST for deterministic concurrency safety,
  // then block ordered/reserved variants and delete unreferenced inventory + variant atomically.
  return withTransaction(async (client) => {
    const varLock = await client.query<{ id: string }>(
      "SELECT id FROM product_variants WHERE id = $1 FOR UPDATE;",
      [id],
    );
    if ((varLock.rowCount ?? 0) === 0) {
      return false;
    }
    const orderRef = await client.query(
      "SELECT 1 FROM order_items WHERE variant_id = $1 LIMIT 1;",
      [id],
    );
    if ((orderRef.rowCount ?? 0) > 0) {
      throw new Error("Cannot delete variant because it is referenced by existing order history.");
    }
    const invCheck = await client.query<{ quantity_reserved: number }>(
      "SELECT quantity_reserved FROM inventory WHERE variant_id = $1 FOR UPDATE;",
      [id],
    );
    if ((invCheck.rowCount ?? 0) > 0 && Number(invCheck.rows[0]?.quantity_reserved || 0) > 0) {
      throw new Error("Cannot delete variant while inventory has active reserved stock.");
    }
    await client.query("DELETE FROM inventory WHERE variant_id = $1;", [id]);
    const res = await client.query("DELETE FROM product_variants WHERE id = $1;", [id]);
    return (res.rowCount ?? 0) > 0;
  });
}

// ----------------------------------------------------
// Products API
// ----------------------------------------------------

export async function findProductById(id: string): Promise<ProductRecord | null> {
  const res = await query<any>(
    `SELECT p.*, c.slug AS category_slug, c.name AS category_name, parent_c.slug AS parent_category_slug
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN categories parent_c ON parent_c.id = c.parent_id
     WHERE p.id = $1 LIMIT 1;`,
    [id],
  );
  if (res.rowCount === 0) return null;
  const variants = await getVariantsByProductId(id);
  return mapProductRow(res.rows[0], variants);
}

export async function findProductBySlug(slug: string): Promise<ProductRecord | null> {
  const res = await query<any>(
    `SELECT p.*, c.slug AS category_slug, c.name AS category_name, parent_c.slug AS parent_category_slug
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN categories parent_c ON parent_c.id = c.parent_id
     WHERE LOWER(p.slug) = LOWER($1) OR p.id = $1 LIMIT 1;`,
    [slug.trim()],
  );
  if (res.rowCount === 0) return null;
  const productRow = res.rows[0];
  const variants = await getVariantsByProductId(productRow.id);
  return mapProductRow(productRow, variants);
}

export async function findProductBySku(sku: string): Promise<ProductRecord | null> {
  const v = await findVariantBySku(sku);
  if (!v) return null;
  return findProductById(v.productId);
}

export async function getAllProducts(filters: ProductFilterParams = {}): Promise<{
  products: ProductRecord[];
  total: number;
  page: number;
  limit: number;
}> {
  const conditions: string[] = [];
  const params: any[] = [];
  let paramIdx = 1;

  if (!filters.includeInactive) {
    conditions.push(`p.status != 'INACTIVE' AND p.status != 'ARCHIVED'`);
  } else if (filters.status && filters.status !== "ALL" && filters.status !== "all") {
    conditions.push(`LOWER(p.status) = LOWER($${paramIdx++})`);
    params.push(filters.status.trim());
  }

  if (filters.material) {
    conditions.push(`LOWER(p.material) = LOWER($${paramIdx++})`);
    params.push(filters.material.trim());
  }

  if (filters.category) {
    const cat = filters.category.trim().toLowerCase();
    conditions.push(
      `(LOWER(c.slug) = $${paramIdx} OR LOWER(c.id) = $${paramIdx} OR LOWER(parent_c.slug) = $${paramIdx} OR LOWER(parent_c.id) = $${paramIdx})`,
    );
    params.push(cat);
    paramIdx++;
  }

  if (filters.search) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push(
      `(LOWER(p.name) LIKE $${paramIdx} OR LOWER(p.slug) LIKE $${paramIdx} OR LOWER(p.brand) LIKE $${paramIdx} OR LOWER(p.description) LIKE $${paramIdx} OR EXISTS (
         SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND (LOWER(pv.sku) LIKE $${paramIdx} OR LOWER(pv.name) LIKE $${paramIdx})
       ))`,
    );
    params.push(q);
    paramIdx++;
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  // Count total matching
  const countSql = `
    SELECT COUNT(DISTINCT p.id) AS total
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN categories parent_c ON parent_c.id = c.parent_id
    ${whereClause};
  `;
  const countRes = await query<any>(countSql, params);
  const total = Number(countRes.rows[0]?.total) || 0;

  // Pagination
  const page = Math.max(1, filters.page || 1);
  const limit = Math.max(1, Math.min(500, filters.limit || 50));
  const offset = (page - 1) * limit;

  const selectSql = `
    SELECT p.*, c.slug AS category_slug, c.name AS category_name, parent_c.slug AS parent_category_slug
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN categories parent_c ON parent_c.id = c.parent_id
    ${whereClause}
    ORDER BY p.name ASC
    LIMIT $${paramIdx++} OFFSET $${paramIdx++};
  `;
  const listRes = await query<any>(selectSql, [...params, limit, offset]);

  // Fetch variants for all returned products
  const productIds = listRes.rows.map((r) => r.id);
  const variantsMap = new Map<string, VariantRecord[]>();

  if (productIds.length > 0) {
    const varRes = await query<any>(
      `SELECT v.*, i.quantity_available
       FROM product_variants v
       LEFT JOIN inventory i ON i.variant_id = v.id
       WHERE v.product_id = ANY($1::varchar[])
       ORDER BY v.price ASC, v.name ASC;`,
      [productIds],
    );
    for (const r of varRes.rows) {
      const v = mapVariantRow(r);
      const list = variantsMap.get(v.productId) || [];
      list.push(v);
      variantsMap.set(v.productId, list);
    }
  }

  const products = listRes.rows.map((r) => mapProductRow(r, variantsMap.get(r.id) || []));

  return {
    products,
    total,
    page,
    limit,
  };
}

export async function createProduct(input: CreateProductInput): Promise<ProductRecord> {
  if (!input.name || !input.slug) {
    throw new Error("Product name and slug are required");
  }

  const id = input.id || `prod_${randomUUID().slice(0, 8)}`;
  const now = new Date();
  const brand = input.brand || "HV VERTEX";
  const material = input.material || "SS304";
  const status = input.status || "ACTIVE";
  const price = assertValidCatalogPrice(input.price, "product price");
  const mrp =
    input.mrp !== undefined && input.mrp !== null
      ? assertValidCatalogPrice(input.mrp, "product mrp")
      : Math.round(price * 1.25 * 100) / 100;
  const specs = input.specs || {};

  return withTransaction(async (client) => {
    // 1. Check duplicate slug
    const dup = await client.query(
      "SELECT id FROM products WHERE LOWER(slug) = LOWER($1) LIMIT 1;",
      [input.slug.trim()],
    );
    if (dup.rowCount && dup.rowCount > 0) {
      throw new Error(`Product with slug '${input.slug}' already exists.`);
    }

    // 2. Insert product
    const initialGallery =
      Array.isArray(input.imageGallery) && input.imageGallery.length > 0
        ? input.imageGallery
        : input.imageUrl
          ? [input.imageUrl]
          : [];
    const res = await client.query<any>(
      `INSERT INTO products (
         id, category_id, name, slug, brand, hsn_code, description, material, status,
         image_url, image_gallery, specs, unit, price, mrp, in_stock, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       RETURNING *;`,
      [
        id,
        input.categoryId || null,
        input.name.trim(),
        input.slug.trim().toLowerCase(),
        brand,
        input.hsnCode || null,
        input.description || null,
        material,
        status,
        input.imageUrl || initialGallery[0] || null,
        JSON.stringify(initialGallery),
        JSON.stringify(specs),
        input.unit || "Pack of 50",
        price,
        mrp,
        input.inStock !== false,
        now,
        now,
      ],
    );

    const insertedProductRow = res.rows[0];
    const createdVariants: VariantRecord[] = [];

    // 3. Create variants if specified
    if (input.variants && input.variants.length > 0) {
      for (const vInput of input.variants) {
        const vId = vInput.id || `var_${randomUUID().slice(0, 8)}`;
        const vPrice = assertValidCatalogPrice(
          vInput.price !== undefined && vInput.price !== null && String(vInput.price).trim() !== ""
            ? vInput.price
            : price,
          "variant price",
        );
        const vMrp =
          vInput.mrp !== undefined && vInput.mrp !== null && String(vInput.mrp).trim() !== ""
            ? assertValidCatalogPrice(vInput.mrp, "variant mrp")
            : Math.round(vPrice * 1.25);
        const packSize = vInput.packSize || input.unit || "Pack of 100";
        const packQty = vInput.packQuantity !== undefined ? Number(vInput.packQuantity) : 100;

        const vRes = await client.query<any>(
          `INSERT INTO product_variants (
             id, product_id, name, sku, thread_size, length_mm, pack_size, pack_quantity, price, mrp, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING *;`,
          [
            vId,
            id,
            vInput.name.trim(),
            vInput.sku.trim(),
            vInput.threadSize || null,
            vInput.lengthMm !== undefined && vInput.lengthMm !== null
              ? Number(vInput.lengthMm)
              : null,
            packSize,
            packQty,
            vPrice,
            vMrp,
            now,
            now,
          ],
        );

        const stockQty =
          vInput.stockQuantity !== undefined ? Math.max(0, Number(vInput.stockQuantity)) : 100;
        await client.query(
          `INSERT INTO inventory (variant_id, quantity_available, quantity_reserved, reorder_threshold, updated_at)
           VALUES ($1, $2, 0, 10, $3)
           ON CONFLICT (variant_id) DO UPDATE SET quantity_available = EXCLUDED.quantity_available;`,
          [vId, stockQty, now],
        );

        const vRow = vRes.rows[0];
        vRow.quantity_available = stockQty;
        createdVariants.push(mapVariantRow(vRow));
      }
    }

    const mapped = mapProductRow(insertedProductRow, createdVariants);

    // Record audit log for product creation
    import("./auditLogRepository")
      .then(({ recordAuditLog }) => {
        recordAuditLog({
          action: "PRODUCT_CREATED",
          entityType: "PRODUCT",
          entityId: mapped.id,
          details: { name: mapped.name, slug: mapped.slug, price: mapped.price },
        }).catch(() => {});
      })
      .catch(() => {});

    return mapped;
  });
}

export async function updateProduct(
  id: string,
  updates: UpdateProductInput,
): Promise<ProductRecord | null> {
  const existing = await findProductById(id);
  if (!existing) return null;

  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (updates.name !== undefined) {
    fields.push(`name = $${idx++}`);
    values.push(updates.name.trim());
  }
  if (updates.slug !== undefined) {
    fields.push(`slug = $${idx++}`);
    values.push(updates.slug.trim().toLowerCase());
  }
  if (updates.categoryId !== undefined) {
    fields.push(`category_id = $${idx++}`);
    values.push(updates.categoryId || null);
  }
  if (updates.brand !== undefined) {
    fields.push(`brand = $${idx++}`);
    values.push(updates.brand.trim());
  }
  if (updates.hsnCode !== undefined) {
    fields.push(`hsn_code = $${idx++}`);
    values.push(updates.hsnCode || null);
  }
  if (updates.description !== undefined) {
    fields.push(`description = $${idx++}`);
    values.push(updates.description || null);
  }
  if (updates.material !== undefined) {
    fields.push(`material = $${idx++}`);
    values.push(updates.material.trim());
  }
  const resolvedStatus =
    updates.status !== undefined
      ? updates.status.trim().toUpperCase()
      : updates.isActive !== undefined
        ? updates.isActive
          ? "ACTIVE"
          : "INACTIVE"
        : undefined;
  if (resolvedStatus !== undefined) {
    fields.push(`status = $${idx++}`);
    values.push(resolvedStatus);
  }
  const resolvedPrimaryImage =
    updates.imageUrl !== undefined
      ? updates.imageUrl
      : Array.isArray(updates.imageGallery) && updates.imageGallery.length > 0
        ? updates.imageGallery[0]
        : undefined;
  if (resolvedPrimaryImage !== undefined) {
    fields.push(`image_url = $${idx++}`);
    values.push(resolvedPrimaryImage || null);
  }
  if (updates.imageGallery !== undefined) {
    fields.push(`image_gallery = $${idx++}`);
    values.push(JSON.stringify(updates.imageGallery || []));
  }
  const resolvedSpecs =
    updates.specs !== undefined
      ? updates.specs
      : updates.specifications !== undefined
        ? updates.specifications
        : undefined;
  if (resolvedSpecs !== undefined) {
    fields.push(`specs = $${idx++}`);
    values.push(resolvedSpecs === null ? null : JSON.stringify(resolvedSpecs));
  }
  if (updates.unit !== undefined) {
    fields.push(`unit = $${idx++}`);
    values.push(updates.unit || "Pack of 50");
  }
  if (updates.price !== undefined) {
    fields.push(`price = $${idx++}`);
    values.push(assertValidCatalogPrice(updates.price, "product price"));
  }
  if (updates.mrp !== undefined) {
    fields.push(`mrp = $${idx++}`);
    values.push(assertValidCatalogPrice(updates.mrp, "product mrp"));
  }
  if (updates.inStock !== undefined) {
    fields.push(`in_stock = $${idx++}`);
    values.push(Boolean(updates.inStock));
  }

  const now = new Date();
  fields.push(`updated_at = $${idx++}`);
  values.push(now);

  values.push(id);
  const sql = `UPDATE products SET ${fields.join(", ")} WHERE id = $${idx} RETURNING *;`;
  const updatedRow = await withTransaction(async (client) => {
    const res = await client.query<any>(sql, values);
    if (res.rowCount === 0) return null;

    // Delete explicitly removed variants (when removed from Admin product edit UI)
    if (Array.isArray(updates.removedVariantIds) && updates.removedVariantIds.length > 0) {
      try {
        await client.query(
          `DELETE FROM product_variants
           WHERE product_id = $1
             AND id = ANY($2::varchar[]);`,
          [id, updates.removedVariantIds],
        );
      } catch (err: any) {
        if (err?.code === "23503") {
          throw new ProductInUseError(
            "Cannot delete variant because it is referenced by existing order history. Archive the product or keep the variant.",
          );
        }
        throw err;
      }
    }

    // Persist explicit per-variant edits (prices, SKU, name, packSize, stock) when provided
    if (Array.isArray(updates.variants) && updates.variants.length > 0) {
      for (const v of updates.variants) {
        const existingVarRes = await client.query<any>(
          `SELECT id, price, mrp, name, sku, pack_size
           FROM product_variants
           WHERE product_id = $1 AND (($2::varchar IS NOT NULL AND id = $2) OR ($3::varchar IS NOT NULL AND LOWER(sku) = LOWER($3)))
           LIMIT 1;`,
          [id, v.id || null, v.sku || null],
        );
        const vPrice =
          v.price !== null && v.price !== undefined && String(v.price).trim() !== ""
            ? assertValidCatalogPrice(v.price, "variant price")
            : undefined;
        const vMrp =
          v.mrp !== null && v.mrp !== undefined && String(v.mrp).trim() !== ""
            ? assertValidCatalogPrice(v.mrp, "variant mrp")
            : undefined;

        if (existingVarRes.rowCount && existingVarRes.rowCount > 0) {
          const ev = existingVarRes.rows[0];
          const targetPrice =
            vPrice !== undefined
              ? assertValidCatalogPrice(vPrice, "variant price")
              : Number(ev.price);
          const targetMrp = vMrp !== undefined ? vMrp : Math.max(Number(ev.mrp) || 0, targetPrice);
          await client.query(
            `UPDATE product_variants
             SET name = $1,
                 sku = $2,
                 pack_size = $3,
                 price = $4,
                 mrp = $5,
                 updated_at = $6
             WHERE id = $7;`,
            [
              (v.name || ev.name || "Standard").trim(),
              (v.sku || ev.sku).trim(),
              (v.packSize || ev.pack_size || "1 Piece").trim(),
              targetPrice,
              targetMrp,
              now,
              ev.id,
            ],
          );
          if (v.stockQuantity !== undefined && Number.isFinite(Number(v.stockQuantity))) {
            await client.query(
              `INSERT INTO inventory (variant_id, quantity_available, quantity_reserved, reorder_threshold, updated_at)
               VALUES ($1, $2, 0, 10, $3)
               ON CONFLICT (variant_id) DO UPDATE SET quantity_available = EXCLUDED.quantity_available, updated_at = EXCLUDED.updated_at;`,
              [ev.id, Math.max(0, Math.floor(Number(v.stockQuantity))), now],
            );
          }
        } else if (v.sku && v.name) {
          const newVarId = v.id || `var_${randomUUID().slice(0, 8)}`;
          const insertPrice = assertValidCatalogPrice(
            vPrice !== undefined ? vPrice : (updates.price ?? existing.price),
            "variant price",
          );
          const insertMrp = vMrp !== undefined ? vMrp : insertPrice;
          const packSize = (v.packSize || existing.unit || "1 Piece").trim();
          const packQty = packSize.toLowerCase().includes("1 piece")
            ? 1
            : parseInt(packSize.replace(/\D/g, ""), 10) || 1;
          const insertedVar = await client.query<{ id: string }>(
            `INSERT INTO product_variants (id, product_id, name, sku, pack_size, pack_quantity, price, mrp, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
             ON CONFLICT (sku) DO NOTHING
             RETURNING id;`,
            [
              newVarId,
              id,
              v.name.trim(),
              v.sku.trim(),
              packSize,
              packQty,
              insertPrice,
              insertMrp,
              now,
            ],
          );
          if ((insertedVar.rowCount ?? insertedVar.rows.length) > 0 && insertedVar.rows[0]?.id) {
            const stockQty =
              v.stockQuantity !== undefined ? Math.max(0, Math.floor(Number(v.stockQuantity))) : 50;
            await client.query(
              `INSERT INTO inventory (variant_id, quantity_available, quantity_reserved, reorder_threshold, updated_at)
               VALUES ($1, $2, 0, 10, $3)
               ON CONFLICT (variant_id) DO UPDATE SET quantity_available = EXCLUDED.quantity_available, updated_at = EXCLUDED.updated_at;`,
              [insertedVar.rows[0].id, stockQty, now],
            );
          }
        }
      }
    } else if (
      updates.applyPriceToAllVariants &&
      updates.price !== undefined &&
      Number.isFinite(Number(updates.price))
    ) {
      const targetPrice = assertValidCatalogPrice(updates.price, "product price");
      await client.query(
        `UPDATE product_variants
         SET price = $1,
             mrp = GREATEST(COALESCE(mrp, $1), $1),
             updated_at = $2
         WHERE product_id = $3;`,
        [targetPrice, now, id],
      );
    }

    return res.rows[0];
  });
  if (!updatedRow) return null;
  const variants = await getVariantsByProductId(id);
  const mapped = mapProductRow(updatedRow, variants);

  // Record audit log for product update
  import("./auditLogRepository")
    .then(({ recordAuditLog }) => {
      recordAuditLog({
        action: updates.price !== undefined ? "PRODUCT_PRICE_UPDATED" : "PRODUCT_UPDATED",
        entityType: "PRODUCT",
        entityId: mapped.id,
        details: updates,
      }).catch(() => {});
    })
    .catch(() => {});

  return mapped;
}

export async function updateProductPrice(
  id: string,
  price: number,
  mrp?: number,
): Promise<ProductRecord | null> {
  const newPrice = assertValidCatalogPrice(price, "product price");
  const newMrp =
    mrp !== undefined
      ? assertValidCatalogPrice(mrp, "product mrp")
      : Math.round(newPrice * 1.25 * 100) / 100;
  return updateProduct(id, { price: newPrice, mrp: newMrp });
}

export async function archiveProduct(id: string): Promise<boolean> {
  const res = await query(
    `UPDATE products SET status = 'INACTIVE', in_stock = FALSE, updated_at = NOW() WHERE id = $1 RETURNING id;`,
    [id],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function deleteProduct(id: string): Promise<boolean> {
  // Refuse hard-delete if referenced by any order_items (Finding H-17); archive instead.
  const refCheck = await query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt
     FROM order_items oi
     LEFT JOIN product_variants pv ON pv.id = oi.variant_id
     WHERE pv.product_id = $1 OR oi.product_id = $1;`,
    [id],
  );
  if ((refCheck.rows?.[0]?.cnt ?? 0) > 0) {
    throw new ProductInUseError();
  }
  try {
    const res = await query("DELETE FROM products WHERE id = $1;", [id]);
    return (res.rowCount ?? 0) > 0;
  } catch (err: any) {
    if (err?.code === "23503") {
      throw new ProductInUseError();
    }
    throw err;
  }
}

// ----------------------------------------------------
// Idempotent Catalog Seeding
// ----------------------------------------------------

export interface SeedCatalogResult {
  seeded: boolean;
  categoriesCount: number;
  productsCount: number;
  variantsCount: number;
}

export async function seedCatalogIfEmpty(
  canonicalReferenceProducts?: any[],
): Promise<SeedCatalogResult> {
  const catCheck = await query<{ count: string }>("SELECT COUNT(*) FROM categories;");
  const prodCheck = await query<{ count: string }>("SELECT COUNT(*) FROM products;");

  const catCount = parseInt(catCheck.rows[0]?.count || "0", 10);
  const prodCount = parseInt(prodCheck.rows[0]?.count || "0", 10);

  if (catCount > 0 && prodCount > 0) {
    const varCheck = await query<{ count: string }>("SELECT COUNT(*) FROM product_variants;");
    return {
      seeded: false,
      categoriesCount: catCount,
      productsCount: prodCount,
      variantsCount: parseInt(varCheck.rows[0]?.count || "0", 10),
    };
  }

  return withTransaction(async (client) => {
    const now = new Date();

    // 1. Seed Root Categories
    const rootCategories = [
      {
        id: "cat-fasteners",
        name: "Fasteners",
        slug: "fasteners",
        groupName: "Fasteners",
        icon: "🔩",
        description:
          "Slotted, Phillips, and Hex screws, nuts, washers, and 3D printing brass inserts.",
      },
      {
        id: "cat-electronics",
        name: "Electronic Products",
        slug: "electronics",
        groupName: "Electronics",
        icon: "🔌",
        description:
          "Microcontroller boards, DC motor drivers, PLC controller, DC-DC buck converters, lithium-ion cells, and electronic components.",
      },
    ];

    for (const rc of rootCategories) {
      await client.query(
        `INSERT INTO categories (id, parent_id, name, slug, group_name, icon, description, is_active, created_at, updated_at)
         VALUES ($1, NULL, $2, $3, $4, $5, $6, TRUE, $7, $7)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           slug = EXCLUDED.slug,
           group_name = EXCLUDED.group_name,
           icon = EXCLUDED.icon,
           description = EXCLUDED.description,
           updated_at = EXCLUDED.updated_at;`,
        [rc.id, rc.name, rc.slug, rc.groupName, rc.icon, rc.description, now],
      );
    }

    // 2. Seed Subcategories
    const subcategories = [
      // Fasteners children
      {
        id: "sub-screws-flat",
        parentId: "cat-fasteners",
        name: "Screws — Flat (Slotted)",
        slug: "screws-flat-slotted",
        groupName: "Fasteners",
      },
      {
        id: "sub-screws-cross",
        parentId: "cat-fasteners",
        name: "Screws — Cross (Phillips)",
        slug: "screws-cross-phillips",
        groupName: "Fasteners",
      },
      {
        id: "sub-screws-hex",
        parentId: "cat-fasteners",
        name: "Screws — Hex (Allen)",
        slug: "screws-hex-allen",
        groupName: "Fasteners",
      },
      {
        id: "sub-nuts",
        parentId: "cat-fasteners",
        name: "Nuts",
        slug: "nuts",
        groupName: "Fasteners",
      },
      {
        id: "sub-washers",
        parentId: "cat-fasteners",
        name: "Washers",
        slug: "washers",
        groupName: "Fasteners",
      },
      {
        id: "sub-brass-inserts",
        parentId: "cat-fasteners",
        name: "Brass Inserts",
        slug: "brass-inserts",
        groupName: "Fasteners",
      },

      // Electronics children
      {
        id: "sub-lithium-cells",
        parentId: "cat-electronics",
        name: "Lithium-Ion Batteries / Cells",
        slug: "lithium-ion-batteries",
        groupName: "Electronics",
      },
      {
        id: "sub-electronic-components",
        parentId: "cat-electronics",
        name: "Electronic Components",
        slug: "electronic-components",
        groupName: "Electronics",
      },
      {
        id: "sub-hvnex-mcu",
        parentId: "cat-electronics",
        name: "HVNEX – Microcontroller Boards",
        slug: "hvnex-microcontrollers",
        groupName: "Electronics",
      },
      {
        id: "sub-hvnex-drivers",
        parentId: "cat-electronics",
        name: "HVNEX – DC Motor Drivers",
        slug: "hvnex-motor-drivers",
        groupName: "Electronics",
      },
      {
        id: "sub-hvnex-plc",
        parentId: "cat-electronics",
        name: "HVNEX – PLC Controller",
        slug: "hvnex-plc-controllers",
        groupName: "Electronics",
      },
      {
        id: "sub-hvnex-buck",
        parentId: "cat-electronics",
        name: "HVNEX – DC-DC Buck Converters",
        slug: "hvnex-buck-converters",
        groupName: "Electronics",
      },
    ];

    for (const sc of subcategories) {
      await client.query(
        `INSERT INTO categories (id, parent_id, name, slug, group_name, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, TRUE, $6, $6)
         ON CONFLICT (id) DO UPDATE SET
           parent_id = EXCLUDED.parent_id,
           name = EXCLUDED.name,
           slug = EXCLUDED.slug,
           group_name = EXCLUDED.group_name,
           updated_at = EXCLUDED.updated_at;`,
        [sc.id, sc.parentId, sc.name, sc.slug, sc.groupName, now],
      );
    }

    // 3. Seed Products and Variants from canonical data
    let insertedProducts = 0;
    let insertedVariants = 0;

    let prodsToSeed = canonicalReferenceProducts;
    if (!prodsToSeed || prodsToSeed.length === 0) {
      try {
        const fs = await import("node:fs");
        const path = await import("node:path");
        const jsonPath = path.resolve(process.cwd(), "src/data/reference-products.json");
        if (fs.existsSync(jsonPath)) {
          prodsToSeed = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
        }
      } catch (err) {
        console.warn("[CatalogRepo] Unable to read reference-products.json:", err);
      }
    }

    if (Array.isArray(prodsToSeed) && prodsToSeed.length > 0) {
      for (const p of prodsToSeed) {
        const prodId = p.id || `prod_${p.slug}`;
        const catId = p.subcategory?.id || "sub-screws-flat";
        const brand = p.brand === "VERTEX" ? "HV Vertex" : p.brand || "HV Vertex";
        const material =
          p.specs?.["Material Grade"]?.includes("SS304") || !p.specs?.["Material Grade"]
            ? "SS304"
            : p.specs["Material Grade"];
        const price = Number(p.price) || 0;
        const mrp = Number(p.mrp) || Math.round(price * 1.25);
        const specs = p.specs || {};

        await client.query(
          `INSERT INTO products (
             id, category_id, name, slug, brand, description, material, status,
             specs, unit, price, mrp, in_stock, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', $8, $9, $10, $11, $12, $13, $13)
           ON CONFLICT (id) DO UPDATE SET
             category_id = EXCLUDED.category_id,
             name = EXCLUDED.name,
             slug = EXCLUDED.slug,
             brand = EXCLUDED.brand,
             description = EXCLUDED.description,
             material = EXCLUDED.material,
             specs = EXCLUDED.specs,
             unit = EXCLUDED.unit,
             price = EXCLUDED.price,
             mrp = EXCLUDED.mrp,
             in_stock = EXCLUDED.in_stock,
             updated_at = EXCLUDED.updated_at;`,
          [
            prodId,
            catId,
            p.name,
            p.slug,
            brand,
            p.description || "",
            material,
            JSON.stringify(specs),
            p.unit || "Pack of 50",
            price,
            mrp,
            p.inStock !== false,
            now,
          ],
        );
        insertedProducts++;

        // Variants for this product
        if (Array.isArray(p.variants) && p.variants.length > 0) {
          for (let i = 0; i < p.variants.length; i++) {
            const v = p.variants[i];
            const vId = v.id || `${prodId}_var_${i}`;
            const sku = v.sku || `${p.slug}-${i}`;
            // Extract dimensions
            let threadSize: string | null = null;
            let lengthMm: number | null = null;
            if (v.dimensions) {
              const m = v.dimensions.match(/(M\d+)\s*[x×]\s*(\d+(\.\d+)?)\s*mm/i);
              if (m) {
                threadSize = m[1].toUpperCase();
                lengthMm = parseFloat(m[2]);
              }
            }

            // Extract pack quantity
            let packQty = 100;
            const packMatch = (v.packSize || "").match(/\d+/);
            if (packMatch) packQty = parseInt(packMatch[0], 10);

            const vPrice =
              v.price !== null && v.price !== undefined
                ? Number(v.price)
                : Math.round(price * (1 + i * 0.15));
            const vMrp = Math.round(vPrice * 1.25);
            const stockQty = v.stockQuantity !== undefined ? Number(v.stockQuantity) : 100;

            await client.query(
              `INSERT INTO product_variants (
                 id, product_id, name, sku, thread_size, length_mm, pack_size, pack_quantity, price, mrp, created_at, updated_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
               ON CONFLICT (id) DO UPDATE SET
                 product_id = EXCLUDED.product_id,
                 name = EXCLUDED.name,
                 sku = EXCLUDED.sku,
                 thread_size = EXCLUDED.thread_size,
                 length_mm = EXCLUDED.length_mm,
                 pack_size = EXCLUDED.pack_size,
                 pack_quantity = EXCLUDED.pack_quantity,
                 price = EXCLUDED.price,
                 mrp = EXCLUDED.mrp,
                 updated_at = EXCLUDED.updated_at;`,
              [
                vId,
                prodId,
                v.name || `${p.name} - ${v.dimensions || v.packSize || "Standard"}`,
                sku,
                threadSize,
                lengthMm,
                v.packSize || "Pack of 100",
                packQty,
                vPrice,
                vMrp,
                now,
              ],
            );

            await client.query(
              `INSERT INTO inventory (variant_id, quantity_available, quantity_reserved, reorder_threshold, updated_at)
               VALUES ($1, $2, 0, 10, $3)
               ON CONFLICT (variant_id) DO UPDATE SET quantity_available = EXCLUDED.quantity_available, updated_at = EXCLUDED.updated_at;`,
              [vId, stockQty, now],
            );

            insertedVariants++;
          }
        }
      }
    }

    return {
      seeded: true,
      categoriesCount: rootCategories.length + subcategories.length,
      productsCount: insertedProducts,
      variantsCount: insertedVariants,
    };
  });
}
