import { query } from "../index";
import { randomUUID } from "node:crypto";

export interface StoredReview {
  id: string;
  productId: string;
  productName?: string | undefined;
  variantId?: string | undefined;
  customerId?: string | undefined;
  customerName: string;
  customerEmail?: string | undefined;
  rating: number;
  title?: string | undefined;
  comment: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "HIDDEN";
  isVerifiedPurchase: boolean;
  adminNotes?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface CreateReviewInput {
  productId: string;
  variantId?: string | undefined;
  customerId?: string | undefined;
  customerName: string;
  customerEmail?: string | undefined;
  rating: number;
  title?: string | undefined;
  comment: string;
  isVerifiedPurchase?: boolean | undefined;
}

function mapReviewRow(r: any): StoredReview {
  return {
    id: r.id,
    productId: r.product_id,
    productName: r.product_name || undefined,
    variantId: r.variant_id || undefined,
    customerId: r.customer_id || undefined,
    customerName: r.customer_name,
    customerEmail: r.customer_email || undefined,
    rating: Number(r.rating || 5),
    title: r.title || undefined,
    comment: r.comment,
    status: (r.status || "APPROVED").toUpperCase() as any,
    isVerifiedPurchase: Boolean(r.is_verified_purchase),
    adminNotes: r.admin_notes || undefined,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function listReviews(
  params: {
    search?: string | undefined;
    status?: string | undefined;
    rating?: number | undefined;
    productId?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{ reviews: StoredReview[]; total: number }> {
  let where = "WHERE 1=1";
  const values: any[] = [];

  if (params.search && params.search.trim()) {
    values.push(`%${params.search.trim().toLowerCase()}%`);
    where += ` AND (LOWER(r.customer_name) LIKE $${values.length} OR LOWER(r.comment) LIKE $${values.length} OR LOWER(p.name) LIKE $${values.length})`;
  }

  if (params.status && params.status !== "all" && params.status !== "ALL") {
    values.push(params.status.toUpperCase());
    where += ` AND r.status = $${values.length}`;
  }

  if (params.rating && params.rating > 0) {
    values.push(params.rating);
    where += ` AND r.rating = $${values.length}`;
  }

  if (params.productId) {
    values.push(params.productId);
    where += ` AND (r.product_id = $${values.length} OR LOWER(p.slug) = LOWER($${values.length}))`;
  }

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM product_reviews r LEFT JOIN products p ON p.id = r.product_id ${where};`,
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
    `SELECT r.*, p.name AS product_name
     FROM product_reviews r
     LEFT JOIN products p ON p.id = r.product_id
     ${where}
     ORDER BY r.created_at DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
    queryValues,
  );

  return { reviews: res.rows.map(mapReviewRow), total };
}

export async function findReviewById(id: string): Promise<StoredReview | null> {
  const res = await query<any>(
    `SELECT r.*, p.name AS product_name
     FROM product_reviews r
     LEFT JOIN products p ON p.id = r.product_id
     WHERE r.id = $1 LIMIT 1;`,
    [id],
  );
  if (res.rowCount === 0) return null;
  return mapReviewRow(res.rows[0]);
}

export async function createReview(input: CreateReviewInput): Promise<StoredReview> {
  if (!input.productId) throw new Error("Product ID is required.");
  if (!input.customerName) throw new Error("Customer name is required.");
  if (!input.comment) throw new Error("Review comment cannot be empty.");
  const rating = Math.min(5, Math.max(1, Math.round(input.rating || 5)));

  let canonicalProductId = input.productId;
  try {
    const prodRes = await query<{ id: string }>(
      "SELECT id FROM products WHERE id = $1 OR LOWER(slug) = LOWER($1) LIMIT 1;",
      [input.productId.trim()],
    );
    if (prodRes.rowCount && prodRes.rows[0]?.id) {
      canonicalProductId = prodRes.rows[0].id;
    }
  } catch {
    // Fallback in isolated unit tests
  }

  const id = `rev_${Date.now()}_${randomUUID().slice(0, 6)}`;
  const now = new Date();

  const res = await query<any>(
    `INSERT INTO product_reviews (
      id, product_id, variant_id, customer_id, customer_name, customer_email,
      rating, title, comment, status, is_verified_purchase, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, 'APPROVED', $10, $11, $12
    ) RETURNING *;`,
    [
      id,
      canonicalProductId,
      input.variantId || null,
      input.customerId || null,
      input.customerName.trim(),
      input.customerEmail?.trim().toLowerCase() || null,
      rating,
      input.title?.trim() || null,
      input.comment.trim(),
      Boolean(input.isVerifiedPurchase),
      now,
      now,
    ],
  );

  return mapReviewRow(res.rows[0]);
}

export async function moderateReview(
  id: string,
  status: "PENDING" | "APPROVED" | "REJECTED" | "HIDDEN",
  adminNotes: string = "",
): Promise<StoredReview | null> {
  const res = await query<any>(
    `UPDATE product_reviews SET status = $1, admin_notes = $2, updated_at = NOW() WHERE id = $3 RETURNING *;`,
    [status.toUpperCase(), adminNotes.trim() || null, id],
  );
  if (res.rowCount === 0) return null;
  return mapReviewRow(res.rows[0]);
}

export async function deleteReview(id: string): Promise<boolean> {
  const res = await query("DELETE FROM product_reviews WHERE id = $1 RETURNING id;", [id]);
  return (res.rowCount ?? 0) > 0;
}

export async function getProductReviewsSummary(productId: string): Promise<{
  averageRating: number;
  totalReviews: number;
  ratingBreakdown: Record<number, number>;
}> {
  const res = await query<any>(
    `SELECT rating, COUNT(*) AS count
     FROM product_reviews
     WHERE product_id = $1 AND status = 'APPROVED'
     GROUP BY rating;`,
    [productId],
  );

  const breakdown: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let totalCount = 0;
  let sumScore = 0;

  for (const row of res.rows) {
    const r = Number(row.rating);
    const c = Number(row.count);
    if (breakdown[r] !== undefined) {
      breakdown[r] = c;
    }
    totalCount += c;
    sumScore += r * c;
  }

  const averageRating = totalCount > 0 ? Math.round((sumScore / totalCount) * 10) / 10 : 5.0;

  return { averageRating, totalReviews: totalCount, ratingBreakdown: breakdown };
}
