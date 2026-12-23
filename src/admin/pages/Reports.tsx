import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  ArrowRight,
  Boxes,
  DollarSign,
  Package,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getAdminAnalyticsOverview } from "../services/adminApi";
import { useToast } from "../context/ToastContext";
import { formatINR } from "../utils/formatters";
import {
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  StatCard,
  StatusBadge,
  type AdminColumnDef,
} from "../components/ui";

export interface AdminReportsProps {
  onNavigateSection?: (section: string) => void;
}

type DatePreset = "all" | "today" | "7d" | "30d" | "month" | "year" | "custom";

interface CategoryShareRow {
  id: string;
  name: string;
  slug: string;
  productsCount: number;
  variantsCount: number;
  stockUnits: number;
  valuation: number;
  description: string;
}

interface OrderStatusRow {
  status: string;
  count: number;
  totalAmount: number;
}

export default function AdminReports({ onNavigateSection }: AdminReportsProps = {}) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<any>(null);

  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");

  const loadData = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);
        const res = await getAdminAnalyticsOverview({
          preset: datePreset,
          ...(datePreset === "custom" && customStartDate ? { startDate: customStartDate } : {}),
          ...(datePreset === "custom" && customEndDate ? { endDate: customEndDate } : {}),
        });
        setOverview(res);
        if (isRefresh) {
          toast.success("Reports and PostgreSQL analytics refreshed.");
        }
      } catch (err: any) {
        const msg = (err as any)?.message || "Failed to load reports data.";
        setOverview(null);
        setError(msg);
        if (isRefresh) {
          toast.error(msg);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [datePreset, customStartDate, customEndDate, toast],
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  const inventory = overview?.inventory || {
    totalProducts: 0,
    totalVariants: 0,
    totalStockUnits: 0,
    totalInventoryValuation: 0,
    lowStockVariants: 0,
    outOfStockVariants: 0,
    categoryShare: [],
  };
  const orders = overview?.orders || {
    totalOrders: 0,
    activeOrders: 0,
    paidOrders: 0,
    pendingPaymentOrders: 0,
    cancelledOrders: 0,
    refundedOrders: 0,
    grossRevenue: 0,
    netRevenue: 0,
    averageOrderValue: 0,
  };
  const refunds = overview?.refunds || {
    totalRefunds: 0,
    successfulRefunds: 0,
    pendingRefunds: 0,
    failedRefunds: 0,
    totalRefundedAmount: 0,
  };
  const customers = overview?.customers || {
    totalRegisteredCustomers: 0,
    individualCustomers: 0,
    b2bCustomers: 0,
    newCustomersInRange: 0,
    orderingCustomersInRange: 0,
    repeatCustomersInRange: 0,
  };
  const periodSummary = overview?.periodSummary || {
    daily: { orders: 0, revenue: 0 },
    weekly: { orders: 0, revenue: 0 },
    monthly: { orders: 0, revenue: 0 },
    yearly: { orders: 0, revenue: 0 },
  };

  const categoryRows: CategoryShareRow[] = useMemo(
    () =>
      (Array.isArray(inventory.categoryShare) ? inventory.categoryShare : []).map((c: any) => ({
        id: String(c.id || c.slug || c.name),
        name: c.name || "Unnamed Category",
        slug: c.slug || "-",
        productsCount: Number(c.productsCount || 0),
        variantsCount: Number(c.variantsCount || 0),
        stockUnits: Number(c.stockUnits || 0),
        valuation: Number(c.valuation || 0),
        description: c.description || "",
      })),
    [inventory.categoryShare],
  );

  const statusRows: OrderStatusRow[] = useMemo(
    () =>
      (Array.isArray(overview?.statusBreakdown) ? overview.statusBreakdown : []).map((s: any) => ({
        status: String(s.status || "PENDING"),
        count: Number(s.count || 0),
        totalAmount: Number(s.totalAmount || 0),
      })),
    [overview?.statusBreakdown],
  );

  const categoryColumns = useMemo<AdminColumnDef<CategoryShareRow>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Category",
        cell: (ctx) => (
          <div>
            <div className="font-semibold text-foreground">{ctx.row.original.name}</div>
            <div className="font-mono text-xs text-muted-foreground">{ctx.row.original.slug}</div>
          </div>
        ),
      },
      {
        accessorKey: "productsCount",
        header: "Products & SKUs",
        cell: (ctx) => (
          <span className="font-medium tabular-nums">
            {ctx.row.original.productsCount} Products ({ctx.row.original.variantsCount} SKUs)
          </span>
        ),
      },
      {
        accessorKey: "stockUnits",
        header: "Stock Units",
        cell: (ctx) => (
          <span className="tabular-nums">
            {ctx.row.original.stockUnits.toLocaleString("en-IN")} units
          </span>
        ),
      },
      {
        accessorKey: "valuation",
        header: "Stock Valuation",
        cell: (ctx) => (
          <span className="font-medium tabular-nums">{formatINR(ctx.row.original.valuation)}</span>
        ),
      },
      {
        accessorKey: "description",
        header: "Description",
        enableSorting: false,
        cell: (ctx) => (
          <span className="text-muted-foreground">{ctx.row.original.description || "—"}</span>
        ),
      },
    ],
    [],
  );

  const statusColumns = useMemo<AdminColumnDef<OrderStatusRow>[]>(
    () => [
      {
        accessorKey: "status",
        header: "Order Status",
        cell: (ctx) => <StatusBadge status={ctx.row.original.status} />,
      },
      {
        accessorKey: "count",
        header: "Orders",
        cell: (ctx) => (
          <span className="font-semibold tabular-nums">
            {ctx.row.original.count.toLocaleString("en-IN")}{" "}
            {ctx.row.original.count === 1 ? "order" : "orders"}
          </span>
        ),
      },
      {
        accessorKey: "totalAmount",
        header: "Order Value",
        cell: (ctx) => (
          <span className="font-semibold tabular-nums">
            {formatINR(ctx.row.original.totalAmount)}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6" data-testid="reports-page">
      <PageHeader
        title="Reports"
        description="Full-database financial valuation, order lifecycle breakdown, refunds, and customer summaries."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => loadData(true)}
              disabled={loading || refreshing}
              title="Refresh reports data"
              className="gap-1.5"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
            </Button>
            {onNavigateSection && (
              <Button
                type="button"
                size="sm"
                onClick={() => onNavigateSection("sales-analytics")}
                data-testid="nav-sales-analytics-btn"
                className="gap-1.5"
              >
                <span>Detailed Sales Analytics</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
          </>
        }
      />

      {/* Server-side Date Range Bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3 sm:p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Report Window:
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Report date presets">
            {[
              { id: "all", label: "All Time" },
              { id: "today", label: "Today" },
              { id: "7d", label: "Last 7 Days" },
              { id: "30d", label: "Last 30 Days" },
              { id: "month", label: "This Month" },
              { id: "year", label: "This Year" },
              { id: "custom", label: "Custom" },
            ].map((preset) => (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant={datePreset === preset.id ? "default" : "outline"}
                onClick={() => setDatePreset(preset.id as DatePreset)}
                data-testid={`reports-date-preset-${preset.id}`}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>

        {datePreset === "custom" && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="reports-start-date" className="text-xs">
                From:
              </Label>
              <Input
                id="reports-start-date"
                type="date"
                className="h-8 w-auto bg-background text-sm"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                data-testid="reports-custom-start-date"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <Label htmlFor="reports-end-date" className="text-xs">
                To:
              </Label>
              <Input
                id="reports-end-date"
                type="date"
                className="h-8 w-auto bg-background text-sm"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                data-testid="reports-custom-end-date"
              />
            </div>
          </div>
        )}
      </div>

      {error && !loading && (
        <ErrorState
          title="Could not load reports."
          message={error}
          onRetry={() => loadData(true)}
          testId="reports-error"
          retryTestId="reports-retry"
        />
      )}

      {/* Inventory Valuation, Orders, Refunds & Customer KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Estimated Catalog Valuation"
          value={formatINR(inventory.totalInventoryValuation)}
          hint={`${Number(inventory.totalProducts ?? 0)} products · ${Number(inventory.totalVariants ?? 0)} variants`}
          icon={DollarSign}
          loading={loading}
          testId="reports-kpi-valuation"
        />
        <StatCard
          label="Total Stock Units"
          value={Number(inventory.totalStockUnits || 0).toLocaleString("en-IN")}
          hint={`Low stock: ${Number(inventory.lowStockVariants ?? 0)} · Out: ${Number(inventory.outOfStockVariants ?? 0)}`}
          icon={Boxes}
          loading={loading}
          testId="reports-kpi-stock"
        />
        <StatCard
          label="Recorded Order Volume"
          value={`${Number(orders.totalOrders || 0).toLocaleString("en-IN")} Orders`}
          hint={`Gross: ${formatINR(orders.grossRevenue)} · Paid: ${Number(orders.paidOrders ?? 0)} · Pending: ${Number(orders.pendingPaymentOrders ?? 0)} · AOV ${formatINR(orders.averageOrderValue)}`}
          icon={ShoppingBag}
          loading={loading}
          testId="reports-kpi-orders"
        />
        <StatCard
          label="Refunds & Customers"
          value={formatINR(refunds.totalRefundedAmount)}
          hint={`${Number(refunds.successfulRefunds ?? 0)} refunds · ${Number(customers.totalRegisteredCustomers ?? 0)} customers (${Number(customers.repeatCustomersInRange ?? 0)} repeat)`}
          icon={RotateCcw}
          loading={loading}
          testId="reports-kpi-refunds"
        />
      </div>

      {/* Period Summary (Daily / Weekly / Monthly / Yearly) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { key: "daily", label: "Today (Daily)", data: periodSummary.daily },
          { key: "weekly", label: "This Week (Weekly)", data: periodSummary.weekly },
          { key: "monthly", label: "This Month (Monthly)", data: periodSummary.monthly },
          { key: "yearly", label: "This Year (Yearly)", data: periodSummary.yearly },
        ].map((bucket) => (
          <Card key={bucket.key} className="border-border bg-card shadow-none">
            <CardHeader className="pb-1.5">
              <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {bucket.label}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-0.5">
              <div className="font-display text-lg font-bold tabular-nums text-foreground">
                {formatINR(bucket.data?.revenue || 0)}
              </div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {Number(bucket.data?.orders || 0).toLocaleString("en-IN")} active orders
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Category Product Share */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-foreground">
            Category Product &amp; Inventory Share
          </h2>
          <StatusBadge status="ACTIVE" label="Live PostgreSQL" />
        </div>
        <DataTable
          columns={categoryColumns}
          data={categoryRows}
          loading={loading}
          skeletonRows={2}
          enableColumnVisibility={false}
          enableDensityToggle={false}
          emptyTitle="No Categories Found"
          emptyDescription="No active categories are registered yet."
          ariaLabel="Category product share table"
          testId="reports-category-table"
        />
      </div>

      {/* Order Status Breakdown */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-foreground">
            Order Status Distribution
          </h2>
          <StatusBadge status="ACTIVE" label="Full Dataset" />
        </div>
        {!loading && statusRows.length === 0 ? (
          <EmptyState
            icon={<Package className="h-5 w-5" />}
            title="No Recorded Orders"
            description="No orders match the selected report date range."
          />
        ) : (
          <DataTable
            columns={statusColumns}
            data={statusRows}
            loading={loading}
            skeletonRows={3}
            enableColumnVisibility={false}
            enableDensityToggle={false}
            ariaLabel="Order status distribution table"
            testId="reports-status-table"
          />
        )}
      </div>

      <Card className="border-border bg-card shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 font-display text-sm font-bold text-foreground">
            <Users className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Summary Notes</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            All revenue, order, refund, customer, and inventory figures above are aggregated
            directly by PostgreSQL across the full database (Currency: {overview?.currency || "INR"}
            ).
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs">
            <li>
              Gross Revenue includes all non-cancelled orders; Net Revenue deducts completed refunds
              ({formatINR(refunds.totalRefundedAmount)}).
            </li>
            <li>
              Catalog valuation reflects live variant unit prices multiplied by available stock
              across all non-archived SKUs.
            </li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
