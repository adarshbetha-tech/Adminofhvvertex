import { query, withTransaction } from "../index";
import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";

export type DiscountType = "percentage" | "fixed" | "free_shipping";
export type CouponStatus = "scheduled" | "active" | "inactive" | "expired";
export type PromotionType = "limited_time_unlimited" | "one_time_per_customer" | "standard";
export type DurationPreset =
  "1_day" | "7_days" | "15_days" | "30_days" | "3_months" | "6_months" | "custom";

export interface StoredCoupon {
  id: string;
  code: string;
  name: string;
  campaignName: string;
  description?: string | undefined;
  recipientName?: string | undefined;
  recipientAddress?: string | undefined;
  category: string;
  promotionType: PromotionType;
  durationPreset?: DurationPreset | string | undefined;
  isUnlimited: boolean;
  remainingValidity: string;
  discountType: DiscountType;
  discountValue: number;
  minOrderAmount: number;
  maxDiscountAmount?: number | undefined;
  totalUsageLimit: number;
  totalUsesLimit: number;
  usageLimitPerCustomer: number;
  perCustomerLimit: number;
  timesUsed: number;
  startDate: string;
  validFrom: string;
  expiryDate?: string | undefined;
  validUntil?: string | undefined;
  eligibleProducts: string[];
  eligibleCategories: string[];
  allowedCategories: string[];
  customerRestrictions: string[];
  status: CouponStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCouponInput {
  code: string;
  name?: string | undefined;
  campaignName?: string | undefined;
  description?: string | undefined;
  recipientName?: string | undefined;
  recipientAddress?: string | undefined;
  category?: string | undefined;
  promotionType?: PromotionType | string | undefined;
  durationPreset?: DurationPreset | string | undefined;
  isUnlimited?: boolean | undefined;
  discountType:
    | DiscountType
    | "Percentage"
    | "Fixed"
    | "Free Shipping"
    | "FREE_SHIPPING"
    | "PERCENTAGE"
    | "FIXED";
  discountValue: number;
  minOrderAmount?: number | undefined;
  maxDiscountAmount?: number | undefined;
  totalUsageLimit?: number | undefined;
  totalUsesLimit?: number | undefined;
  usageLimitPerCustomer?: number | undefined;
  perCustomerLimit?: number | undefined;
  startDate?: string | undefined;
  validFrom?: string | undefined;
  expiryDate?: string | undefined;
  validUntil?: string | undefined;
  eligibleProducts?: string[] | undefined;
  eligibleCategories?: string[] | undefined;
  allowedCategories?: string[] | undefined;
  customerRestrictions?: string[] | undefined;
  status?: CouponStatus | string | undefined;
}

export interface CouponRedemption {
  id: string;
  couponId: string;
  couponCode: string;
  customerId?: string | null | undefined;
  customerEmail: string;
  orderId?: string | null | undefined;
  discountAmount: number;
  redemptionDate: string;
  redemptionStatus: "PENDING" | "COMPLETED" | "CANCELLED";
  createdAt: string;
}

export interface CouponDashboardMetrics {
  totalCoupons: number;
  activeCoupons: number;
  scheduledCoupons: number;
  expiredCoupons: number;
  inactiveCoupons: number;
  collegeCoupons: number;
  generalPromotions: number;
  totalRedemptions: number;
  totalDiscountsGiven: number;
}

export function calculateExpiryFromPreset(
  startDate: Date | string,
  preset: DurationPreset | string,
): Date | null {
  const start = new Date(startDate);
  if (isNaN(start.getTime())) return null;
  const expiry = new Date(start.getTime());

  switch (preset) {
    case "1_day":
      expiry.setDate(expiry.getDate() + 1);
      break;
    case "7_days":
      expiry.setDate(expiry.getDate() + 7);
      break;
    case "15_days":
      expiry.setDate(expiry.getDate() + 15);
      break;
    case "30_days":
      expiry.setDate(expiry.getDate() + 30);
      break;
    case "3_months":
      expiry.setMonth(expiry.getMonth() + 3);
      break;
    case "6_months":
      expiry.setMonth(expiry.getMonth() + 6);
      break;
    case "custom":
    default:
      return null;
  }
  return expiry;
}

export function getRemainingValidityText(
  validFrom?: string | null,
  validUntil?: string | null,
): string {
  const now = Date.now();
  if (validFrom && new Date(validFrom).getTime() > now) {
    const diffMs = new Date(validFrom).getTime() - now;
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    return diffDays === 1
      ? "Scheduled (starts tomorrow)"
      : `Scheduled (starts in ${diffDays} days)`;
  }
  if (!validUntil) {
    return "Unlimited / No expiry";
  }
  const diffMs = new Date(validUntil).getTime() - now;
  if (diffMs <= 0) {
    const expiredDaysAgo = Math.floor(Math.abs(diffMs) / (1000 * 60 * 60 * 24));
    return expiredDaysAgo === 0
      ? "Expired today"
      : `Expired ${expiredDaysAgo} day${expiredDaysAgo > 1 ? "s" : ""} ago`;
  }
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays > 0) {
    return `${diffDays} day${diffDays > 1 ? "s" : ""} remaining`;
  }
  return `${diffHours} hour${diffHours > 1 ? "s" : ""} remaining`;
}

function normalizeDiscountType(t?: string): DiscountType {
  const clean = (t || "").toLowerCase().replace(/[\s_-]+/g, "");
  if (clean === "freeshipping" || clean === "free_shipping") return "free_shipping";
  if (clean === "fixed") return "fixed";
  return "percentage";
}

function normalizePromotionType(p?: string): PromotionType {
  const clean = (p || "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .trim();
  if (
    clean === "limited_time_unlimited" ||
    clean === "limited_time" ||
    clean === "unlimited_time_bound"
  ) {
    return "limited_time_unlimited";
  }
  if (clean === "one_time_per_customer" || clean === "one_time" || clean === "single_use") {
    return "one_time_per_customer";
  }
  return "standard";
}

function normalizeStatus(
  s?: string,
  validFrom?: string | null,
  validUntil?: string | null,
  timesUsed?: number,
  totalUsesLimit?: number,
  isUnlimited?: boolean,
): CouponStatus {
  const clean = (s || "").toLowerCase().trim();
  if (clean === "inactive" || clean === "disabled") return "inactive";

  const now = Date.now();
  if (validUntil && new Date(validUntil).getTime() < now) {
    return "expired";
  }
  if (
    !isUnlimited &&
    typeof timesUsed === "number" &&
    typeof totalUsesLimit === "number" &&
    timesUsed >= totalUsesLimit
  ) {
    return "expired";
  }
  if (clean === "expired") return "expired";

  if (validFrom && new Date(validFrom).getTime() > now) {
    return "scheduled";
  }

  return "active";
}

function parseJsonArray(val: any): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
    } catch {
      return val
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function mapCouponRow(r: any): StoredCoupon {
  const name = r.campaign_name || r.name || r.code;
  const discountType = normalizeDiscountType(r.discount_type);
  const promotionType = normalizePromotionType(r.promotion_type);
  const isUnlimited = Boolean(r.is_unlimited || promotionType === "limited_time_unlimited");
  const timesUsed = Number(r.times_used || 0);
  const totalUsesLimit = Number(r.total_uses_limit ?? 100);
  const perCustomerLimit = Number(
    r.per_customer_limit ?? (promotionType === "one_time_per_customer" ? 1 : 1),
  );

  const validFrom = r.valid_from ? new Date(r.valid_from).toISOString() : new Date().toISOString();
  const validUntil = r.valid_until ? new Date(r.valid_until).toISOString() : undefined;
  const status = normalizeStatus(
    r.status,
    r.valid_from,
    r.valid_until,
    timesUsed,
    totalUsesLimit,
    isUnlimited,
  );
  const remainingValidity = getRemainingValidityText(r.valid_from, r.valid_until);

  const eligibleProducts = parseJsonArray(r.eligible_products);
  const eligibleCategories = parseJsonArray(r.allowed_categories);

  return {
    id: r.id,
    code: r.code,
    name,
    campaignName: name,
    description: r.description || undefined,
    recipientName: r.recipient_name || undefined,
    recipientAddress: r.recipient_address || undefined,
    category: r.category || "regular",
    promotionType,
    durationPreset: r.duration_preset || undefined,
    isUnlimited,
    remainingValidity,
    discountType,
    discountValue: Number(r.discount_value || 0),
    minOrderAmount: Number(r.min_order_amount || 0),
    maxDiscountAmount: r.max_discount_amount != null ? Number(r.max_discount_amount) : undefined,
    totalUsageLimit: isUnlimited ? 999999999 : totalUsesLimit,
    totalUsesLimit: isUnlimited ? 999999999 : totalUsesLimit,
    usageLimitPerCustomer: perCustomerLimit,
    perCustomerLimit,
    timesUsed,
    startDate: validFrom,
    validFrom,
    expiryDate: validUntil,
    validUntil,
    eligibleProducts,
    eligibleCategories,
    allowedCategories: eligibleCategories,
    customerRestrictions: parseJsonArray(r.customer_restrictions),
    status,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

function mapRedemptionRow(r: any): CouponRedemption {
  return {
    id: r.id,
    couponId: r.coupon_id,
    couponCode: r.coupon_code,
    customerId: r.customer_id || undefined,
    customerEmail: r.customer_email,
    orderId: r.order_id || undefined,
    discountAmount: Number(r.discount_amount || 0),
    redemptionDate: r.redemption_date
      ? new Date(r.redemption_date).toISOString()
      : new Date().toISOString(),
    redemptionStatus: (r.redemption_status || "COMPLETED").toUpperCase() as any,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
  };
}

export async function listCoupons(
  params: {
    search?: string | undefined;
    status?: string | undefined;
    category?: string | undefined;
    discountType?: string | undefined;
    promotionType?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{ coupons: StoredCoupon[]; total: number }> {
  let where = "WHERE 1=1";
  const values: any[] = [];

  if (params.search && params.search.trim()) {
    values.push(`%${params.search.trim().toLowerCase()}%`);
    where += ` AND (LOWER(code) LIKE $${values.length} OR LOWER(campaign_name) LIKE $${values.length} OR LOWER(COALESCE(description, '')) LIKE $${values.length})`;
  }

  if (params.status && params.status !== "all" && params.status !== "ALL") {
    const s = params.status.toLowerCase();
    if (s === "expired") {
      where += ` AND ((valid_until IS NOT NULL AND valid_until < NOW()) OR (is_unlimited = false AND times_used >= total_uses_limit) OR status = 'expired')`;
    } else if (s === "scheduled") {
      where += ` AND (status = 'active' OR status = 'ACTIVE') AND valid_from > NOW()`;
    } else if (s === "active") {
      where += ` AND (status = 'active' OR status = 'ACTIVE') AND (valid_from IS NULL OR valid_from <= NOW()) AND (valid_until IS NULL OR valid_until >= NOW()) AND (is_unlimited = true OR times_used < total_uses_limit)`;
    } else if (s === "inactive" || s === "disabled") {
      where += ` AND (status = 'disabled' OR status = 'inactive' OR status = 'INACTIVE')`;
    }
  }

  if (params.discountType && params.discountType !== "all") {
    values.push(normalizeDiscountType(params.discountType));
    where += ` AND LOWER(discount_type) = $${values.length}`;
  }

  if (params.category && params.category !== "all") {
    values.push(params.category.toLowerCase().replace(/[\s_-]+/g, "_"));
    where += ` AND (LOWER(category) = $${values.length} OR LOWER(REPLACE(category, ' ', '_')) = $${values.length})`;
  }

  if (params.promotionType && params.promotionType !== "all") {
    values.push(normalizePromotionType(params.promotionType));
    where += ` AND LOWER(promotion_type) = $${values.length}`;
  }

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM coupons ${where};`,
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
    `SELECT * FROM coupons ${where} ORDER BY created_at DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
    queryValues,
  );

  return { coupons: res.rows.map(mapCouponRow), total };
}

export async function findCouponByCode(code: string): Promise<StoredCoupon | null> {
  const clean = code.trim().toUpperCase();
  const res = await query<any>("SELECT * FROM coupons WHERE UPPER(code) = $1 LIMIT 1;", [clean]);
  if (res.rowCount === 0) return null;
  return mapCouponRow(res.rows[0]);
}

export async function findCouponById(id: string): Promise<StoredCoupon | null> {
  const res = await query<any>("SELECT * FROM coupons WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0) return null;
  return mapCouponRow(res.rows[0]);
}

export async function createCoupon(input: CreateCouponInput): Promise<StoredCoupon> {
  const code = input.code.trim().toUpperCase();
  if (!code) throw new Error("Coupon code is required.");

  const discountType = normalizeDiscountType(input.discountType);
  if (discountType !== "free_shipping" && input.discountValue <= 0) {
    throw new Error(
      "Discount value must be greater than zero for percentage or fixed amount discounts.",
    );
  }

  const existing = await findCouponByCode(code);
  if (existing) {
    throw new Error(`A coupon with code '${code}' already exists.`);
  }

  const id = `coup_${Date.now()}_${randomUUID().slice(0, 6)}`;
  const now = new Date();
  const name = (input.name || input.campaignName || code).trim();
  const promotionType = normalizePromotionType(input.promotionType);

  const isUnlimited =
    input.isUnlimited !== undefined
      ? Boolean(input.isUnlimited)
      : promotionType === "limited_time_unlimited";

  const totalUsesLimit = isUnlimited
    ? 999999999
    : Number(input.totalUsageLimit ?? input.totalUsesLimit ?? 100);

  const perCustomerLimit =
    promotionType === "one_time_per_customer"
      ? 1
      : Number(input.usageLimitPerCustomer ?? input.perCustomerLimit ?? 1);

  const eligibleCategories = input.eligibleCategories || input.allowedCategories || [];
  const eligibleProducts = input.eligibleProducts || [];

  const startDate =
    input.startDate || input.validFrom ? new Date(input.startDate || input.validFrom!) : now;

  let expiryDate: Date | null = null;
  if (input.durationPreset && input.durationPreset !== "custom") {
    expiryDate = calculateExpiryFromPreset(startDate, input.durationPreset);
  } else if (input.expiryDate || input.validUntil) {
    expiryDate = new Date(input.expiryDate || input.validUntil!);
  }

  const category = (input.category || "regular")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  const res = await query<any>(
    `INSERT INTO coupons (
      id, code, campaign_name, description, recipient_name, recipient_address, category,
      discount_type, discount_value, min_order_amount, max_discount_amount,
      total_uses_limit, per_customer_limit, times_used, valid_from, valid_until,
      allowed_categories, eligible_products, customer_restrictions, status,
      promotion_type, duration_preset, is_unlimited,
      created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11,
      $12, $13, 0, $14, $15,
      $16, $17, $18, $19,
      $20, $21, $22,
      $23, $24
    ) RETURNING *;`,
    [
      id,
      code,
      name,
      input.description?.trim() || null,
      input.recipientName?.trim() || null,
      input.recipientAddress?.trim() || null,
      category,
      discountType,
      discountType === "free_shipping" ? 0 : input.discountValue,
      input.minOrderAmount || 0,
      input.maxDiscountAmount || null,
      totalUsesLimit,
      perCustomerLimit,
      startDate,
      expiryDate,
      JSON.stringify(eligibleCategories),
      JSON.stringify(eligibleProducts),
      JSON.stringify(input.customerRestrictions || []),
      input.status
        ? input.status === "inactive" || input.status === "disabled"
          ? "disabled"
          : "active"
        : "active",
      promotionType,
      input.durationPreset || (expiryDate ? "custom" : null),
      isUnlimited,
      now,
      now,
    ],
  );

  return mapCouponRow(res.rows[0]);
}

export async function updateCoupon(
  id: string,
  updates: Partial<CreateCouponInput>,
): Promise<StoredCoupon | null> {
  const existing = await findCouponById(id);
  if (!existing) return null;

  const code = updates.code ? updates.code.trim().toUpperCase() : existing.code;
  if (code !== existing.code) {
    const dupCheck = await findCouponByCode(code);
    if (dupCheck && dupCheck.id !== id) {
      throw new Error(`Another coupon already uses the code '${code}'.`);
    }
  }

  const name = (
    updates.name !== undefined
      ? updates.name
      : updates.campaignName !== undefined
        ? updates.campaignName
        : existing.name
  ).trim();
  const description =
    updates.description !== undefined
      ? updates.description
        ? updates.description.trim()
        : null
      : existing.description || null;
  const discountType =
    updates.discountType !== undefined
      ? normalizeDiscountType(updates.discountType)
      : existing.discountType;
  const discountValue =
    updates.discountValue !== undefined ? updates.discountValue : existing.discountValue;
  const minOrderAmount =
    updates.minOrderAmount !== undefined ? updates.minOrderAmount : existing.minOrderAmount;
  const maxDiscountAmount =
    updates.maxDiscountAmount !== undefined
      ? updates.maxDiscountAmount
        ? Number(updates.maxDiscountAmount)
        : null
      : existing.maxDiscountAmount || null;

  const promotionType =
    updates.promotionType !== undefined
      ? normalizePromotionType(updates.promotionType)
      : existing.promotionType;

  const isUnlimited =
    updates.isUnlimited !== undefined
      ? Boolean(updates.isUnlimited)
      : promotionType === "limited_time_unlimited"
        ? true
        : existing.isUnlimited;

  const totalUsesLimit = isUnlimited
    ? 999999999
    : updates.totalUsageLimit !== undefined
      ? Number(updates.totalUsageLimit)
      : updates.totalUsesLimit !== undefined
        ? Number(updates.totalUsesLimit)
        : existing.totalUsageLimit;

  const perCustomerLimit =
    promotionType === "one_time_per_customer"
      ? 1
      : updates.usageLimitPerCustomer !== undefined
        ? Number(updates.usageLimitPerCustomer)
        : updates.perCustomerLimit !== undefined
          ? Number(updates.perCustomerLimit)
          : existing.usageLimitPerCustomer;

  const validFrom =
    updates.startDate !== undefined
      ? updates.startDate
        ? new Date(updates.startDate)
        : new Date(existing.startDate)
      : updates.validFrom !== undefined
        ? updates.validFrom
          ? new Date(updates.validFrom)
          : new Date(existing.startDate)
        : new Date(existing.startDate);

  let validUntil: Date | null = null;
  if (updates.durationPreset && updates.durationPreset !== "custom") {
    validUntil = calculateExpiryFromPreset(validFrom, updates.durationPreset);
  } else if (updates.expiryDate !== undefined) {
    validUntil = updates.expiryDate ? new Date(updates.expiryDate) : null;
  } else if (updates.validUntil !== undefined) {
    validUntil = updates.validUntil ? new Date(updates.validUntil) : null;
  } else {
    validUntil = existing.expiryDate ? new Date(existing.expiryDate) : null;
  }

  const category =
    updates.category !== undefined
      ? updates.category
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, "_")
      : existing.category;

  const eligibleCategories =
    updates.eligibleCategories !== undefined
      ? updates.eligibleCategories
      : updates.allowedCategories !== undefined
        ? updates.allowedCategories
        : existing.eligibleCategories;
  const eligibleProducts =
    updates.eligibleProducts !== undefined ? updates.eligibleProducts : existing.eligibleProducts;
  const customerRestrictions =
    updates.customerRestrictions !== undefined
      ? updates.customerRestrictions
      : existing.customerRestrictions;
  const status =
    updates.status !== undefined
      ? updates.status.toLowerCase() === "inactive" || updates.status.toLowerCase() === "disabled"
        ? "disabled"
        : updates.status.toLowerCase() === "expired"
          ? "expired"
          : "active"
      : existing.status === "inactive"
        ? "disabled"
        : existing.status;

  const durationPreset = updates.durationPreset || (validUntil ? "custom" : null);
  const now = new Date();

  const res = await query<any>(
    `UPDATE coupons SET
      code = $1,
      campaign_name = $2,
      description = $3,
      discount_type = $4,
      discount_value = $5,
      min_order_amount = $6,
      max_discount_amount = $7,
      total_uses_limit = $8,
      per_customer_limit = $9,
      valid_from = $10,
      valid_until = $11,
      allowed_categories = $12,
      eligible_products = $13,
      customer_restrictions = $14,
      status = $15,
      category = $16,
      promotion_type = $17,
      duration_preset = $18,
      is_unlimited = $19,
      updated_at = $20
    WHERE id = $21 RETURNING *;`,
    [
      code,
      name,
      description,
      discountType,
      discountType === "free_shipping" ? 0 : discountValue,
      minOrderAmount,
      maxDiscountAmount,
      totalUsesLimit,
      perCustomerLimit,
      validFrom,
      validUntil,
      JSON.stringify(eligibleCategories),
      JSON.stringify(eligibleProducts),
      JSON.stringify(customerRestrictions),
      status,
      category,
      promotionType,
      durationPreset,
      isUnlimited,
      now,
      id,
    ],
  );

  return mapCouponRow(res.rows[0]);
}

/**
 * Extends the validity date of an existing coupon by days or preset.
 */
export async function extendCouponExpiry(
  id: string,
  options: {
    daysToAdd?: number | undefined;
    newExpiryDate?: string | Date | undefined;
    preset?: DurationPreset | string | undefined;
  },
): Promise<StoredCoupon | null> {
  const coupon = await findCouponById(id);
  if (!coupon) return null;

  let newExpiry: Date;
  if (options.newExpiryDate) {
    newExpiry = new Date(options.newExpiryDate);
  } else if (options.preset) {
    const baseDate =
      coupon.expiryDate && new Date(coupon.expiryDate).getTime() > Date.now()
        ? new Date(coupon.expiryDate)
        : new Date();
    const calculated = calculateExpiryFromPreset(baseDate, options.preset);
    if (!calculated) throw new Error(`Invalid duration preset: ${options.preset}`);
    newExpiry = calculated;
  } else if (typeof options.daysToAdd === "number" && options.daysToAdd > 0) {
    const baseDate =
      coupon.expiryDate && new Date(coupon.expiryDate).getTime() > Date.now()
        ? new Date(coupon.expiryDate)
        : new Date();
    newExpiry = new Date(baseDate.getTime() + options.daysToAdd * 24 * 60 * 60 * 1000);
  } else {
    throw new Error("Must specify daysToAdd, newExpiryDate, or preset to extend coupon expiry.");
  }

  const res = await query<any>(
    `UPDATE coupons SET
       valid_until = $1,
       status = CASE WHEN status = 'expired' THEN 'active' ELSE status END,
       updated_at = NOW()
     WHERE id = $2 RETURNING *;`,
    [newExpiry, id],
  );

  return mapCouponRow(res.rows[0]);
}

export class CouponHasRedemptionsError extends Error {
  readonly code = "COUPON_HAS_REDEMPTIONS";
  readonly status = 409;
  constructor(
    message = "Cannot delete coupon because it has redemption or usage history. Disable it (status='disabled') instead.",
  ) {
    super(message);
    this.name = "CouponHasRedemptionsError";
  }
}

export async function releaseCouponRedemptionForOrderTx(
  client: PoolClient,
  orderId: string,
): Promise<number> {
  const cancelledRes = await client.query<{ id: string; coupon_id: string }>(
    `UPDATE coupon_redemptions
     SET redemption_status = 'CANCELLED'
     WHERE order_id = $1 AND redemption_status = 'COMPLETED'
     RETURNING id, coupon_id;`,
    [orderId],
  );

  if (!cancelledRes.rowCount || cancelledRes.rowCount === 0) {
    return 0;
  }

  for (const row of cancelledRes.rows) {
    await client.query(
      `UPDATE coupons
       SET times_used = GREATEST(0, times_used - 1), updated_at = NOW()
       WHERE id = $1;`,
      [row.coupon_id],
    );
  }

  return cancelledRes.rowCount;
}

export async function deleteCoupon(id: string): Promise<boolean> {
  try {
    const res = await query("DELETE FROM coupons WHERE id = $1 RETURNING id;", [id]);
    return (res.rowCount ?? 0) > 0;
  } catch (err: any) {
    if (err?.code === "23503") {
      throw new CouponHasRedemptionsError();
    }
    throw err;
  }
}

export async function toggleCouponStatus(
  id: string,
  newStatus: "active" | "inactive",
): Promise<StoredCoupon | null> {
  const dbStatus = newStatus === "active" ? "active" : "disabled";
  const res = await query<any>(
    "UPDATE coupons SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *;",
    [dbStatus, id],
  );
  if (res.rowCount === 0) return null;
  return mapCouponRow(res.rows[0]);
}

/**
 * Retrieves aggregate Coupon Dashboard metrics.
 */
export async function getCouponDashboardMetrics(): Promise<CouponDashboardMetrics> {
  const couponsAgg = await query<any>(`
    SELECT
      COUNT(*) AS total_coupons,
      COUNT(CASE WHEN (status = 'active' OR status = 'ACTIVE') AND (valid_from IS NULL OR valid_from <= NOW()) AND (valid_until IS NULL OR valid_until >= NOW()) AND (is_unlimited = true OR times_used < total_uses_limit) THEN 1 END) AS active_coupons,
      COUNT(CASE WHEN (status = 'active' OR status = 'ACTIVE') AND valid_from > NOW() THEN 1 END) AS scheduled_coupons,
      COUNT(CASE WHEN (valid_until IS NOT NULL AND valid_until < NOW()) OR (is_unlimited = false AND times_used >= total_uses_limit) OR status = 'expired' THEN 1 END) AS expired_coupons,
      COUNT(CASE WHEN status = 'disabled' OR status = 'inactive' OR status = 'INACTIVE' THEN 1 END) AS inactive_coupons,
      COUNT(CASE WHEN LOWER(category) = 'college_promotion' OR LOWER(category) = 'college promotion' THEN 1 END) AS college_coupons,
      COUNT(CASE WHEN LOWER(category) = 'general_promotion' OR LOWER(category) = 'general promotion' THEN 1 END) AS general_promotions
    FROM coupons;
  `);

  const redemptionsAgg = await query<any>(`
    SELECT
      COALESCE(COUNT(*), 0) AS total_redemptions,
      COALESCE(SUM(discount_amount), 0) AS total_discounts_given
    FROM coupon_redemptions;
  `);

  const cRow = couponsAgg.rows[0] || {};
  const rRow = redemptionsAgg.rows[0] || {};

  return {
    totalCoupons: parseInt(cRow.total_coupons || "0", 10),
    activeCoupons: parseInt(cRow.active_coupons || "0", 10),
    scheduledCoupons: parseInt(cRow.scheduled_coupons || "0", 10),
    expiredCoupons: parseInt(cRow.expired_coupons || "0", 10),
    inactiveCoupons: parseInt(cRow.inactive_coupons || "0", 10),
    collegeCoupons: parseInt(cRow.college_coupons || "0", 10),
    generalPromotions: parseInt(cRow.general_promotions || "0", 10),
    totalRedemptions: parseInt(rRow.total_redemptions || "0", 10),
    totalDiscountsGiven: Math.round(Number(rRow.total_discounts_given || 0) * 100) / 100,
  };
}

export interface ValidateCouponInput {
  code: string;
  subtotal: number;
  customerEmail?: string | undefined;
  customerId?: string | undefined;
  shippingFee?: number | undefined;
  items?:
    | Array<{
        productId?: string | undefined;
        slug?: string | undefined;
        sku?: string | undefined;
        category?: string | undefined;
        unitPrice?: number | undefined;
        quantity?: number | undefined;
      }>
    | undefined;
}

export interface CouponValidationResult {
  valid: boolean;
  coupon?: StoredCoupon | undefined;
  discountAmount: number;
  shippingFee: number;
  finalTotal: number;
  freeShipping: boolean;
  error?: string | undefined;
}

/**
 * Authoritative backend coupon validation for checkout and payment creation.
 * Strictly calculates exact discount amounts and enforces all business constraints.
 */
export async function validateCouponForOrder(
  inputOrCode: string | ValidateCouponInput,
  legacySubtotal?: number,
  legacyEmail?: string,
): Promise<CouponValidationResult> {
  const input: ValidateCouponInput =
    typeof inputOrCode === "string"
      ? {
          code: inputOrCode,
          subtotal: legacySubtotal || 0,
          customerEmail: legacyEmail,
        }
      : inputOrCode;

  const rawCode = String(input.code || "").trim();
  const subtotal = Math.max(0, Number(input.subtotal || 0));
  const rawShipping = typeof input.shippingFee === "number" ? input.shippingFee : 49;

  if (!rawCode) {
    return {
      valid: false,
      discountAmount: 0,
      shippingFee: rawShipping,
      finalTotal: subtotal + rawShipping,
      freeShipping: false,
      error: "Coupon code is required.",
    };
  }

  const coupon = await findCouponByCode(rawCode);
  if (!coupon) {
    return {
      valid: false,
      discountAmount: 0,
      shippingFee: rawShipping,
      finalTotal: subtotal + rawShipping,
      freeShipping: false,
      error: `Coupon code '${rawCode}' not found.`,
    };
  }

  // 1. Status check
  if (coupon.status === "inactive") {
    return {
      valid: false,
      discountAmount: 0,
      shippingFee: rawShipping,
      finalTotal: subtotal + rawShipping,
      freeShipping: false,
      error: `Coupon '${coupon.code}' is currently inactive.`,
    };
  }

  const now = Date.now();

  // 2. Start date check (Scheduled)
  if (coupon.startDate && new Date(coupon.startDate).getTime() > now) {
    return {
      valid: false,
      discountAmount: 0,
      shippingFee: rawShipping,
      finalTotal: subtotal + rawShipping,
      freeShipping: false,
      error: `Coupon '${coupon.code}' is not yet active. Scheduled to start on ${new Date(coupon.startDate).toLocaleDateString("en-IN")}.`,
    };
  }

  // 3. Expiry date check
  if (coupon.expiryDate && new Date(coupon.expiryDate).getTime() < now) {
    return {
      valid: false,
      discountAmount: 0,
      shippingFee: rawShipping,
      finalTotal: subtotal + rawShipping,
      freeShipping: false,
      error: `Coupon '${coupon.code}' has expired on ${new Date(coupon.expiryDate).toLocaleDateString("en-IN")}.`,
    };
  }

  // 4. Global usage limit check (Bypassed if isUnlimited is true)
  if (!coupon.isUnlimited && coupon.timesUsed >= coupon.totalUsageLimit) {
    return {
      valid: false,
      discountAmount: 0,
      shippingFee: rawShipping,
      finalTotal: subtotal + rawShipping,
      freeShipping: false,
      error: `Coupon '${coupon.code}' has reached its total usage limit.`,
    };
  }

  // 5. Per-customer usage limit check (Only COMPLETED redemptions count)
  const customerEmail = (input.customerEmail || "").trim().toLowerCase();
  const customerId = input.customerId || null;
  if (customerEmail || customerId) {
    const custRedeemRes = await query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM coupon_redemptions
       WHERE coupon_id = $1 AND (
         ($2::varchar IS NOT NULL AND LOWER(customer_email) = LOWER($2)) OR
         ($3::varchar IS NOT NULL AND customer_id = $3)
       ) AND redemption_status = 'COMPLETED';`,
      [coupon.id, customerEmail || null, customerId],
    );
    const usedByCustomer = parseInt(custRedeemRes.rows[0]?.count || "0", 10);
    if (usedByCustomer >= coupon.usageLimitPerCustomer) {
      if (coupon.promotionType === "one_time_per_customer") {
        return {
          valid: false,
          discountAmount: 0,
          shippingFee: rawShipping,
          finalTotal: subtotal + rawShipping,
          freeShipping: false,
          error:
            "This is a one-time promotional coupon that has already been redeemed by your account.",
        };
      }
      return {
        valid: false,
        discountAmount: 0,
        shippingFee: rawShipping,
        finalTotal: subtotal + rawShipping,
        freeShipping: false,
        error: `You have already used coupon '${coupon.code}' the maximum allowed number of times (${coupon.usageLimitPerCustomer} redemption${coupon.usageLimitPerCustomer > 1 ? "s" : ""}).`,
      };
    }
  }

  // 6. Minimum order amount check
  if (subtotal < coupon.minOrderAmount) {
    return {
      valid: false,
      discountAmount: 0,
      shippingFee: rawShipping,
      finalTotal: subtotal + rawShipping,
      freeShipping: false,
      error: `Coupon '${coupon.code}' requires a minimum order amount of ₹${coupon.minOrderAmount}. Current subtotal is ₹${subtotal.toFixed(2)}.`,
    };
  }

  // 7. Customer restrictions check (e.g., specific commercial emails)
  if (coupon.customerRestrictions && coupon.customerRestrictions.length > 0) {
    if (!customerEmail) {
      return {
        valid: false,
        discountAmount: 0,
        shippingFee: rawShipping,
        finalTotal: subtotal + rawShipping,
        freeShipping: false,
        error: `Coupon '${coupon.code}' requires you to sign in with an eligible account.`,
      };
    }
    const isAllowed = coupon.customerRestrictions.some((r) => r.toLowerCase() === customerEmail);
    if (!isAllowed) {
      return {
        valid: false,
        discountAmount: 0,
        shippingFee: rawShipping,
        finalTotal: subtotal + rawShipping,
        freeShipping: false,
        error: `Coupon '${coupon.code}' is restricted to specific commercial accounts.`,
      };
    }
  }

  // 8. Product and Category eligibility check
  if (input.items && input.items.length > 0) {
    if (coupon.eligibleProducts && coupon.eligibleProducts.length > 0) {
      const matchProduct = input.items.some((it) => {
        const sku = (it.sku || "").toLowerCase();
        const pId = (it.productId || "").toLowerCase();
        const slug = (it.slug || "").toLowerCase();
        return coupon.eligibleProducts.some((ep) => {
          const cleanEp = ep.toLowerCase();
          return cleanEp === sku || cleanEp === pId || cleanEp === slug;
        });
      });
      if (!matchProduct) {
        return {
          valid: false,
          discountAmount: 0,
          shippingFee: rawShipping,
          finalTotal: subtotal + rawShipping,
          freeShipping: false,
          error: `Coupon '${coupon.code}' is only valid for qualifying products.`,
        };
      }
    }

    if (coupon.eligibleCategories && coupon.eligibleCategories.length > 0) {
      const matchCategory = input.items.some((it) => {
        const cat = (it.category || "").toLowerCase();
        return coupon.eligibleCategories.some((ec) => ec.toLowerCase() === cat);
      });
      if (!matchCategory) {
        return {
          valid: false,
          discountAmount: 0,
          shippingFee: rawShipping,
          finalTotal: subtotal + rawShipping,
          freeShipping: false,
          error: `Coupon '${coupon.code}' is only valid for qualifying product categories.`,
        };
      }
    }
  }

  // 9. Calculate discount based on authoritative discount type
  let discountAmount = 0;
  let finalShipping = rawShipping;
  let isFreeShipping = false;

  if (coupon.discountType === "free_shipping") {
    isFreeShipping = true;
    finalShipping = 0;
    discountAmount = 0;
  } else if (coupon.discountType === "percentage") {
    discountAmount = (subtotal * coupon.discountValue) / 100;
    if (coupon.maxDiscountAmount && discountAmount > coupon.maxDiscountAmount) {
      discountAmount = coupon.maxDiscountAmount;
    }
    discountAmount = Math.min(discountAmount, subtotal);
  } else {
    // Fixed amount discount
    discountAmount = Math.min(coupon.discountValue, subtotal);
  }

  discountAmount = Math.round(discountAmount * 100) / 100;
  const finalTotal = isFreeShipping
    ? subtotal
    : Math.max(0, Math.round((subtotal + finalShipping - discountAmount) * 100) / 100);

  return {
    valid: true,
    coupon,
    discountAmount,
    shippingFee: finalShipping,
    finalTotal,
    freeShipping: isFreeShipping,
  };
}

/**
 * Atomically records a coupon redemption and increments the coupon usage counter.
 * Uses idempotency guard (UNIQUE constraint on coupon_id + order_id) to prevent duplicate redemptions.
 */
export async function recordCouponRedemption(params: {
  couponId: string;
  couponCode: string;
  orderId: string;
  customerId?: string | null | undefined;
  customerEmail: string;
  discountAmount: number;
}): Promise<{ success: boolean; alreadyRedeemed: boolean; redemptionId?: string; error?: string }> {
  return withTransaction(async (client) => {
    // 1. Check if already recorded for this order (idempotency guard)
    let resolvedOrderId: string | null = null;
    if (params.orderId) {
      const orderCheck = await client.query("SELECT id FROM orders WHERE id = $1 LIMIT 1;", [
        params.orderId,
      ]);
      if (orderCheck.rowCount && orderCheck.rowCount > 0) {
        resolvedOrderId = params.orderId;
      }
    }

    if (resolvedOrderId) {
      const existing = await client.query(
        "SELECT id FROM coupon_redemptions WHERE coupon_id = $1 AND order_id = $2 LIMIT 1;",
        [params.couponId, resolvedOrderId],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        return { success: true, alreadyRedeemed: true, redemptionId: existing.rows[0].id };
      }
    }

    const redemptionId = `red_${Date.now()}_${randomUUID().slice(0, 8)}`;
    const now = new Date();

    // 2. Insert into coupon_redemptions
    await client.query(
      `INSERT INTO coupon_redemptions (
        id, coupon_id, coupon_code, customer_id, customer_email, order_id,
        discount_amount, redemption_date, redemption_status, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'COMPLETED', $9);`,
      [
        redemptionId,
        params.couponId,
        params.couponCode.toUpperCase().trim(),
        params.customerId || null,
        params.customerEmail.toLowerCase().trim(),
        resolvedOrderId,
        params.discountAmount,
        now,
        now,
      ],
    );

    // 3. Atomically increment times_used in coupons
    await client.query(
      "UPDATE coupons SET times_used = times_used + 1, updated_at = NOW() WHERE id = $1;",
      [params.couponId],
    );

    // 4. Also insert into coupon_usages for backward compatibility
    await client
      .query(
        `INSERT INTO coupon_usages (id, coupon_id, order_id, customer_id, customer_email, discount_applied, used_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING;`,
        [
          redemptionId,
          params.couponId,
          resolvedOrderId,
          params.customerId || null,
          params.customerEmail.toLowerCase().trim(),
          params.discountAmount,
          now,
        ],
      )
      .catch(() => {});

    return { success: true, alreadyRedeemed: false, redemptionId };
  });
}

/**
 * Lists coupon redemptions for audit and reporting.
 */
export async function listCouponRedemptions(
  params: {
    couponId?: string | undefined;
    customerEmail?: string | undefined;
    orderId?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{ redemptions: CouponRedemption[]; total: number }> {
  let where = "WHERE 1=1";
  const values: any[] = [];

  if (params.couponId) {
    values.push(params.couponId);
    where += ` AND coupon_id = $${values.length}`;
  }

  if (params.customerEmail) {
    values.push(params.customerEmail.toLowerCase().trim());
    where += ` AND LOWER(customer_email) = $${values.length}`;
  }

  if (params.orderId) {
    values.push(params.orderId);
    where += ` AND order_id = $${values.length}`;
  }

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM coupon_redemptions ${where};`,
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
    `SELECT * FROM coupon_redemptions ${where} ORDER BY redemption_date DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
    queryValues,
  );

  return { redemptions: res.rows.map(mapRedemptionRow), total };
}

// Legacy alias
export const recordCouponUsage = async (
  couponId: string,
  orderId: string,
  customerId: string | null,
  customerEmail: string,
  discountApplied: number,
) => {
  const coupon = await findCouponById(couponId);
  return recordCouponRedemption({
    couponId,
    couponCode: coupon?.code || "UNKNOWN",
    orderId,
    customerId,
    customerEmail,
    discountAmount: discountApplied,
  });
};
