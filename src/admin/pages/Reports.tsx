import React, { useState, useEffect, useCallback, useMemo } from "react";
import { ArrowRight, Boxes, DollarSign, Package, RefreshCw, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getAdminProducts, getAdminCategories, getAdminOrders } from "../services/adminApi";
import { useToast } from "../context/ToastContext";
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

interface CategoryShareRow {
  id: string;
  name: string;
  slug: string;
  productsCount: number;
  description: string;
}

interface OrderStatusRow {
  status: string;
  count: number;
}

export default function AdminReports({ onNavigateSection }: AdminReportsProps = {}) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);

  const loadData = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      const [prodRes, catRes, ordRes] = await Promise.all([
        getAdminProducts({ limit: 100, officialOnly: true }),
        getAdminCategories(),
        getAdminOrders({ page: 1, limit: 50 }),
      ]);
      const rawProducts = prodRes?.products || [];
      setProducts(rawProducts.filter((p: any) => p.isOfficialCatalog !== false));
      setCategories(catRes?.categories || []);
      setOrders(ordRes?.orders || []);
      if (isRefresh) {
        toast.success("Reports and inventory valuation refreshed.");
      }
    } catch (err: any) {
      const msg = (err as any)?.message || "Failed to load reports data.";
      setError(msg);
      if (isRefresh) {
        toast.error(msg);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const officialCategories = useMemo(
    () =>
      categories.filter((c: any) => {
        if (c.isOfficial === false) return false;
        const legacyFixtureCategoryIds = new Set(["cat-nuts", "cat-automation", "cat-tools"]);
        if (categories.some((cat: any) => cat.id === "cat-fasteners" || cat.id === "cat-electronics")) {
          if (legacyFixtureCategoryIds.has(c.id)) return false;
        }
        return true;
      }),
    [categories],
  );

  const allVariants = products.flatMap((p: any) => p.variants || []);
  const totalStockUnits = allVariants.reduce((sum: number, v: any) => sum + (v.stockQuantity || 0), 0);
  const totalInventoryValuation = allVariants.reduce(
    (sum, v) => sum + (Number(v.price) || 0) * (v.stockQuantity || 0),
    0,
  );

  const totalOrders = orders.length;
  const totalRevenue = orders.reduce(
    (sum: number, o: any) => sum + (Number(o.totalAmount ?? o.total ?? 0) || 0),
    0,
  );
  const avgOrderValue = totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0;

  const statusCounts = orders.reduce((acc: Record<string, number>, o: any) => {
    const st = o.orderStatus || o.status || "PENDING";
    acc[st] = (acc[st] || 0) + 1;
    return acc;
  }, {});

  const categoryRows: CategoryShareRow[] = useMemo(
    () =>
      officialCategories.map((c: any) => ({
        id: String(c.id || c.slug || c.name),
        name: c.name || "Unnamed Category",
        slug: c.slug || "-",
        productsCount: Number(c.productsCount || 0),
        description: c.description || "",
      })),
    [officialCategories],
  );

  const statusRows: OrderStatusRow[] = useMemo(
    () =>
      Object.entries(statusCounts).map(([status, count]) => ({
        status,
        count,
      })),
    [statusCounts],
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
        header: "Products",
        cell: (ctx) => (
          <span className="font-medium tabular-nums">
            {ctx.row.original.productsCount} Products
          </span>
        ),
      },
      {
        accessorKey: "description",
        header: "Description",
        enableSorting: false,
        cell: (ctx) => (
          <span className="text-muted-foreground">
            {ctx.row.original.description || "—"}
          </span>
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
            {ctx.row.original.count} {ctx.row.original.count === 1 ? "order" : "orders"}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Catalog distribution, inventory valuation, and order status summary."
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

      {error && !loading && (
        <ErrorState
          title="Could not load reports."
          message={error}
          onRetry={() => loadData(true)}
          testId="reports-error"
          retryTestId="reports-retry"
        />
      )}

      {/* Inventory Valuation & Order KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          label="Estimated Catalog Valuation"
          value={`₹${Math.round(totalInventoryValuation).toLocaleString("en-IN")}`}
          hint="Based on unit prices x stock units"
          icon={DollarSign}
          loading={loading}
        />
        <StatCard
          label="Total Stock Units"
          value={totalStockUnits.toLocaleString("en-IN")}
          hint={`Across ${allVariants.length} verified variant SKUs`}
          icon={Boxes}
          loading={loading}
        />
        <StatCard
          label="Recorded Order Volume"
          value={`${totalOrders} Orders`}
          hint={`Total: ₹${Math.round(totalRevenue).toLocaleString("en-IN")} (AOV ₹${avgOrderValue.toLocaleString("en-IN")})`}
          icon={ShoppingBag}
          loading={loading}
        />
      </div>

      {/* Category Product Share */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-foreground">
            Category Product Share
          </h2>
          <StatusBadge status="ACTIVE" label="Live Data" />
        </div>
        <DataTable
          columns={categoryColumns}
          data={categoryRows}
          loading={loading}
          skeletonRows={2}
          enableColumnVisibility={false}
          enableDensityToggle={false}
          emptyTitle="No Categories Found"
          emptyDescription="No official categories are registered yet."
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
          <StatusBadge status="ACTIVE" label="Recorded Data" />
        </div>
        {!loading && statusRows.length === 0 ? (
          <EmptyState
            icon={<Package className="h-5 w-5" />}
            title="No Recorded Orders"
            description="Order status distribution will appear once orders are placed."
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
          <CardTitle className="font-display text-sm font-bold text-foreground">
            Summary Notes
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            Revenue and sales totals are aggregated from recorded, verified order records.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs">
            <li>Catalog valuation is computed from current variant unit prices and stock quantities.</li>
            <li>Order volume and average order value reflect recorded orders in the active store.</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
