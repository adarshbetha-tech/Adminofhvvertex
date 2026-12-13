import React, { Suspense, lazy, useState, useEffect, useMemo, useCallback } from "react";
import {
  AlertTriangle,
  Award,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  IndianRupee,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  TrendingUp,
  Truck,
  Users,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  DataTable,
  EmptyState,
  ErrorState,
  FilterBar,
  PageHeader,
  StatCard,
  StatusBadge,
  type AdminColumnDef,
} from "../components/ui";
import {
  getAdminAnalyticsSales,
  getAdminAnalyticsProducts,
} from "../services/adminApi";
import { useToast } from "../context/ToastContext";
import { formatINR } from "../utils/formatters";

const DashboardRevenueChart = lazy(
  () => import("../components/DashboardRevenueChart"),
);

export interface SalesAnalyticsProps {
  onNavigateOrders?: ((filter?: any) => void) | undefined;
}

type DatePreset =
  | "today"
  | "7d"
  | "30d"
  | "month"
  | "year"
  | "all"
  | "custom";
type Granularity = "daily" | "weekly" | "monthly" | "yearly";

interface ProductSalesMetric {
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

export default function SalesAnalytics({
  onNavigateOrders,
}: SalesAnalyticsProps) {
  const toast = useToast();
  const [analytics, setAnalytics] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Date Filtering State
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [customStartDate, setCustomStartDate] = useState<string>("");
  const [customEndDate, setCustomEndDate] = useState<string>("");

  // Chart Granularity State
  const [chartGranularity, setChartGranularity] =
    useState<Granularity>("daily");

  // Product Search / Filter / Pagination (server-aggregated)
  const [productSearch, setProductSearch] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [productSortBy, setProductSortBy] = useState<
    "revenue" | "units" | "name"
  >("revenue");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [productPage, setProductPage] = useState<number>(1);
  const [productPageSize, setProductPageSize] = useState<number>(10);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await getAdminAnalyticsSales({
        preset: datePreset,
        ...(datePreset === "custom" && customStartDate ? { startDate: customStartDate } : {}),
        ...(datePreset === "custom" && customEndDate ? { endDate: customEndDate } : {}),
        granularity: chartGranularity,
        ...(productSearch.trim() ? { productSearch: productSearch.trim() } : {}),
        ...(categoryFilter !== "all" ? { category: categoryFilter } : {}),
        sortBy: productSortBy,
        sortOrder,
        page: productPage,
        limit: productPageSize,
      });
      setAnalytics(res);
    } catch (err: any) {
      setAnalytics(null);
      setError(err?.message || "Failed to load sales analytics data.");
    } finally {
      setLoading(false);
    }
  }, [
    datePreset,
    customStartDate,
    customEndDate,
    chartGranularity,
    productSearch,
    categoryFilter,
    productSortBy,
    sortOrder,
    productPage,
    productPageSize,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const dateRangeLabel = useMemo(() => {
    if (analytics?.dateRange?.label) return analytics.dateRange.label;
    if (datePreset === "today") return "Today";
    if (datePreset === "7d") return "Last 7 Days";
    if (datePreset === "30d") return "Last 30 Days";
    if (datePreset === "month") return "This Month";
    if (datePreset === "year") return "This Year";
    if (datePreset === "custom") {
      return `${customStartDate || "Beginning"} to ${customEndDate || "Present"}`;
    }
    return "All Time";
  }, [analytics?.dateRange?.label, datePreset, customStartDate, customEndDate]);

  const kpis = analytics?.kpis || {
    totalOrders: 0,
    activeOrders: 0,
    paidOrders: 0,
    pendingPaymentOrders: 0,
    deliveredOrders: 0,
    shippedOrders: 0,
    pendingOrders: 0,
    cancelledOrders: 0,
    refundedOrders: 0,
    grossRevenue: 0,
    netRevenue: 0,
    paidRevenue: 0,
    pendingRevenue: 0,
    cancelledAmount: 0,
    refundedOrderAmount: 0,
    averageOrderValue: 0,
    cancellationRate: 0,
  };

  const chartData = useMemo(
    () => (Array.isArray(analytics?.timeSeries) ? analytics.timeSeries : []),
    [analytics?.timeSeries],
  );

  const categorySales = useMemo(
    () => (Array.isArray(analytics?.categorySales) ? analytics.categorySales : []),
    [analytics?.categorySales],
  );

  const bestSelling: ProductSalesMetric[] = useMemo(
    () => (Array.isArray(analytics?.topSelling) ? analytics.topSelling : []),
    [analytics?.topSelling],
  );

  const leastSelling: ProductSalesMetric[] = useMemo(
    () => (Array.isArray(analytics?.leastSelling) ? analytics.leastSelling : []),
    [analytics?.leastSelling],
  );

  const paginatedProductSales: ProductSalesMetric[] = useMemo(
    () => (Array.isArray(analytics?.productSales) ? analytics.productSales : []),
    [analytics?.productSales],
  );

  const productPagination = analytics?.productPagination || {
    page: productPage,
    limit: productPageSize,
    totalItems: paginatedProductSales.length,
    totalPages: Math.max(1, Math.ceil(paginatedProductSales.length / productPageSize)),
  };

  const allProductSalesCount = Number(
    analytics?.allProductSalesCount ?? productPagination.totalItems ?? paginatedProductSales.length,
  );

  const categoriesList: string[] = useMemo(
    () => (Array.isArray(analytics?.categoriesList) ? analytics.categoriesList : []),
    [analytics?.categoriesList],
  );

  const paymentBreakdown = analytics?.paymentBreakdown || {
    prepaidOrders: 0,
    prepaidRevenue: 0,
    prepaidShare: 0,
    codOrders: 0,
    codRevenue: 0,
    codShare: 0,
    totalOrdersCount: 0,
    totalRevenue: 0,
  };

  const refunds = analytics?.refunds || {
    totalRefunds: 0,
    successfulRefunds: 0,
    pendingRefunds: 0,
    failedRefunds: 0,
    totalRefundedAmount: 0,
    pendingRefundAmount: 0,
    failedRefundAmount: 0,
  };

  const customers = analytics?.customers || {
    totalRegisteredCustomers: 0,
    individualCustomers: 0,
    b2bCustomers: 0,
    activeCustomers: 0,
    newCustomersInRange: 0,
    orderingCustomersInRange: 0,
    repeatCustomersInRange: 0,
    topCustomers: [],
  };

  // Exportable Sales Reports (RFC 4180 Compliant CSV Download)
  const handleExportSalesReport = async () => {
    let exportProducts = paginatedProductSales;
    if (productPagination.totalItems > paginatedProductSales.length) {
      try {
        const fullProdRes = await getAdminAnalyticsProducts({
          preset: datePreset,
          ...(datePreset === "custom" && customStartDate ? { startDate: customStartDate } : {}),
          ...(datePreset === "custom" && customEndDate ? { endDate: customEndDate } : {}),
          ...(productSearch.trim() ? { search: productSearch.trim() } : {}),
          ...(categoryFilter !== "all" ? { category: categoryFilter } : {}),
          sortBy: productSortBy,
          sortOrder,
          page: 1,
          limit: 200,
        });
        if (Array.isArray(fullProdRes?.productSales)) {
          exportProducts = fullProdRes.productSales;
        }
      } catch {
        // Fall back to currently loaded page rows if export detail fetch fails
      }
    }

    const escapeCsv = (val: any) => `"${String(val ?? "").replace(/"/g, '""')}"`;
    const lines: string[] = [];

    lines.push(escapeCsv("HV VERTEX DETAILED SALES ANALYTICS REPORT"));
    lines.push(
      `${escapeCsv("Generated Date:")},${escapeCsv(new Date().toISOString())}`,
    );
    lines.push(
      `${escapeCsv("Selected Timeframe:")},${escapeCsv(dateRangeLabel)}`,
    );
    lines.push("");

    lines.push(escapeCsv("EXECUTIVE METRICS"));
    lines.push(`${escapeCsv("Metric")},${escapeCsv("Value")}`);
    lines.push(
      `${escapeCsv("Gross Revenue")},${escapeCsv(formatINR(kpis.grossRevenue))}`,
    );
    lines.push(
      `${escapeCsv("Paid Revenue")},${escapeCsv(formatINR(kpis.paidRevenue))}`,
    );
    lines.push(
      `${escapeCsv("Refunded Amount")},${escapeCsv(formatINR(refunds.totalRefundedAmount))}`,
    );
    lines.push(
      `${escapeCsv("Net Revenue")},${escapeCsv(formatINR(kpis.netRevenue))}`,
    );
    lines.push(
      `${escapeCsv("Total Orders Placed")},${escapeCsv(kpis.totalOrders)}`,
    );
    lines.push(
      `${escapeCsv("Average Order Value (AOV)")},${escapeCsv(formatINR(kpis.averageOrderValue))}`,
    );
    lines.push(
      `${escapeCsv("Delivered Orders")},${escapeCsv(kpis.deliveredOrders)}`,
    );
    lines.push(
      `${escapeCsv("Shipped Orders")},${escapeCsv(kpis.shippedOrders)}`,
    );
    lines.push(
      `${escapeCsv("Pending Orders")},${escapeCsv(kpis.pendingOrders)}`,
    );
    lines.push(
      `${escapeCsv("Cancelled Orders")},${escapeCsv(kpis.cancelledOrders)}`,
    );
    lines.push(
      `${escapeCsv("Cancellation Rate (%)")},${escapeCsv(`${Number(kpis.cancellationRate || 0).toFixed(2)}%`)}`,
    );
    lines.push("");

    lines.push(escapeCsv("PAYMENT METHOD SUMMARY"));
    lines.push(
      `${escapeCsv("Channel")},${escapeCsv("Order Count")},${escapeCsv("Revenue (INR)")},${escapeCsv("Share (%)")}`,
    );
    lines.push(
      `${escapeCsv("Prepaid / Online")},${escapeCsv(paymentBreakdown.prepaidOrders)},${escapeCsv(Number(paymentBreakdown.prepaidRevenue || 0).toFixed(2))},${escapeCsv(`${Number(paymentBreakdown.prepaidShare || 0).toFixed(2)}%`)}`,
    );
    lines.push(
      `${escapeCsv("Cash on Delivery (COD)")},${escapeCsv(paymentBreakdown.codOrders)},${escapeCsv(Number(paymentBreakdown.codRevenue || 0).toFixed(2))},${escapeCsv(`${Number(paymentBreakdown.codShare || 0).toFixed(2)}%`)}`,
    );
    lines.push("");

    lines.push(escapeCsv("SALES BY CATEGORY"));
    lines.push(
      `${escapeCsv("Category")},${escapeCsv("Units Sold")},${escapeCsv("Revenue (INR)")},${escapeCsv("Share (%)")}`,
    );
    for (const c of categorySales) {
      lines.push(
        `${escapeCsv(c.categoryName)},${escapeCsv(c.unitsSold)},${escapeCsv(Number(c.revenue || 0).toFixed(2))},${escapeCsv(`${Number(c.sharePercent || 0).toFixed(2)}%`)}`,
      );
    }
    lines.push("");

    lines.push(escapeCsv("SALES BY PRODUCT DETAIL"));
    lines.push(
      `${escapeCsv("Product Name")},${escapeCsv("SKU")},${escapeCsv("Category")},${escapeCsv("Units Sold")},${escapeCsv("Revenue (INR)")},${escapeCsv("Avg Price (INR)")},${escapeCsv("Revenue Share (%)")}`,
    );
    for (const p of exportProducts) {
      lines.push(
        [
          escapeCsv(p.name),
          escapeCsv(p.sku),
          escapeCsv(p.categoryName),
          escapeCsv(p.unitsSold),
          escapeCsv(Number(p.revenue || 0).toFixed(2)),
          escapeCsv(Number(p.averagePrice || 0).toFixed(2)),
          escapeCsv(`${Number(p.sharePercent || 0).toFixed(2)}%`),
        ].join(","),
      );
    }

    const csvContent = lines.join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `vertex-sales-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(
      "Sales Analytics RFC 4180 CSV export downloaded successfully.",
    );
  };

  const productSalesColumns = useMemo<AdminColumnDef<ProductSalesMetric>[]>(
    () => [
      {
        id: "name",
        header: "Product",
        accessorFn: (row) => row.name,
        cell: (ctx) => (
          <span className="font-medium text-foreground">
            {ctx.row.original.name}
          </span>
        ),
      },
      {
        id: "sku",
        header: "Primary SKU",
        accessorFn: (row) => row.sku,
        cell: (ctx) => (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
            {ctx.row.original.sku}
          </code>
        ),
      },
      {
        id: "category",
        header: "Category",
        accessorFn: (row) => row.categoryName,
        cell: (ctx) => (
          <Badge variant="outline" className="font-normal">
            {ctx.row.original.categoryName}
          </Badge>
        ),
      },
      {
        id: "unitsSold",
        header: "Units Sold",
        accessorFn: (row) => row.unitsSold,
        cell: (ctx) => (
          <span className="font-semibold tabular-nums text-foreground">
            {Number(ctx.row.original.unitsSold || 0).toLocaleString("en-IN")}
          </span>
        ),
      },
      {
        id: "averagePrice",
        header: "Avg Price",
        accessorFn: (row) => row.averagePrice,
        cell: (ctx) => (
          <span className="tabular-nums text-muted-foreground">
            {formatINR(ctx.row.original.averagePrice)}
          </span>
        ),
      },
      {
        id: "revenue",
        header: "Total Revenue",
        accessorFn: (row) => row.revenue,
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <span
              className={cn(
                "font-semibold tabular-nums",
                p.revenue > 0 ? "text-primary" : "text-foreground",
              )}
            >
              {formatINR(p.revenue)}
            </span>
          );
        },
      },
      {
        id: "sharePercent",
        header: "Revenue Share",
        accessorFn: (row) => row.sharePercent,
        cell: (ctx) => (
          <Badge variant="outline" className="font-mono text-xs">
            {Number(ctx.row.original.sharePercent || 0).toFixed(1)}%
          </Badge>
        ),
      },
    ],
    [],
  );

  const hasProductFilters = Boolean(
    productSearch.trim() || categoryFilter !== "all",
  );

  const handleClearProductFilters = () => {
    setProductSearch("");
    setCategoryFilter("all");
    setProductPage(1);
  };

  return (
    <div className="space-y-6" data-testid="sales-analytics-page">
      <PageHeader
        title="Sales Analytics"
        description="Full-database sales volume, revenue trends, product performance, refunds, and customer metrics."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadData()}
              disabled={loading}
              title="Refresh analytics data"
            >
              <RefreshCw
                className={cn("h-4 w-4", loading && "animate-spin")}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
            <Button
              type="button"
              onClick={() => void handleExportSalesReport()}
              data-testid="export-sales-csv-btn"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Export Sales Report (CSV)</span>
            </Button>
          </>
        }
      />

      {/* Date Range Filtering Bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3 sm:p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Time Period:
          </span>
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Date range presets"
          >
            {[
              { id: "all", label: "All Time" },
              { id: "today", label: "Today" },
              { id: "7d", label: "Last 7 Days" },
              { id: "30d", label: "Last 30 Days" },
              { id: "month", label: "This Month" },
              { id: "year", label: "This Year" },
              { id: "custom", label: "Custom Range" },
            ].map((preset) => (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant={datePreset === preset.id ? "default" : "outline"}
                onClick={() => {
                  setDatePreset(preset.id as DatePreset);
                  setProductPage(1);
                }}
                data-testid={`date-preset-${preset.id}`}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>

        {datePreset === "custom" && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="custom-start-date" className="text-xs">
                From:
              </Label>
              <Input
                id="custom-start-date"
                type="date"
                className="h-8 w-auto bg-background text-sm"
                value={customStartDate}
                onChange={(e) => {
                  setCustomStartDate(e.target.value);
                  setProductPage(1);
                }}
                data-testid="custom-start-date-input"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <Label htmlFor="custom-end-date" className="text-xs">
                To:
              </Label>
              <Input
                id="custom-end-date"
                type="date"
                className="h-8 w-auto bg-background text-sm"
                value={customEndDate}
                onChange={(e) => {
                  setCustomEndDate(e.target.value);
                  setProductPage(1);
                }}
                data-testid="custom-end-date-input"
              />
            </div>
          </div>
        )}

        <div className="text-xs text-muted-foreground">
          Active Filter: <strong className="text-foreground">{dateRangeLabel}</strong> (
          {Number(kpis.totalOrders || 0).toLocaleString("en-IN")} orders)
        </div>
      </div>

      {error && (
        <ErrorState
          compact
          title="Could not load sales analytics."
          message={error}
          onRetry={() => void loadData()}
          testId="sales-analytics-error"
          retryTestId="sales-analytics-retry"
        />
      )}

      {/* Top Executive KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <StatCard
          testId="kpi-total-revenue"
          label="Gross Revenue"
          value={formatINR(kpis.grossRevenue)}
          hint={`Net: ${formatINR(kpis.netRevenue)} · Paid: ${formatINR(kpis.paidRevenue)}`}
          icon={IndianRupee}
          loading={loading}
        />
        <StatCard
          testId="kpi-total-orders"
          label="Total Orders"
          value={Number(kpis.totalOrders || 0).toLocaleString("en-IN")}
          hint={`Paid: ${kpis.paidOrders} · Pending: ${kpis.pendingPaymentOrders}`}
          icon={ShoppingBag}
          loading={loading}
        />
        <StatCard
          testId="kpi-aov"
          label="Average Order Value"
          value={formatINR(kpis.averageOrderValue)}
          hint="Per non-cancelled order"
          icon={TrendingUp}
          loading={loading}
        />
        <StatCard
          testId="kpi-delivered-orders"
          label="Delivered Orders"
          value={Number(kpis.deliveredOrders || 0).toLocaleString("en-IN")}
          changeTone="positive"
          change={
            kpis.totalOrders > 0
              ? `${((kpis.deliveredOrders / kpis.totalOrders) * 100).toFixed(0)}% completion`
              : "0%"
          }
          icon={CheckCircle2}
          loading={loading}
        />
        <StatCard
          testId="kpi-shipped-orders"
          label="In Transit (Shipped)"
          value={Number(kpis.shippedOrders || 0).toLocaleString("en-IN")}
          hint="With courier tracking"
          icon={Truck}
          loading={loading}
        />
        <StatCard
          testId="kpi-pending-orders"
          label="Pending / Processing"
          value={Number(kpis.pendingOrders || 0).toLocaleString("en-IN")}
          hint="Awaiting dispatch"
          icon={Clock}
          loading={loading}
        />
        <StatCard
          testId="kpi-cancelled-orders"
          label="Cancelled / Refunded"
          value={`${kpis.cancelledOrders} / ${kpis.refundedOrders}`}
          changeTone={kpis.cancelledOrders > 0 ? "negative" : "neutral"}
          change={`${Number(kpis.cancellationRate || 0).toFixed(1)}% cancel · ${formatINR(refunds.totalRefundedAmount)} refunded`}
          icon={XCircle}
          loading={loading}
        />
      </div>

      {/* Revenue Trajectory Chart */}
      <Card data-testid="revenue-chart-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Revenue &amp; Orders Trend
            </CardTitle>
            <CardDescription>
              Server-aggregated {chartGranularity} curve ({chartData.length} intervals)
            </CardDescription>
          </div>

          <div
            className="inline-flex rounded-md border border-border bg-muted p-0.5"
            role="group"
            aria-label="Chart granularity"
          >
            {(["daily", "weekly", "monthly", "yearly"] as const).map((granularity) => (
              <button
                key={granularity}
                type="button"
                onClick={() => setChartGranularity(granularity)}
                data-testid={`granularity-${granularity}`}
                className={cn(
                  "rounded px-3 py-1 text-xs font-medium capitalize transition-colors",
                  chartGranularity === granularity
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {granularity}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5">
          {chartData.length === 0 ? (
            <EmptyState
              icon={<BarChart3 className="h-5 w-5" />}
              title="No Sales Recorded In This Period"
              description="Adjust the date range filter above to view historical sales data."
              className="py-10"
            />
          ) : (
            <Suspense
              fallback={<Skeleton className="h-[280px] w-full rounded-md" />}
            >
              <DashboardRevenueChart buckets={chartData} />
            </Suspense>
          )}
        </CardContent>
      </Card>

      {/* Two Column Section: Category Breakdown & Payment Channels / Refunds / Customers */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card data-testid="category-sales-card">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-border pb-4">
            <CardTitle className="text-base font-semibold">
              Sales by Category
            </CardTitle>
            <StatusBadge
              tone="info"
              label={`${categorySales.length} Active Categories`}
            />
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            {categorySales.length === 0 ? (
              <EmptyState
                title="No category sales recorded"
                description="No category revenue recorded in this timeframe."
                className="py-8"
              />
            ) : (
              <div className="space-y-4">
                {categorySales.map((cat: any) => (
                  <div key={cat.categoryName} className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-foreground">
                        {cat.categoryName}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        <strong className="font-semibold text-foreground">
                          {formatINR(cat.revenue)}
                        </strong>{" "}
                        ({cat.unitsSold} units · {Number(cat.sharePercent || 0).toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{
                          width: `${Math.min(100, Math.max(3, Number(cat.sharePercent || 0)))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="payment-telemetry-card">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle className="text-base font-semibold">
              Payment Channels, Refunds &amp; Customers
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 p-4 sm:p-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-muted/40 p-3.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Prepaid / Digital
                </div>
                <div className="mt-1 font-display text-xl font-bold tabular-nums text-primary">
                  {formatINR(paymentBreakdown.prepaidRevenue)}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {paymentBreakdown.prepaidOrders} orders (
                  {Number(paymentBreakdown.prepaidShare || 0).toFixed(1)}% share)
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/40 p-3.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Cash on Delivery
                </div>
                <div className="mt-1 font-display text-xl font-bold tabular-nums text-foreground">
                  {formatINR(paymentBreakdown.codRevenue)}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {paymentBreakdown.codOrders} orders (
                  {Number(paymentBreakdown.codShare || 0).toFixed(1)}% share)
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                  <RotateCcw className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  <span>Refunds Summary</span>
                </div>
                <div className="mt-1 text-muted-foreground">
                  Completed: <strong className="text-foreground">{formatINR(refunds.totalRefundedAmount)}</strong> ({refunds.successfulRefunds}/{refunds.totalRefunds})
                </div>
                <div className="text-muted-foreground">
                  Pending: {formatINR(refunds.pendingRefundAmount)} ({refunds.pendingRefunds})
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Users className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  <span>Customer Telemetry</span>
                </div>
                <div className="mt-1 text-muted-foreground">
                  Registered: <strong className="text-foreground">{customers.totalRegisteredCustomers}</strong> (B2B: {customers.b2bCustomers})
                </div>
                <div className="text-muted-foreground">
                  Ordering: {customers.orderingCustomersInRange} · Repeat: {customers.repeatCustomersInRange}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs">
              <div className="flex justify-between gap-2 text-foreground">
                <span>Cancellation Frequency:</span>
                <strong>
                  {kpis.cancelledOrders} orders (
                  {Number(kpis.cancellationRate || 0).toFixed(1)}%)
                </strong>
              </div>
              <div className="flex justify-between gap-2 text-foreground">
                <span>Cancelled Order Value:</span>
                <strong className="text-destructive">
                  {formatINR(kpis.cancelledAmount)}
                </strong>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Best-Selling & Slow-Moving Leaders */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card data-testid="best-selling-card">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Award className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Top 5 Best-Selling Products</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            {bestSelling.length === 0 ? (
              <EmptyState
                title="No sales completed"
                description="No product sales completed in this period."
                className="py-8"
              />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table
                  className="w-full border-collapse text-left text-sm"
                  aria-label="Best selling products"
                >
                  <thead className="border-b border-border bg-muted/60 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th scope="col" className="w-12 px-3 py-2.5 font-semibold">Rank</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">
                        Product &amp; SKU
                      </th>
                      <th scope="col" className="px-3 py-2.5 text-center font-semibold">
                        Units
                      </th>
                      <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                        Revenue
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-card">
                    {bestSelling.map((prod, idx) => (
                      <tr key={prod.id} className="hover:bg-muted/40">
                        <td className="px-3 py-2.5">
                          <StatusBadge
                            tone={
                              idx === 0
                                ? "warning"
                                : idx === 1
                                  ? "success"
                                  : "neutral"
                            }
                            label={`#${idx + 1}`}
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-foreground">
                            {prod.name}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            <code className="font-mono">{prod.sku}</code> ·{" "}
                            {prod.categoryName}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-center font-semibold tabular-nums">
                          {prod.unitsSold}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-primary">
                          {formatINR(prod.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="least-selling-card">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <AlertTriangle
                className="h-4 w-4 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <span>Slow-Moving &amp; Dead Stock Watchlist</span>
            </CardTitle>
            <CardDescription>
              Lowest unit velocity items requiring review
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            <div className="overflow-x-auto rounded-lg border border-border">
              <table
                className="w-full border-collapse text-left text-sm"
                aria-label="Slow-moving products"
              >
                <thead className="border-b border-border bg-muted/60 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Product &amp; SKU
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">Category</th>
                    <th scope="col" className="px-3 py-2.5 text-center font-semibold">
                      Units Sold
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                      Revenue
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-card">
                  {leastSelling.map((prod) => (
                    <tr key={prod.id} className="hover:bg-muted/40">
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-foreground">
                          {prod.name}
                        </div>
                        <code className="font-mono text-xs text-muted-foreground">
                          {prod.sku}
                        </code>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {prod.categoryName}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <StatusBadge
                          tone={prod.unitsSold === 0 ? "danger" : "neutral"}
                          label={`${prod.unitsSold} units`}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatINR(prod.revenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Product Sales Breakdown DataTable */}
      <div className="space-y-4">
        <FilterBar
          searchValue={productSearch}
          onSearchChange={(val) => {
            setProductSearch(val);
            setProductPage(1);
          }}
          searchPlaceholder="Search product name or SKU..."
          searchLabel="Search product sales"
          hasActiveFilters={hasProductFilters}
          onClearFilters={handleClearProductFilters}
          filters={
            <>
              <select
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setProductPage(1);
                }}
                aria-label="Filter by category"
              >
                <option value="all">All Categories</option>
                {categoriesList.map((catName) => (
                  <option key={catName} value={catName}>
                    {catName}
                  </option>
                ))}
              </select>

              <select
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={`${productSortBy}-${sortOrder}`}
                onChange={(e) => {
                  const [field, order] = e.target.value.split("-");
                  setProductSortBy(field as any);
                  setSortOrder(order as any);
                  setProductPage(1);
                }}
                aria-label="Sort product sales"
              >
                <option value="revenue-desc">Revenue: High to Low</option>
                <option value="revenue-asc">Revenue: Low to High</option>
                <option value="units-desc">Units Sold: High to Low</option>
                <option value="units-asc">Units Sold: Low to High</option>
                <option value="name-asc">Name: A to Z</option>
              </select>
            </>
          }
        />

        <DataTable
          columns={productSalesColumns}
          data={paginatedProductSales}
          loading={loading}
          skeletonRows={6}
          error={error}
          onRetry={() => void loadData()}
          stickyHeader
          ariaLabel="Sales by product breakdown"
          toolbarLeft={
            <span className="text-xs text-muted-foreground">
              Displaying {paginatedProductSales.length} of{" "}
              {allProductSalesCount} catalog/sold products ({productPagination.totalItems} matching filter)
            </span>
          }
          toolbarRight={
            onNavigateOrders ? (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() => onNavigateOrders("all")}
              >
                View Order Records
              </Button>
            ) : undefined
          }
          emptyTitle="No Product Sales Found"
          emptyDescription={
            hasProductFilters
              ? "No product records matched your search or category filter criteria."
              : "No sales records recorded for products in this timeframe."
          }
          onClearFilters={
            hasProductFilters ? handleClearProductFilters : undefined
          }
          pagination={productPagination}
          pageSizeOptions={[10, 25, 50]}
          onPageChange={setProductPage}
          onPageSizeChange={(s) => {
            setProductPageSize(s);
            setProductPage(1);
          }}
          getRowId={(row) => row.id}
        />
      </div>
    </div>
  );
}
