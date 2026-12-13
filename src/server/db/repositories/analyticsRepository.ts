import { query } from "../index";

export type AnalyticsDatePreset =
  | "all"
  | "today"
  | "7d"
  | "30d"
  | "month"
  | "year"
  | "custom";

export type AnalyticsGranularity = "daily" | "weekly" | "monthly" | "yearly";

export class AnalyticsValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "AnalyticsValidationError";
  }
}

export interface AnalyticsDateWindow {
  preset: AnalyticsDatePreset;
  startAt: string | null;
  endAt: string | null;
  label: string;
}

export interface AnalyticsOrdersSummary {
  totalOrders: number;
  activeOrders: number;
  paidOrders: number;
  pendingPaymentOrders: number;
  deliveredOrders: number;
  shippedOrders: number;
  pendingOrders: number;
  cancelledOrders: number;
  refundedOrders: number;
  grossRevenue: number;
  netRevenue: number;
  allOrdersAmount: number;
  paidRevenue: number;
  pendingRevenue: number;
  cancelledAmount: number;
  refundedOrderAmount: number;
  averageOrderValue: number;
  cancellationRate: number;
}

export interface AnalyticsPaymentBreakdown {
  prepaidOrders: number;
  prepaidRevenue: number;
  prepaidShare: number;
  codOrders: number;
  codRevenue: number;
  codShare: number;
  totalOrdersCount: number;
  totalRevenue: number;
}

export interface AnalyticsRefundStats {
  totalRefunds: number;
  successfulRefunds: number;
  pendingRefunds: number;
  failedRefunds: number;
  totalRefundedAmount: number;
  pendingRefundAmount: number;
  failedRefundAmount: number;
}

export interface AnalyticsPaymentsStats {
  totalPayments: number;
  paidPayments: number;
  pendingPayments: number;
  failedPayments: number;
  refundedPayments: number;
  capturedAmount: number;
}

export interface AnalyticsCustomerStats {
  totalRegisteredCustomers: number;
  individualCustomers: number;
  b2bCustomers: number;
  activeCustomers: number;
  newCustomersInRange: number;
  orderingCustomersInRange: number;
  repeatCustomersInRange: number;
  topCustomers: Array<{
    name: string;
    email: string;
    orderCount: number;
    totalSpent: number;
  }>;
}

export interface AnalyticsInventorySummary {
  totalProducts: number;
  totalVariants: number;
  totalStockUnits: number;
  totalInventoryValuation: number;
  lowStockVariants: number;
  outOfStockVariants: number;
  categoryShare: Array<{
    id: string;
    name: string;
    slug: string;
    description: string;
    productsCount: number;
    variantsCount: number;
    stockUnits: number;
    valuation: number;
  }>;
}

export interface AnalyticsTimeBucket {
  key: string;
  label: string;
  revenue: number;
  paidRevenue: number;
  orderCount: number;
}

export interface AnalyticsPeriodSummary {
  daily: { revenue: number; orders: number };
  weekly: { revenue: number; orders: number };
  monthly: { revenue: number; orders: number };
  yearly: { revenue: number; orders: number };
}

export interface AnalyticsProductMetric {
  id: string;
  name: string;
  sku: string;
  categoryName: string;
  unitsSold: number;
  revenue: number;
  orderCount: number;
  averagePrice: number;
  sharePercent: number;
}

export interface AnalyticsCategoryMetric {
  categoryName: string;
  unitsSold: number;
  revenue: number;
  orderCount: number;
  sharePercent: number;
}

const VALID_PRESETS = new Set<string>([
  "all",
  "today",
  "7d",
  "30d",
  "month",
  "year",
  "custom",
]);

const VALID_GRANULARITIES = new Set<string>(["daily", "weekly", "monthly", "yearly"]);

export function roundCurrency(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function parseBoundaryDate(raw: string, bound: "start" | "end"): Date {
  const trimmed = raw.trim();
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const parsed = isDateOnly
    ? new Date(`${trimmed}${bound === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z"}`)
    : new Date(trimmed);

  if (Number.isNaN(parsed.getTime())) {
    throw new AnalyticsValidationError(
      `Invalid ${bound === "start" ? "startDate" : "endDate"} parameter.`,
    );
  }
  return parsed;
}

export function resolveAnalyticsDateWindow(input: {
  preset?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  now?: Date;
} = {}): AnalyticsDateWindow {
  const rawPreset =
    typeof input.preset === "string" && input.preset.trim()
      ? input.preset.trim().toLowerCase()
      : input.startDate || input.endDate
        ? "custom"
        : "all";

  if (!VALID_PRESETS.has(rawPreset)) {
    throw new AnalyticsValidationError(
      "Invalid date preset. Allowed values: all, today, 7d, 30d, month, year, custom.",
    );
  }

  const preset = rawPreset as AnalyticsDatePreset;
  const now = input.now ?? new Date();
  const endOfToday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999),
  );

  if (preset === "all") {
    return { preset: "all", startAt: null, endAt: null, label: "All Time" };
  }

  if (preset === "today") {
    const startOfToday = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
    );
    return {
      preset: "today",
      startAt: startOfToday.toISOString(),
      endAt: endOfToday.toISOString(),
      label: "Today",
    };
  }

  if (preset === "7d") {
    const start = new Date(endOfToday.getTime() - 6 * 24 * 60 * 60 * 1000);
    start.setUTCHours(0, 0, 0, 0);
    return {
      preset: "7d",
      startAt: start.toISOString(),
      endAt: endOfToday.toISOString(),
      label: "Last 7 Days",
    };
  }

  if (preset === "30d") {
    const start = new Date(endOfToday.getTime() - 29 * 24 * 60 * 60 * 1000);
    start.setUTCHours(0, 0, 0, 0);
    return {
      preset: "30d",
      startAt: start.toISOString(),
      endAt: endOfToday.toISOString(),
      label: "Last 30 Days",
    };
  }

  if (preset === "month") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
    return {
      preset: "month",
      startAt: start.toISOString(),
      endAt: endOfToday.toISOString(),
      label: "This Month",
    };
  }

  if (preset === "year") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0, 0));
    return {
      preset: "year",
      startAt: start.toISOString(),
      endAt: endOfToday.toISOString(),
      label: "This Year",
    };
  }

  const rawStart = typeof input.startDate === "string" ? input.startDate.trim() : "";
  const rawEnd = typeof input.endDate === "string" ? input.endDate.trim() : "";
  const startDateObj = rawStart ? parseBoundaryDate(rawStart, "start") : null;
  const endDateObj = rawEnd ? parseBoundaryDate(rawEnd, "end") : null;

  if (startDateObj && endDateObj && startDateObj.getTime() > endDateObj.getTime()) {
    throw new AnalyticsValidationError("startDate must be before or equal to endDate.");
  }

  return {
    preset: "custom",
    startAt: startDateObj ? startDateObj.toISOString() : null,
    endAt: endDateObj ? endDateObj.toISOString() : null,
    label: `${rawStart || "Beginning"} to ${rawEnd || "Present"}`,
  };
}

export function normalizeAnalyticsGranularity(raw: unknown): AnalyticsGranularity {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return "daily";
  }
  const clean = String(raw).trim().toLowerCase();
  if (!VALID_GRANULARITIES.has(clean)) {
    throw new AnalyticsValidationError(
      "Invalid granularity. Allowed values: daily, weekly, monthly, yearly.",
    );
  }
  return clean as AnalyticsGranularity;
}

function buildCreatedAtRangeSql(
  alias: string,
  window: AnalyticsDateWindow,
  params: unknown[],
): string {
  const clauses: string[] = [];
  if (window.startAt) {
    params.push(window.startAt);
    clauses.push(`${alias}.created_at >= $${params.length}::timestamptz`);
  }
  if (window.endAt) {
    params.push(window.endAt);
    clauses.push(`${alias}.created_at <= $${params.length}::timestamptz`);
  }
  return clauses.length > 0 ? clauses.join(" AND ") : "";
}

async function queryOrdersAndPaymentsBreakdown(
  window: AnalyticsDateWindow,
  refundStats: AnalyticsRefundStats,
): Promise<{
  ordersSummary: AnalyticsOrdersSummary;
  paymentBreakdown: AnalyticsPaymentBreakdown;
  statusBreakdown: Array<{ status: string; count: number; totalAmount: number }>;
}> {
  const params: unknown[] = [];
  const dateClause = buildCreatedAtRangeSql("o", window, params);
  const whereSql = dateClause ? `WHERE ${dateClause}` : "";

  const aggRes = await query<any>(
    `
    SELECT
      COUNT(*)::int AS total_orders,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED')::int AS active_orders,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(o.payment_status, 'PENDING')) = 'PAID')::int AS paid_orders,
      COUNT(*) FILTER (
        WHERE UPPER(COALESCE(o.payment_status, 'PENDING')) = 'PENDING'
          AND UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'
      )::int AS pending_payment_orders,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(o.order_status, 'PENDING')) = 'DELIVERED')::int AS delivered_orders,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(o.order_status, 'PENDING')) IN ('SHIPPED', 'OUT_FOR_DELIVERY'))::int AS shipped_orders,
      COUNT(*) FILTER (
        WHERE UPPER(COALESCE(o.order_status, 'PENDING')) IN ('PENDING', 'CONFIRMED', 'PROCESSING')
      )::int AS pending_orders,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(o.order_status, 'PENDING')) = 'CANCELLED')::int AS cancelled_orders,
      COUNT(*) FILTER (
        WHERE UPPER(COALESCE(o.payment_status, 'PENDING')) = 'REFUNDED'
           OR UPPER(COALESCE(o.order_status, 'PENDING')) = 'REFUNDED'
      )::int AS refunded_orders,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED' THEN o.total_amount ELSE 0 END), 0)::numeric AS gross_revenue,
      COALESCE(SUM(o.total_amount), 0)::numeric AS all_orders_amount,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(o.payment_status, 'PENDING')) = 'PAID' THEN o.total_amount ELSE 0 END), 0)::numeric AS paid_revenue,
      COALESCE(SUM(
        CASE WHEN UPPER(COALESCE(o.payment_status, 'PENDING')) = 'PENDING'
              AND UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'
        THEN o.total_amount ELSE 0 END
      ), 0)::numeric AS pending_revenue,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(o.order_status, 'PENDING')) = 'CANCELLED' THEN o.total_amount ELSE 0 END), 0)::numeric AS cancelled_amount,
      COALESCE(SUM(
        CASE WHEN UPPER(COALESCE(o.payment_status, 'PENDING')) = 'REFUNDED'
               OR UPPER(COALESCE(o.order_status, 'PENDING')) = 'REFUNDED'
        THEN o.total_amount ELSE 0 END
      ), 0)::numeric AS refunded_order_amount,
      COUNT(*) FILTER (
        WHERE UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'
          AND (UPPER(COALESCE(o.payment_method, '')) LIKE '%COD%' OR UPPER(COALESCE(o.payment_method, '')) LIKE '%CASH ON DELIVERY%')
      )::int AS cod_orders,
      COALESCE(SUM(
        CASE WHEN UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'
              AND (UPPER(COALESCE(o.payment_method, '')) LIKE '%COD%' OR UPPER(COALESCE(o.payment_method, '')) LIKE '%CASH ON DELIVERY%')
        THEN o.total_amount ELSE 0 END
      ), 0)::numeric AS cod_revenue,
      COUNT(*) FILTER (
        WHERE UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'
          AND NOT (UPPER(COALESCE(o.payment_method, '')) LIKE '%COD%' OR UPPER(COALESCE(o.payment_method, '')) LIKE '%CASH ON DELIVERY%')
      )::int AS prepaid_orders,
      COALESCE(SUM(
        CASE WHEN UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'
              AND NOT (UPPER(COALESCE(o.payment_method, '')) LIKE '%COD%' OR UPPER(COALESCE(o.payment_method, '')) LIKE '%CASH ON DELIVERY%')
        THEN o.total_amount ELSE 0 END
      ), 0)::numeric AS prepaid_revenue
    FROM orders o
    ${whereSql};
    `,
    params,
  );

  const r = aggRes.rows[0] || {};
  const totalOrders = Number(r.total_orders || 0);
  const activeOrders = Number(r.active_orders || 0);
  const cancelledOrders = Number(r.cancelled_orders || 0);
  const grossRevenue = roundCurrency(r.gross_revenue);
  const refundedOrderAmount = roundCurrency(r.refunded_order_amount);
  const netRevenue = Math.max(
    0,
    roundCurrency(grossRevenue - refundStats.totalRefundedAmount),
  );
  const averageOrderValue = activeOrders > 0 ? roundCurrency(grossRevenue / activeOrders) : 0;
  const cancellationRate =
    totalOrders > 0 ? roundCurrency((cancelledOrders / totalOrders) * 100) : 0;

  const prepaidOrders = Number(r.prepaid_orders || 0);
  const prepaidRevenue = roundCurrency(r.prepaid_revenue);
  const codOrders = Number(r.cod_orders || 0);
  const codRevenue = roundCurrency(r.cod_revenue);
  const breakdownTotalRev = roundCurrency(prepaidRevenue + codRevenue);

  const statusRes = await query<any>(
    `
    SELECT
      UPPER(COALESCE(o.order_status, 'PENDING')) AS status,
      COUNT(*)::int AS count,
      COALESCE(SUM(o.total_amount), 0)::numeric AS total_amount
    FROM orders o
    ${whereSql}
    GROUP BY UPPER(COALESCE(o.order_status, 'PENDING'))
    ORDER BY count DESC;
    `,
    params,
  );

  return {
    ordersSummary: {
      totalOrders,
      activeOrders,
      paidOrders: Number(r.paid_orders || 0),
      pendingPaymentOrders: Number(r.pending_payment_orders || 0),
      deliveredOrders: Number(r.delivered_orders || 0),
      shippedOrders: Number(r.shipped_orders || 0),
      pendingOrders: Number(r.pending_orders || 0),
      cancelledOrders,
      refundedOrders: Number(r.refunded_orders || 0),
      grossRevenue,
      netRevenue,
      allOrdersAmount: roundCurrency(r.all_orders_amount),
      paidRevenue: roundCurrency(r.paid_revenue),
      pendingRevenue: roundCurrency(r.pending_revenue),
      cancelledAmount: roundCurrency(r.cancelled_amount),
      refundedOrderAmount,
      averageOrderValue,
      cancellationRate,
    },
    paymentBreakdown: {
      prepaidOrders,
      prepaidRevenue,
      prepaidShare: breakdownTotalRev > 0 ? roundCurrency((prepaidRevenue / breakdownTotalRev) * 100) : 0,
      codOrders,
      codRevenue,
      codShare: breakdownTotalRev > 0 ? roundCurrency((codRevenue / breakdownTotalRev) * 100) : 0,
      totalOrdersCount: prepaidOrders + codOrders,
      totalRevenue: breakdownTotalRev,
    },
    statusBreakdown: statusRes.rows.map((row: any) => ({
      status: String(row.status || "PENDING"),
      count: Number(row.count || 0),
      totalAmount: roundCurrency(row.total_amount),
    })),
  };
}

function formatBucketLabel(isoKey: string, granularity: AnalyticsGranularity): string {
  if (granularity === "yearly") return isoKey;
  if (granularity === "monthly") {
    const [year, month] = isoKey.split("-");
    const d = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
    return d.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
  }
  const d = new Date(`${isoKey}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return isoKey;
  const base = d.toLocaleDateString("en-IN", { month: "short", day: "numeric", timeZone: "UTC" });
  return granularity === "weekly" ? `Wk ${base}` : base;
}

async function queryTimeSeries(
  window: AnalyticsDateWindow,
  granularity: AnalyticsGranularity,
): Promise<AnalyticsTimeBucket[]> {
  const params: unknown[] = [];
  const dateClause = buildCreatedAtRangeSql("o", window, params);
  const whereSql = [
    `UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'`,
    ...(dateClause ? [dateClause] : []),
  ].join(" AND ");

  const truncUnit =
    granularity === "yearly"
      ? "year"
      : granularity === "monthly"
        ? "month"
        : granularity === "weekly"
          ? "week"
          : "day";

  const formatPattern =
    granularity === "yearly"
      ? "YYYY"
      : granularity === "monthly"
        ? "YYYY-MM"
        : "YYYY-MM-DD";

  const res = await query<any>(
    `
    SELECT
      TO_CHAR(DATE_TRUNC('${truncUnit}', o.created_at AT TIME ZONE 'UTC'), '${formatPattern}') AS bucket_key,
      COALESCE(SUM(o.total_amount), 0)::numeric AS revenue,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(o.payment_status, 'PENDING')) = 'PAID' THEN o.total_amount ELSE 0 END), 0)::numeric AS paid_revenue,
      COUNT(*)::int AS order_count
    FROM orders o
    WHERE ${whereSql}
    GROUP BY bucket_key
    ORDER BY bucket_key ASC;
    `,
    params,
  );

  return res.rows.map((row: any) => {
    const key = String(row.bucket_key || "");
    return {
      key,
      label: formatBucketLabel(key, granularity),
      revenue: roundCurrency(row.revenue),
      paidRevenue: roundCurrency(row.paid_revenue),
      orderCount: Number(row.order_count || 0),
    };
  });
}

async function queryPeriodSummary(): Promise<AnalyticsPeriodSummary> {
  const res = await query<any>(`
    SELECT
      COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC'))::int AS daily_orders,
      COALESCE(SUM(total_amount) FILTER (WHERE created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC')), 0)::numeric AS daily_revenue,
      COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('week', NOW() AT TIME ZONE 'UTC'))::int AS weekly_orders,
      COALESCE(SUM(total_amount) FILTER (WHERE created_at >= DATE_TRUNC('week', NOW() AT TIME ZONE 'UTC')), 0)::numeric AS weekly_revenue,
      COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('month', NOW() AT TIME ZONE 'UTC'))::int AS monthly_orders,
      COALESCE(SUM(total_amount) FILTER (WHERE created_at >= DATE_TRUNC('month', NOW() AT TIME ZONE 'UTC')), 0)::numeric AS monthly_revenue,
      COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('year', NOW() AT TIME ZONE 'UTC'))::int AS yearly_orders,
      COALESCE(SUM(total_amount) FILTER (WHERE created_at >= DATE_TRUNC('year', NOW() AT TIME ZONE 'UTC')), 0)::numeric AS yearly_revenue
    FROM orders
    WHERE UPPER(COALESCE(order_status, 'PENDING')) != 'CANCELLED';
  `);
  const row = res.rows[0] || {};
  return {
    daily: {
      orders: Number(row.daily_orders || 0),
      revenue: roundCurrency(row.daily_revenue),
    },
    weekly: {
      orders: Number(row.weekly_orders || 0),
      revenue: roundCurrency(row.weekly_revenue),
    },
    monthly: {
      orders: Number(row.monthly_orders || 0),
      revenue: roundCurrency(row.monthly_revenue),
    },
    yearly: {
      orders: Number(row.yearly_orders || 0),
      revenue: roundCurrency(row.yearly_revenue),
    },
  };
}

async function queryRefundsSummary(window: AnalyticsDateWindow): Promise<AnalyticsRefundStats> {
  const params: unknown[] = [];
  const dateClause = buildCreatedAtRangeSql("r", window, params);
  const whereSql = dateClause ? `WHERE ${dateClause}` : "";

  const res = await query<any>(
    `
    SELECT
      COUNT(*)::int AS total_refunds,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(r.status, '')) = 'SUCCESS')::int AS successful_refunds,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(r.status, '')) IN ('REQUESTED', 'PENDING'))::int AS pending_refunds,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(r.status, '')) = 'FAILED')::int AS failed_refunds,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(r.status, '')) = 'SUCCESS' THEN r.amount ELSE 0 END), 0)::numeric AS total_refunded_amount,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(r.status, '')) IN ('REQUESTED', 'PENDING') THEN r.amount ELSE 0 END), 0)::numeric AS pending_refund_amount,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(r.status, '')) = 'FAILED' THEN r.amount ELSE 0 END), 0)::numeric AS failed_refund_amount
    FROM refunds r
    ${whereSql};
    `,
    params,
  );
  const row = res.rows[0] || {};
  return {
    totalRefunds: Number(row.total_refunds || 0),
    successfulRefunds: Number(row.successful_refunds || 0),
    pendingRefunds: Number(row.pending_refunds || 0),
    failedRefunds: Number(row.failed_refunds || 0),
    totalRefundedAmount: roundCurrency(row.total_refunded_amount),
    pendingRefundAmount: roundCurrency(row.pending_refund_amount),
    failedRefundAmount: roundCurrency(row.failed_refund_amount),
  };
}

async function queryPaymentsSummary(window: AnalyticsDateWindow): Promise<AnalyticsPaymentsStats> {
  const params: unknown[] = [];
  const dateClause = buildCreatedAtRangeSql("p", window, params);
  const whereSql = dateClause ? `WHERE ${dateClause}` : "";

  const res = await query<any>(
    `
    SELECT
      COUNT(*)::int AS total_payments,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(p.status, '')) IN ('PAID', 'SUCCESS'))::int AS paid_payments,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(p.status, '')) = 'PENDING')::int AS pending_payments,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(p.status, '')) IN ('FAILED', 'USER_DROPPED', 'EXPIRED', 'CANCELLED'))::int AS failed_payments,
      COUNT(*) FILTER (WHERE UPPER(COALESCE(p.status, '')) = 'REFUNDED')::int AS refunded_payments,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(p.status, '')) IN ('PAID', 'SUCCESS') THEN p.amount ELSE 0 END), 0)::numeric AS captured_amount
    FROM payments p
    ${whereSql};
    `,
    params,
  );
  const row = res.rows[0] || {};
  return {
    totalPayments: Number(row.total_payments || 0),
    paidPayments: Number(row.paid_payments || 0),
    pendingPayments: Number(row.pending_payments || 0),
    failedPayments: Number(row.failed_payments || 0),
    refundedPayments: Number(row.refunded_payments || 0),
    capturedAmount: roundCurrency(row.captured_amount),
  };
}

async function queryCustomerStats(window: AnalyticsDateWindow): Promise<AnalyticsCustomerStats> {
  const userParams: unknown[] = [];
  const userDateClause = buildCreatedAtRangeSql("u", window, userParams);

  const userRes = await query<any>(
    `
    SELECT
      COUNT(*)::int AS total_registered,
      COUNT(*) FILTER (WHERE UPPER(role) = 'CUSTOMER')::int AS individual_customers,
      COUNT(*) FILTER (WHERE UPPER(role) = 'B2B')::int AS b2b_customers,
      COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active_customers,
      COUNT(*) FILTER (WHERE ${userDateClause || "TRUE"})::int AS new_customers_in_range
    FROM users u
    WHERE UPPER(u.role) IN ('CUSTOMER', 'B2B');
    `,
    userParams,
  );

  const orderParams: unknown[] = [];
  const orderDateClause = buildCreatedAtRangeSql("o", window, orderParams);
  const orderWhere = [
    `UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'`,
    ...(orderDateClause ? [orderDateClause] : []),
  ].join(" AND ");

  const orderCustRes = await query<any>(
    `
    SELECT
      COUNT(*)::int AS ordering_customers,
      COUNT(*) FILTER (WHERE order_count > 1)::int AS repeat_customers
    FROM (
      SELECT LOWER(TRIM(o.customer_email)) AS email_key, COUNT(*)::int AS order_count
      FROM orders o
      WHERE ${orderWhere} AND NULLIF(TRIM(o.customer_email), '') IS NOT NULL
      GROUP BY LOWER(TRIM(o.customer_email))
    ) sub;
    `,
    orderParams,
  );

  const topCustRes = await query<any>(
    `
    SELECT
      MAX(o.customer_name) AS name,
      LOWER(TRIM(o.customer_email)) AS email,
      COUNT(*)::int AS order_count,
      COALESCE(SUM(o.total_amount), 0)::numeric AS total_spent
    FROM orders o
    WHERE ${orderWhere} AND NULLIF(TRIM(o.customer_email), '') IS NOT NULL
    GROUP BY LOWER(TRIM(o.customer_email))
    ORDER BY total_spent DESC
    LIMIT 5;
    `,
    orderParams,
  );

  const uRow = userRes.rows[0] || {};
  const cRow = orderCustRes.rows[0] || {};

  return {
    totalRegisteredCustomers: Number(uRow.total_registered || 0),
    individualCustomers: Number(uRow.individual_customers || 0),
    b2bCustomers: Number(uRow.b2b_customers || 0),
    activeCustomers: Number(uRow.active_customers || 0),
    newCustomersInRange: Number(uRow.new_customers_in_range || 0),
    orderingCustomersInRange: Number(cRow.ordering_customers || 0),
    repeatCustomersInRange: Number(cRow.repeat_customers || 0),
    topCustomers: topCustRes.rows.map((r: any) => ({
      name: String(r.name || "Verified Customer"),
      email: String(r.email || ""),
      orderCount: Number(r.order_count || 0),
      totalSpent: roundCurrency(r.total_spent),
    })),
  };
}

async function queryInventoryAndCategorySummary(): Promise<AnalyticsInventorySummary> {
  const invRes = await query<any>(`
    SELECT
      COUNT(DISTINCT p.id)::int AS total_products,
      COUNT(DISTINCT pv.id)::int AS total_variants,
      COALESCE(SUM(COALESCE(i.quantity_available, 0)), 0)::bigint AS total_stock_units,
      COALESCE(SUM(COALESCE(pv.price, p.price, 0) * COALESCE(i.quantity_available, 0)), 0)::numeric AS total_valuation,
      COUNT(DISTINCT CASE WHEN COALESCE(i.quantity_available, 0) <= 0 THEN pv.id END)::int AS out_of_stock_variants,
      COUNT(DISTINCT CASE WHEN COALESCE(i.quantity_available, 0) > 0 AND COALESCE(i.quantity_available, 0) <= COALESCE(i.reorder_threshold, 10) THEN pv.id END)::int AS low_stock_variants
    FROM products p
    LEFT JOIN product_variants pv ON pv.product_id = p.id
    LEFT JOIN inventory i ON i.variant_id = pv.id
    WHERE UPPER(COALESCE(p.status, 'ACTIVE')) != 'ARCHIVED';
  `);

  const catRes = await query<any>(`
    SELECT
      c.id,
      c.name,
      c.slug,
      COALESCE(c.description, '') AS description,
      COUNT(DISTINCT CASE WHEN UPPER(COALESCE(p.status, 'ACTIVE')) != 'ARCHIVED' THEN p.id END)::int AS products_count,
      COUNT(DISTINCT CASE WHEN UPPER(COALESCE(p.status, 'ACTIVE')) != 'ARCHIVED' THEN pv.id END)::int AS variants_count,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(p.status, 'ACTIVE')) != 'ARCHIVED' THEN COALESCE(i.quantity_available, 0) ELSE 0 END), 0)::bigint AS stock_units,
      COALESCE(SUM(CASE WHEN UPPER(COALESCE(p.status, 'ACTIVE')) != 'ARCHIVED' THEN COALESCE(pv.price, p.price, 0) * COALESCE(i.quantity_available, 0) ELSE 0 END), 0)::numeric AS valuation
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    LEFT JOIN product_variants pv ON pv.product_id = p.id
    LEFT JOIN inventory i ON i.variant_id = pv.id
    WHERE COALESCE(c.is_active, TRUE) = TRUE
    GROUP BY c.id, c.name, c.slug, c.description
    ORDER BY products_count DESC, c.name ASC;
  `);

  const iRow = invRes.rows[0] || {};
  return {
    totalProducts: Number(iRow.total_products || 0),
    totalVariants: Number(iRow.total_variants || 0),
    totalStockUnits: Number(iRow.total_stock_units || 0),
    totalInventoryValuation: roundCurrency(iRow.total_valuation),
    lowStockVariants: Number(iRow.low_stock_variants || 0),
    outOfStockVariants: Number(iRow.out_of_stock_variants || 0),
    categoryShare: catRes.rows.map((row: any) => ({
      id: String(row.id),
      name: String(row.name || "Unnamed Category"),
      slug: String(row.slug || "-"),
      description: String(row.description || ""),
      productsCount: Number(row.products_count || 0),
      variantsCount: Number(row.variants_count || 0),
      stockUnits: Number(row.stock_units || 0),
      valuation: roundCurrency(row.valuation),
    })),
  };
}

export async function queryProductAndCategorySales(
  window: AnalyticsDateWindow,
  options: {
    search?: string | undefined;
    category?: string | undefined;
    sortBy?: string | undefined;
    sortOrder?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{
  allProductSalesCount: number;
  productSales: AnalyticsProductMetric[];
  topSelling: AnalyticsProductMetric[];
  leastSelling: AnalyticsProductMetric[];
  categorySales: AnalyticsCategoryMetric[];
  totalCatalogRevenue: number;
  totalUnitsSold: number;
  categoriesList: string[];
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
}> {
  const catalogRes = await query<any>(`
    SELECT
      p.id,
      p.name,
      COALESCE(NULLIF(MIN(pv.sku), ''), UPPER(SUBSTRING(p.slug FROM 1 FOR 16)), 'SKU-GEN') AS primary_sku,
      COALESCE(c.name, 'General') AS category_name
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN product_variants pv ON pv.product_id = p.id
    WHERE UPPER(COALESCE(p.status, 'ACTIVE')) != 'ARCHIVED'
    GROUP BY p.id, p.name, p.slug, c.name;
  `);

  const salesParams: unknown[] = [];
  const dateClause = buildCreatedAtRangeSql("o", window, salesParams);
  const whereSql = [
    `UPPER(COALESCE(o.order_status, 'PENDING')) != 'CANCELLED'`,
    ...(dateClause ? [dateClause] : []),
  ].join(" AND ");

  const salesRes = await query<any>(
    `
    SELECT
      COALESCE(p.id, NULLIF(oi.product_id, ''), NULLIF(oi.sku, ''), oi.product_name) AS product_key,
      MAX(COALESCE(p.name, oi.product_name)) AS product_name,
      MAX(COALESCE(NULLIF(oi.sku, ''), pv_direct.sku, pv_sku.sku, 'SKU-GEN')) AS sku,
      MAX(COALESCE(c.name, 'Industrial Supplies')) AS category_name,
      COALESCE(SUM(oi.quantity), 0)::bigint AS units_sold,
      COALESCE(SUM(oi.line_total), 0)::numeric AS revenue,
      COUNT(DISTINCT oi.order_id)::int AS order_count
    FROM order_items oi
    INNER JOIN orders o ON o.id = oi.order_id
    LEFT JOIN product_variants pv_direct ON pv_direct.id = oi.variant_id
    LEFT JOIN product_variants pv_sku ON oi.variant_id IS NULL AND pv_sku.sku = oi.sku
    LEFT JOIN products p ON p.id = COALESCE(NULLIF(oi.product_id, ''), pv_direct.product_id, pv_sku.product_id)
    LEFT JOIN categories c ON c.id = p.category_id
    WHERE ${whereSql}
    GROUP BY product_key;
    `,
    salesParams,
  );

  const productMap = new Map<
    string,
    {
      id: string;
      name: string;
      sku: string;
      categoryName: string;
      unitsSold: number;
      revenue: number;
      orderCount: number;
    }
  >();

  const categoryNamesSet = new Set<string>();
  for (const row of catalogRes.rows) {
    const id = String(row.id);
    const catName = String(row.category_name || "General");
    categoryNamesSet.add(catName);
    productMap.set(id, {
      id,
      name: String(row.name || "Component"),
      sku: String(row.primary_sku || "SKU-GEN"),
      categoryName: catName,
      unitsSold: 0,
      revenue: 0,
      orderCount: 0,
    });
  }

  let totalCatalogRevenue = 0;
  let totalUnitsSold = 0;

  for (const row of salesRes.rows) {
    const key = String(row.product_key || row.sku || row.product_name);
    const units = Number(row.units_sold || 0);
    const rev = roundCurrency(row.revenue);
    const ordCnt = Number(row.order_count || 0);

    totalUnitsSold += units;
    totalCatalogRevenue = roundCurrency(totalCatalogRevenue + rev);

    const existing = productMap.get(key);
    if (existing) {
      existing.unitsSold += units;
      existing.revenue = roundCurrency(existing.revenue + rev);
      existing.orderCount += ordCnt;
    } else {
      const catName = String(row.category_name || "Industrial Supplies");
      categoryNamesSet.add(catName);
      productMap.set(key, {
        id: key,
        name: String(row.product_name || "Component"),
        sku: String(row.sku || "SKU-GEN"),
        categoryName: catName,
        unitsSold: units,
        revenue: rev,
        orderCount: ordCnt,
      });
    }
  }

  const allMetrics: AnalyticsProductMetric[] = Array.from(productMap.values()).map((p) => ({
    ...p,
    averagePrice: p.unitsSold > 0 ? roundCurrency(p.revenue / p.unitsSold) : 0,
    sharePercent:
      totalCatalogRevenue > 0 ? roundCurrency((p.revenue / totalCatalogRevenue) * 100) : 0,
  }));

  const topSelling = [...allMetrics]
    .filter((p) => p.unitsSold > 0)
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold)
    .slice(0, 5);

  const leastSelling = [...allMetrics]
    .sort((a, b) => a.unitsSold - b.unitsSold || a.revenue - b.revenue)
    .slice(0, 5);

  const categoryAgg = new Map<
    string,
    { categoryName: string; unitsSold: number; revenue: number; orderCount: number }
  >();
  for (const p of allMetrics) {
    if (p.unitsSold <= 0) continue;
    const prev = categoryAgg.get(p.categoryName) || {
      categoryName: p.categoryName,
      unitsSold: 0,
      revenue: 0,
      orderCount: 0,
    };
    prev.unitsSold += p.unitsSold;
    prev.revenue = roundCurrency(prev.revenue + p.revenue);
    prev.orderCount += p.orderCount;
    categoryAgg.set(p.categoryName, prev);
  }

  const categorySales: AnalyticsCategoryMetric[] = Array.from(categoryAgg.values())
    .map((c) => ({
      ...c,
      sharePercent:
        totalCatalogRevenue > 0 ? roundCurrency((c.revenue / totalCatalogRevenue) * 100) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  // Filter, sort & paginate full product-wise sales table
  let filtered = [...allMetrics];
  if (options.search && options.search.trim()) {
    const q = options.search.trim().toLowerCase();
    filtered = filtered.filter(
      (p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q),
    );
  }
  if (options.category && options.category !== "all") {
    const catLower = options.category.trim().toLowerCase();
    filtered = filtered.filter((p) => p.categoryName.toLowerCase() === catLower);
  }

  const sortBy =
    options.sortBy === "units" || options.sortBy === "name" ? options.sortBy : "revenue";
  const sortOrder = options.sortOrder === "asc" ? "asc" : "desc";
  filtered.sort((a, b) => {
    let cmp = 0;
    if (sortBy === "revenue") cmp = a.revenue - b.revenue;
    else if (sortBy === "units") cmp = a.unitsSold - b.unitsSold;
    else cmp = a.name.localeCompare(b.name);
    return sortOrder === "desc" ? -cmp : cmp;
  });

  const page = options.page && options.page >= 1 ? Math.floor(options.page) : 1;
  const limit =
    options.limit && options.limit >= 1 ? Math.min(200, Math.floor(options.limit)) : 20;
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / limit));
  const pagedProducts = filtered.slice((page - 1) * limit, page * limit);

  return {
    allProductSalesCount: allMetrics.length,
    productSales: pagedProducts,
    topSelling,
    leastSelling,
    categorySales,
    totalCatalogRevenue,
    totalUnitsSold,
    categoriesList: Array.from(categoryNamesSet).sort((a, b) => a.localeCompare(b)),
    pagination: { page, limit, totalItems, totalPages },
  };
}

export async function getAdminAnalyticsOverview(
  window: AnalyticsDateWindow,
): Promise<{
  currency: "INR";
  dateRange: AnalyticsDateWindow;
  orders: AnalyticsOrdersSummary;
  payments: AnalyticsPaymentsStats;
  refunds: AnalyticsRefundStats;
  customers: AnalyticsCustomerStats;
  inventory: AnalyticsInventorySummary;
  paymentBreakdown: AnalyticsPaymentBreakdown;
  statusBreakdown: Array<{ status: string; count: number; totalAmount: number }>;
  periodSummary: AnalyticsPeriodSummary;
}> {
  const refunds = await queryRefundsSummary(window);
  const [ordersRes, payments, customers, inventory, periodSummary] = await Promise.all([
    queryOrdersAndPaymentsBreakdown(window, refunds),
    queryPaymentsSummary(window),
    queryCustomerStats(window),
    queryInventoryAndCategorySummary(),
    queryPeriodSummary(),
  ]);

  return {
    currency: "INR",
    dateRange: window,
    orders: ordersRes.ordersSummary,
    payments,
    refunds,
    customers,
    inventory,
    paymentBreakdown: ordersRes.paymentBreakdown,
    statusBreakdown: ordersRes.statusBreakdown,
    periodSummary,
  };
}

export async function getAdminSalesAnalytics(input: {
  window: AnalyticsDateWindow;
  granularity: AnalyticsGranularity;
  productSearch?: string | undefined;
  category?: string | undefined;
  sortBy?: string | undefined;
  sortOrder?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}) {
  const refunds = await queryRefundsSummary(input.window);
  const [ordersRes, payments, customers, timeSeries, periodSummary, productAnalytics] =
    await Promise.all([
      queryOrdersAndPaymentsBreakdown(input.window, refunds),
      queryPaymentsSummary(input.window),
      queryCustomerStats(input.window),
      queryTimeSeries(input.window, input.granularity),
      queryPeriodSummary(),
      queryProductAndCategorySales(input.window, {
        search: input.productSearch,
        category: input.category,
        sortBy: input.sortBy,
        sortOrder: input.sortOrder,
        page: input.page,
        limit: input.limit,
      }),
    ]);

  return {
    currency: "INR" as const,
    dateRange: input.window,
    granularity: input.granularity,
    kpis: ordersRes.ordersSummary,
    periodSummary,
    timeSeries,
    paymentBreakdown: ordersRes.paymentBreakdown,
    statusBreakdown: ordersRes.statusBreakdown,
    refunds,
    payments,
    customers,
    categorySales: productAnalytics.categorySales,
    topSelling: productAnalytics.topSelling,
    leastSelling: productAnalytics.leastSelling,
    productSales: productAnalytics.productSales,
    productPagination: productAnalytics.pagination,
    allProductSalesCount: productAnalytics.allProductSalesCount,
    totalCatalogRevenue: productAnalytics.totalCatalogRevenue,
    totalUnitsSold: productAnalytics.totalUnitsSold,
    categoriesList: productAnalytics.categoriesList,
  };
}
