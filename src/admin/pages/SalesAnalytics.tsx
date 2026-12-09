import React, { Suspense, lazy, useState, useEffect, useMemo } from "react";
import {
  AlertTriangle,
  Award,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  IndianRupee,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Truck,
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
  getAdminOrders,
  getAdminProducts,
  getAdminCategories,
} from "../services/adminApi";
import { useToast } from "../context/ToastContext";
import { formatINR } from "../utils/formatters";
import type { Order, Product, ProductCategory } from "../types";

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
type Granularity = "daily" | "weekly" | "monthly";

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
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Date Filtering State
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [customStartDate, setCustomStartDate] = useState<string>("");
  const [customEndDate, setCustomEndDate] = useState<string>("");

  // Chart Granularity State
  const [chartGranularity, setChartGranularity] =
    useState<Granularity>("daily");

  // Product Search / Filter / Pagination
  const [productSearch, setProductSearch] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [productSortBy, setProductSortBy] = useState<
    "revenue" | "units" | "name"
  >("revenue");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [productPage, setProductPage] = useState<number>(1);
  const [productPageSize, setProductPageSize] = useState<number>(10);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [ordRes, prodRes, catRes] = await Promise.all([
        getAdminOrders({ page: 1, limit: 50 }).catch(() => ({ orders: [] })),
        getAdminProducts({ limit: 100, officialOnly: true }).catch(() => ({
          products: [],
        })),
        getAdminCategories().catch(() => ({ categories: [] })),
      ]);
      const rawProducts: Product[] = prodRes?.products || [];
      setOrders(ordRes?.orders || []);
      setProducts(
        rawProducts.filter((p: any) => p.isOfficialCatalog !== false),
      );
      setCategories(catRes?.categories || []);
    } catch (err: any) {
      setError(err?.message || "Failed to load sales analytics data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Compute effective date boundary
  const dateRange = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0,
      0,
    );
    const endOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      23,
      59,
      59,
      999,
    );

    if (datePreset === "today") {
      return { start: startOfToday, end: endOfToday, label: "Today" };
    }
    if (datePreset === "7d") {
      const d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      d.setHours(0, 0, 0, 0);
      return { start: d, end: endOfToday, label: "Last 7 Days" };
    }
    if (datePreset === "30d") {
      const d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      d.setHours(0, 0, 0, 0);
      return { start: d, end: endOfToday, label: "Last 30 Days" };
    }
    if (datePreset === "month") {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      return { start, end: endOfToday, label: "This Month" };
    }
    if (datePreset === "year") {
      const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
      return { start, end: endOfToday, label: "This Year" };
    }
    if (datePreset === "custom") {
      const start = customStartDate
        ? new Date(`${customStartDate}T00:00:00`)
        : new Date(0);
      const end = customEndDate
        ? new Date(`${customEndDate}T23:59:59.999`)
        : endOfToday;
      return {
        start,
        end,
        label: `${customStartDate || "Beginning"} to ${customEndDate || "Present"}`,
      };
    }
    return {
      start: new Date(0),
      end: new Date(3000, 0, 1),
      label: "All Time",
    };
  }, [datePreset, customStartDate, customEndDate]);

  // Filter orders by date range
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const orderDate = new Date(o.createdAt || Date.now());
      return orderDate >= dateRange.start && orderDate <= dateRange.end;
    });
  }, [orders, dateRange]);

  // Core Executive KPIs
  const kpis = useMemo(() => {
    let totalRevenue = 0;
    const totalOrders = filteredOrders.length;
    let deliveredOrders = 0;
    let shippedOrders = 0;
    let pendingOrders = 0;
    let cancelledOrders = 0;

    for (const o of filteredOrders) {
      const status = String(o.status || "").toUpperCase();
      const amount = Number(o.totalAmount || 0);

      if (status === "DELIVERED") {
        deliveredOrders++;
        totalRevenue += amount;
      } else if (status === "SHIPPED") {
        shippedOrders++;
        totalRevenue += amount;
      } else if (status === "CANCELLED") {
        cancelledOrders++;
      } else {
        pendingOrders++;
        totalRevenue += amount;
      }
    }

    const nonCancelledOrders = totalOrders - cancelledOrders;
    const averageOrderValue =
      nonCancelledOrders > 0 ? totalRevenue / nonCancelledOrders : 0;
    const netRevenue = totalRevenue;

    return {
      totalRevenue,
      netRevenue,
      totalOrders,
      averageOrderValue,
      deliveredOrders,
      shippedOrders,
      pendingOrders,
      cancelledOrders,
    };
  }, [filteredOrders]);

  // Daily, Weekly, Monthly Chart Data Points
  const chartData = useMemo(() => {
    const validOrders = filteredOrders.filter(
      (o) => String(o.status || "").toUpperCase() !== "CANCELLED",
    );

    if (validOrders.length === 0) {
      return [];
    }

    const groups = new Map<
      string,
      {
        key: string;
        label: string;
        revenue: number;
        orderCount: number;
        timestamp: number;
      }
    >();

    for (const o of validOrders) {
      const d = new Date(o.createdAt || Date.now());
      let key = "";
      let label = "";

      if (chartGranularity === "daily") {
        key = d.toISOString().slice(0, 10);
        label = d.toLocaleDateString("en-IN", {
          month: "short",
          day: "numeric",
        });
      } else if (chartGranularity === "weekly") {
        const day = d.getDay();
        const diff = d.getDate() - day;
        const weekStart = new Date(d);
        weekStart.setDate(diff);
        key = weekStart.toISOString().slice(0, 10);
        label = `Wk ${weekStart.toLocaleDateString("en-IN", {
          month: "short",
          day: "numeric",
        })}`;
      } else {
        key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        label = d.toLocaleDateString("en-IN", {
          month: "short",
          year: "2-digit",
        });
      }

      const existing = groups.get(key) || {
        key,
        label,
        revenue: 0,
        orderCount: 0,
        timestamp: d.getTime(),
      };
      existing.revenue += Number(o.totalAmount || 0);
      existing.orderCount += 1;
      groups.set(key, existing);
    }

    return Array.from(groups.values()).sort((a, b) =>
      a.key.localeCompare(b.key),
    );
  }, [filteredOrders, chartGranularity]);

  // Product Sales, Category contribution, Best & Least selling
  const productAnalytics = useMemo(() => {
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

    for (const p of products) {
      productMap.set(p.id, {
        id: p.id,
        name: p.name,
        sku: p.sku || (p.variants && p.variants[0]?.sku) || "SKU-GEN",
        categoryName: p.category?.name || "General",
        unitsSold: 0,
        revenue: 0,
        orderCount: 0,
      });
    }

    const validOrders = filteredOrders.filter(
      (o) => String(o.status || "").toUpperCase() !== "CANCELLED",
    );

    let totalCatalogRevenue = 0;
    let totalUnitsSold = 0;

    for (const o of validOrders) {
      for (const it of o.items || []) {
        const qty = Number(it.quantity) || 1;
        const price = Number(it.unitPrice) || Number(it.price) || 0;
        const lineTot = Number(it.lineTotal) || qty * price;

        totalUnitsSold += qty;
        totalCatalogRevenue += lineTot;

        let prodId = it.productId;
        if (!prodId || !productMap.has(prodId)) {
          const match = products.find(
            (p) =>
              p.name.toLowerCase() ===
                String(it.productName || "").toLowerCase() ||
              (it.sku && p.sku?.toLowerCase() === it.sku.toLowerCase()),
          );
          if (match) prodId = match.id;
        }

        if (prodId && productMap.has(prodId)) {
          const record = productMap.get(prodId)!;
          record.unitsSold += qty;
          record.revenue += lineTot;
          record.orderCount += 1;
        } else {
          const customKey = it.sku || it.productName || `item-${Date.now()}`;
          const existing = productMap.get(customKey) || {
            id: customKey,
            name: it.productName || "Component",
            sku: it.sku || "SKU-GEN",
            categoryName: "Industrial Supplies",
            unitsSold: 0,
            revenue: 0,
            orderCount: 0,
          };
          existing.unitsSold += qty;
          existing.revenue += lineTot;
          existing.orderCount += 1;
          productMap.set(customKey, existing);
        }
      }
    }

    const allProductSales: ProductSalesMetric[] = Array.from(
      productMap.values(),
    ).map((p) => ({
      ...p,
      averagePrice: p.unitsSold > 0 ? p.revenue / p.unitsSold : 0,
      sharePercent:
        totalCatalogRevenue > 0 ? (p.revenue / totalCatalogRevenue) * 100 : 0,
    }));

    const bestSelling = [...allProductSales]
      .filter((p) => p.unitsSold > 0)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    const leastSelling = [...allProductSales]
      .sort((a, b) => {
        if (a.unitsSold !== b.unitsSold) return a.unitsSold - b.unitsSold;
        return a.revenue - b.revenue;
      })
      .slice(0, 5);

    const categoryMap = new Map<
      string,
      {
        categoryName: string;
        revenue: number;
        unitsSold: number;
        orderCount: number;
      }
    >();
    for (const p of allProductSales) {
      if (p.unitsSold <= 0) continue;
      const cat = p.categoryName || "General";
      const existing = categoryMap.get(cat) || {
        categoryName: cat,
        revenue: 0,
        unitsSold: 0,
        orderCount: 0,
      };
      existing.revenue += p.revenue;
      existing.unitsSold += p.unitsSold;
      existing.orderCount += p.orderCount;
      categoryMap.set(cat, existing);
    }

    const categorySales = Array.from(categoryMap.values())
      .map((c) => ({
        ...c,
        sharePercent:
          totalCatalogRevenue > 0
            ? (c.revenue / totalCatalogRevenue) * 100
            : 0,
      }))
      .sort((a, b) => b.revenue - a.revenue);

    return {
      allProductSales,
      bestSelling,
      leastSelling,
      categorySales,
      totalCatalogRevenue,
      totalUnitsSold,
    };
  }, [filteredOrders, products]);

  // Filtered and sorted product sales table
  const displayProductSales = useMemo(() => {
    let list = [...productAnalytics.allProductSales];

    if (productSearch.trim()) {
      const q = productSearch.toLowerCase().trim();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q),
      );
    }

    if (categoryFilter !== "all") {
      list = list.filter(
        (p) => p.categoryName.toLowerCase() === categoryFilter.toLowerCase(),
      );
    }

    list.sort((a, b) => {
      let cmp = 0;
      if (productSortBy === "revenue") cmp = a.revenue - b.revenue;
      else if (productSortBy === "units") cmp = a.unitsSold - b.unitsSold;
      else cmp = a.name.localeCompare(b.name);
      return sortOrder === "desc" ? -cmp : cmp;
    });

    return list;
  }, [
    productAnalytics.allProductSales,
    productSearch,
    categoryFilter,
    productSortBy,
    sortOrder,
  ]);

  const paginatedProductSales = useMemo(() => {
    return displayProductSales.slice(
      (productPage - 1) * productPageSize,
      productPage * productPageSize,
    );
  }, [displayProductSales, productPage, productPageSize]);

  // Prepaid vs COD Analysis
  const paymentBreakdown = useMemo(() => {
    let prepaidOrders = 0;
    let prepaidRevenue = 0;
    let codOrders = 0;
    let codRevenue = 0;

    for (const o of filteredOrders) {
      if (String(o.status || "").toUpperCase() === "CANCELLED") continue;
      const method = String(o.paymentMethod || "").toUpperCase();
      const amount = Number(o.totalAmount || 0);

      if (method.includes("COD") || method.includes("CASH ON DELIVERY")) {
        codOrders++;
        codRevenue += amount;
      } else {
        prepaidOrders++;
        prepaidRevenue += amount;
      }
    }

    const totalOrdersCount = prepaidOrders + codOrders;
    const totalRev = prepaidRevenue + codRevenue;

    const prepaidShare = totalRev > 0 ? (prepaidRevenue / totalRev) * 100 : 0;
    const codShare = totalRev > 0 ? (codRevenue / totalRev) * 100 : 0;

    return {
      prepaidOrders,
      prepaidRevenue,
      codOrders,
      codRevenue,
      prepaidShare,
      codShare,
      totalOrdersCount,
      totalRev,
    };
  }, [filteredOrders]);

  // Cancellation Analysis
  const cancellationAnalysis = useMemo(() => {
    const totalOrdersCount = filteredOrders.length;
    let cancelledOrdersCount = 0;
    let lostRevenue = 0;

    for (const o of filteredOrders) {
      const status = String(o.status || "").toUpperCase();
      const amount = Number(o.totalAmount || 0);

      if (status === "CANCELLED") {
        cancelledOrdersCount++;
        lostRevenue += amount;
      }
    }

    const cancellationRate =
      totalOrdersCount > 0
        ? (cancelledOrdersCount / totalOrdersCount) * 100
        : 0;

    return {
      totalOrdersCount,
      cancelledOrdersCount,
      lostRevenue,
      cancellationRate,
    };
  }, [filteredOrders]);

  // Exportable Sales Reports (RFC 4180 Compliant CSV Download)
  const handleExportSalesReport = () => {
    const escapeCsv = (val: any) => `"${String(val ?? "").replace(/"/g, '""')}"`;
    const lines: string[] = [];

    lines.push(escapeCsv("HV VERTEX DETAILED SALES ANALYTICS REPORT"));
    lines.push(
      `${escapeCsv("Generated Date:")},${escapeCsv(new Date().toISOString())}`,
    );
    lines.push(
      `${escapeCsv("Selected Timeframe:")},${escapeCsv(dateRange.label)}`,
    );
    lines.push("");

    lines.push(escapeCsv("EXECUTIVE METRICS"));
    lines.push(`${escapeCsv("Metric")},${escapeCsv("Value")}`);
    lines.push(
      `${escapeCsv("Gross Revenue")},${escapeCsv(formatINR(kpis.totalRevenue))}`,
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
      `${escapeCsv("Cancellation Rate (%)")},${escapeCsv(`${cancellationAnalysis.cancellationRate.toFixed(2)}%`)}`,
    );
    lines.push(
      `${escapeCsv("Net Revenue")},${escapeCsv(formatINR(kpis.netRevenue))}`,
    );
    lines.push("");

    lines.push(escapeCsv("PAYMENT METHOD SUMMARY"));
    lines.push(
      `${escapeCsv("Channel")},${escapeCsv("Order Count")},${escapeCsv("Revenue (INR)")},${escapeCsv("Share (%)")}`,
    );
    lines.push(
      `${escapeCsv("Prepaid / Online")},${escapeCsv(paymentBreakdown.prepaidOrders)},${escapeCsv(paymentBreakdown.prepaidRevenue.toFixed(2))},${escapeCsv(`${paymentBreakdown.prepaidShare.toFixed(2)}%`)}`,
    );
    lines.push(
      `${escapeCsv("Cash on Delivery (COD)")},${escapeCsv(paymentBreakdown.codOrders)},${escapeCsv(paymentBreakdown.codRevenue.toFixed(2))},${escapeCsv(`${paymentBreakdown.codShare.toFixed(2)}%`)}`,
    );
    lines.push("");

    lines.push(escapeCsv("SALES BY CATEGORY"));
    lines.push(
      `${escapeCsv("Category")},${escapeCsv("Units Sold")},${escapeCsv("Revenue (INR)")},${escapeCsv("Share (%)")}`,
    );
    for (const c of productAnalytics.categorySales) {
      lines.push(
        `${escapeCsv(c.categoryName)},${escapeCsv(c.unitsSold)},${escapeCsv(c.revenue.toFixed(2))},${escapeCsv(`${c.sharePercent.toFixed(2)}%`)}`,
      );
    }
    lines.push("");

    lines.push(escapeCsv("SALES BY PRODUCT DETAIL"));
    lines.push(
      `${escapeCsv("Product Name")},${escapeCsv("SKU")},${escapeCsv("Category")},${escapeCsv("Units Sold")},${escapeCsv("Revenue (INR)")},${escapeCsv("Avg Price (INR)")},${escapeCsv("Revenue Share (%)")}`,
    );
    for (const p of productAnalytics.allProductSales) {
      lines.push(
        [
          escapeCsv(p.name),
          escapeCsv(p.sku),
          escapeCsv(p.categoryName),
          escapeCsv(p.unitsSold),
          escapeCsv(p.revenue.toFixed(2)),
          escapeCsv(p.averagePrice.toFixed(2)),
          escapeCsv(`${p.sharePercent.toFixed(2)}%`),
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
            {ctx.row.original.unitsSold}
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
            {ctx.row.original.sharePercent.toFixed(1)}%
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
        description="Sales volume, revenue trends, product performance, and payment distribution."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={loadData}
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
              onClick={handleExportSalesReport}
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
                onClick={() => setDatePreset(preset.id as DatePreset)}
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
                onChange={(e) => setCustomStartDate(e.target.value)}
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
                onChange={(e) => setCustomEndDate(e.target.value)}
                data-testid="custom-end-date-input"
              />
            </div>
          </div>
        )}

        <div className="text-xs text-muted-foreground">
          Active Filter: <strong className="text-foreground">{dateRange.label}</strong> (
          {filteredOrders.length} orders)
        </div>
      </div>

      {error && (
        <ErrorState
          compact
          title="Could not load sales analytics."
          message={error}
          onRetry={loadData}
        />
      )}

      {/* Top Executive KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <StatCard
          testId="kpi-total-revenue"
          label="Total Revenue"
          value={formatINR(kpis.totalRevenue)}
          hint={`Net: ${formatINR(kpis.netRevenue)}`}
          icon={IndianRupee}
        />
        <StatCard
          testId="kpi-total-orders"
          label="Total Orders"
          value={kpis.totalOrders.toLocaleString()}
          hint={`Active: ${kpis.totalOrders - kpis.cancelledOrders}`}
          icon={ShoppingBag}
        />
        <StatCard
          testId="kpi-aov"
          label="Average Order Value"
          value={formatINR(kpis.averageOrderValue)}
          hint="Per non-cancelled order"
          icon={TrendingUp}
        />
        <StatCard
          testId="kpi-delivered-orders"
          label="Delivered Orders"
          value={kpis.deliveredOrders.toLocaleString()}
          changeTone="positive"
          change={
            kpis.totalOrders > 0
              ? `${((kpis.deliveredOrders / kpis.totalOrders) * 100).toFixed(0)}% completion`
              : "0%"
          }
          icon={CheckCircle2}
        />
        <StatCard
          testId="kpi-shipped-orders"
          label="In Transit (Shipped)"
          value={kpis.shippedOrders.toLocaleString()}
          hint="With courier tracking"
          icon={Truck}
        />
        <StatCard
          testId="kpi-pending-orders"
          label="Pending / Processing"
          value={kpis.pendingOrders.toLocaleString()}
          hint="Awaiting dispatch"
          icon={Clock}
        />
        <StatCard
          testId="kpi-cancelled-orders"
          label="Cancelled Orders"
          value={kpis.cancelledOrders.toLocaleString()}
          changeTone={kpis.cancelledOrders > 0 ? "negative" : "neutral"}
          change={`${cancellationAnalysis.cancellationRate.toFixed(1)}% cancellation rate`}
          icon={XCircle}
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
              Sales curve across the selected period ({chartData.length} intervals)
            </CardDescription>
          </div>

          <div
            className="inline-flex rounded-md border border-border bg-muted p-0.5"
            role="group"
            aria-label="Chart granularity"
          >
            {(["daily", "weekly", "monthly"] as const).map((granularity) => (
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

      {/* Two Column Section: Category Breakdown & Payment Channels */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card data-testid="category-sales-card">
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-border pb-4">
            <CardTitle className="text-base font-semibold">
              Sales by Category
            </CardTitle>
            <StatusBadge
              tone="info"
              label={`${productAnalytics.categorySales.length} Active Categories`}
            />
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            {productAnalytics.categorySales.length === 0 ? (
              <EmptyState
                title="No category sales recorded"
                description="No category revenue recorded in this timeframe."
                className="py-8"
              />
            ) : (
              <div className="space-y-4">
                {productAnalytics.categorySales.map((cat) => (
                  <div key={cat.categoryName} className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-foreground">
                        {cat.categoryName}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        <strong className="font-semibold text-foreground">
                          {formatINR(cat.revenue)}
                        </strong>{" "}
                        ({cat.unitsSold} units · {cat.sharePercent.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{
                          width: `${Math.min(100, Math.max(3, cat.sharePercent))}%`,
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
              Payment Channels &amp; Cancellations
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
                  {paymentBreakdown.prepaidShare.toFixed(1)}% volume)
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
                  {paymentBreakdown.codShare.toFixed(1)}% volume)
                </div>
              </div>
            </div>

            <div className="space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs">
              <div className="flex justify-between gap-2 text-foreground">
                <span>Cancellation Frequency:</span>
                <strong>
                  {cancellationAnalysis.cancelledOrdersCount} orders (
                  {cancellationAnalysis.cancellationRate.toFixed(1)}%)
                </strong>
              </div>
              <div className="flex justify-between gap-2 text-foreground">
                <span>Lost Revenue via Cancellation:</span>
                <strong className="text-destructive">
                  {formatINR(cancellationAnalysis.lostRevenue)}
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
            {productAnalytics.bestSelling.length === 0 ? (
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
                    {productAnalytics.bestSelling.map((prod, idx) => (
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
                  {productAnalytics.leastSelling.map((prod) => (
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
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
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
          onRetry={loadData}
          stickyHeader
          ariaLabel="Sales by product breakdown"
          toolbarLeft={
            <span className="text-xs text-muted-foreground">
              Displaying {displayProductSales.length} of{" "}
              {productAnalytics.allProductSales.length} total catalog products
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
          pagination={{
            page: productPage,
            limit: productPageSize,
            totalItems: displayProductSales.length,
            totalPages: Math.max(
              1,
              Math.ceil(displayProductSales.length / productPageSize),
            ),
          }}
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
