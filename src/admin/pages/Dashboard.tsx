import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  CreditCard,
  Plus,
  RefreshCw,
  ShoppingBag,
  Store,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  PageHeader,
  StatusBadge,
  type AdminColumnDef,
} from "../components/ui";
import {
  DashboardActivitySection,
  DashboardCatalogSection,
  DashboardInventorySection,
  DashboardKpiSection,
  DashboardOrdersSection,
  DashboardRevenueSection,
  SectionStatusBanner,
  type ChartBucket,
  type ProductSalesRow,
  type RecentCustomerRow,
  type RecentTransactionRow,
  type RestockingVariantRow,
  type WidgetState,
} from "../components/dashboard";
import {
  getAdminProducts,
  getAdminCategories,
  getSystemHealth,
  getAdminOrders,
  getAdminCustomers,
  getAdminQuotes,
  getLowStockThreshold,
  getAdminDashboardStats,
} from "../services/adminApi";
import {
  formatINR,
  formatDate,
  isOutOfStock,
  isLowStock,
} from "../utils/formatters";
import type { Product, Order, ProductCategory, QuoteRequest } from "../types";

export interface AdminDashboardProps {
  onNavigateSection?: ((section: string, params?: any) => void) | undefined;
  onNavigateStorefront?: (() => void) | undefined;
  requestTimeoutMs?: number | undefined;
}

export const DASHBOARD_REQUEST_TIMEOUT_MS = 20000;

function createInitialWidgetState<T>(initialData: T): WidgetState<T> {
  return { status: "loading", data: initialData, error: null, timedOut: false };
}

export type DateFilterType =
  | "today"
  | "7days"
  | "30days"
  | "this_month"
  | "this_year"
  | "all_time"
  | "custom";

export type ChartGranularity = "daily" | "weekly" | "monthly";

const DATE_FILTER_OPTIONS: Array<{
  key: DateFilterType;
  label: string;
  testId: string;
}> = [
  { key: "today", label: "Today", testId: "filter-date-today" },
  { key: "7days", label: "Last 7 Days", testId: "filter-date-7days" },
  { key: "30days", label: "Last 30 Days", testId: "filter-date-30days" },
  { key: "this_month", label: "This Month", testId: "filter-date-this-month" },
  { key: "this_year", label: "This Year", testId: "filter-date-this-year" },
  { key: "all_time", label: "All Time", testId: "filter-date-all-time" },
];

export default function AdminDashboard({
  onNavigateSection: onNavigateSectionProp,
  onNavigateStorefront,
  requestTimeoutMs = DASHBOARD_REQUEST_TIMEOUT_MS,
}: AdminDashboardProps) {
  const onNavigateSection = useCallback(
    (section: string, params?: any) => {
      onNavigateSectionProp?.(section, params);
    },
    [onNavigateSectionProp],
  );
  const [refreshing, setRefreshing] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Independent per-widget states (no single failure blocks the dashboard)
  const [catalogFeed, setCatalogFeed] = useState<
    WidgetState<{ productsData: any; categories: ProductCategory[] }>
  >(() =>
    createInitialWidgetState({
      productsData: { products: [], pagination: {} },
      categories: [],
    }),
  );
  const [ordersFeed, setOrdersFeed] = useState<WidgetState<any>>(() =>
    createInitialWidgetState({ orders: [], isImplemented: true }),
  );
  const [customersFeed, setCustomersFeed] = useState<WidgetState<any>>(() =>
    createInitialWidgetState({ customers: [] }),
  );
  const [quotesFeed, setQuotesFeed] = useState<WidgetState<any>>(() =>
    createInitialWidgetState({ quotes: [] }),
  );
  const [statsFeed, setStatsFeed] = useState<WidgetState<any>>(() =>
    createInitialWidgetState(null),
  );
  const [healthFeed, setHealthFeed] = useState<WidgetState<any>>(() =>
    createInitialWidgetState(null),
  );
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(() =>
    getLowStockThreshold(),
  );

  const productsData = catalogFeed.data.productsData;
  const ordersData = ordersFeed.data;
  const customersData = customersFeed.data;
  const quotesData = quotesFeed.data;
  const dashboardStats = statsFeed.data;
  const health = healthFeed.data;

  // Date Filter & Controls State
  const [dateFilter, setDateFilter] = useState<DateFilterType>("30days");
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [appliedCustomRange, setAppliedCustomRange] = useState<{
    start: string;
    end: string;
  } | null>(null);

  // Chart Controls State
  const [chartGranularity, setChartGranularity] =
    useState<ChartGranularity>("daily");

  // Tab State for Product Performance
  const [productTab, setProductTab] = useState<"best" | "least">("best");
  // Dismissed Alert IDs to avoid duplicate or unwanted interruptions
  const [dismissedAlerts, setDismissedAlerts] = useState<Set<string>>(
    new Set(),
  );

  const runIndependentFeed = useCallback(
    async <T,>(
      setter: React.Dispatch<React.SetStateAction<WidgetState<T>>>,
      fetcher: () => Promise<T>,
    ): Promise<void> => {
      setter((prev) => ({
        ...prev,
        status: "loading",
        error: null,
        timedOut: false,
      }));
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            const timeoutErr = new Error(
              `Request timed out after ${Math.max(1, Math.round(requestTimeoutMs / 1000))}s`,
            ) as Error & { isTimeout?: boolean };
            timeoutErr.isTimeout = true;
            reject(timeoutErr);
          }, requestTimeoutMs);
        });
        const data = await Promise.race([fetcher(), timeoutPromise]);
        setter({ status: "ready", data, error: null, timedOut: false });
      } catch (err: any) {
        const isTimeout = Boolean(err?.isTimeout || err?.name === "TimeoutError");
        setter((prev) => ({
          ...prev,
          status: "error",
          error: err?.message || "Failed to load section data.",
          timedOut: isTimeout,
        }));
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
      }
    },
    [requestTimeoutMs],
  );

  const loadCatalogSection = useCallback(
    () =>
      runIndependentFeed(setCatalogFeed, async () => {
        const [prodRes, catRes] = await Promise.all([
          getAdminProducts({
            limit: 2000,
            scope: "all",
            strict: true,
            timeoutMs: requestTimeoutMs,
          }),
          getAdminCategories({ strict: true, timeoutMs: requestTimeoutMs }),
        ]);
        return {
          productsData: prodRes || { products: [], pagination: {} },
          categories: catRes?.categories || [],
        };
      }),
    [runIndependentFeed, requestTimeoutMs],
  );

  const loadOrdersSection = useCallback(
    () =>
      runIndependentFeed(setOrdersFeed, async () => {
        const ordRes = await getAdminOrders({
          page: 1,
          limit: 50,
          strict: true,
          timeoutMs: requestTimeoutMs,
        });
        return ordRes || { orders: [], isImplemented: true };
      }),
    [runIndependentFeed, requestTimeoutMs],
  );

  const loadCustomersSection = useCallback(
    () =>
      runIndependentFeed(setCustomersFeed, async () => {
        const custRes = await getAdminCustomers({
          page: 1,
          limit: 50,
          strict: true,
          timeoutMs: requestTimeoutMs,
        });
        return custRes || { customers: [] };
      }),
    [runIndependentFeed, requestTimeoutMs],
  );

  const loadQuotesSection = useCallback(
    () =>
      runIndependentFeed(setQuotesFeed, async () => {
        const quotesRes = await getAdminQuotes({
          page: 1,
          limit: 50,
          strict: true,
          timeoutMs: requestTimeoutMs,
        });
        return quotesRes || { quotes: [] };
      }),
    [runIndependentFeed, requestTimeoutMs],
  );

  const loadStatsSection = useCallback(
    () =>
      runIndependentFeed(setStatsFeed, async () => {
        return await getAdminDashboardStats({
          strict: true,
          timeoutMs: requestTimeoutMs,
        });
      }),
    [runIndependentFeed, requestTimeoutMs],
  );

  const loadHealthSection = useCallback(
    () =>
      runIndependentFeed(setHealthFeed, async () => {
        return await getSystemHealth({
          strict: true,
          timeoutMs: requestTimeoutMs,
        });
      }),
    [runIndependentFeed, requestTimeoutMs],
  );

  // Load all dashboard widgets independently so slow/failed sections never block others
  const loadDashboardData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      }
      setElapsedSeconds(0);
      setLowStockThreshold(getLowStockThreshold());
      await Promise.allSettled([
        loadCatalogSection(),
        loadOrdersSection(),
        loadCustomersSection(),
        loadQuotesSection(),
        loadStatsSection(),
        loadHealthSection(),
      ]);
      setRefreshing(false);
    },
    [
      loadCatalogSection,
      loadOrdersSection,
      loadCustomersSection,
      loadQuotesSection,
      loadStatsSection,
      loadHealthSection,
    ],
  );

  const anySectionLoading =
    catalogFeed.status === "loading" ||
    ordersFeed.status === "loading" ||
    customersFeed.status === "loading" ||
    quotesFeed.status === "loading" ||
    statsFeed.status === "loading" ||
    healthFeed.status === "loading";

  useEffect(() => {
    if (!anySectionLoading) return;
    const timer = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [anySectionLoading]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  // Catalog official products and variant flattening
  const rawProducts: Product[] = productsData.products || [];
  const officialProducts = useMemo(
    () =>
      rawProducts.filter((p: any) => !p.isFixture),
    [rawProducts],
  );
  const totalProductsCount = officialProducts.length;

  const allVariants = useMemo(
    () =>
      officialProducts.flatMap((p: any) =>
        (p.variants || []).map((v: any) => ({
          ...v,
          productId: p.id,
          productName: p.name,
          productSlug: p.slug,
          categoryName: p.category?.name || "General",
          categoryId: p.categoryId,
          price: Number(v.price ?? p.price ?? 0),
          stockQuantity: Number(v.stockQuantity ?? 0),
        })),
      ),
    [officialProducts],
  );

  // Date Range Boundary Computations
  const { currentRange, priorRange } = useMemo(() => {
    const now = new Date();
    let currentStart: Date;
    let currentEnd: Date = new Date(now.getTime());
    let priorStart: Date;
    let priorEnd: Date;

    if (dateFilter === "today") {
      currentStart = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        0,
        0,
        0,
        0,
      );
      currentEnd = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        59,
        999,
      );
      priorStart = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - 1,
        0,
        0,
        0,
        0,
      );
      priorEnd = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - 1,
        23,
        59,
        59,
        999,
      );
    } else if (dateFilter === "7days") {
      currentStart = new Date(now.getTime() - 7 * 86400000);
      currentEnd = new Date(now.getTime());
      priorStart = new Date(now.getTime() - 14 * 86400000);
      priorEnd = new Date(now.getTime() - 7 * 86400000);
    } else if (dateFilter === "30days") {
      currentStart = new Date(now.getTime() - 30 * 86400000);
      currentEnd = new Date(now.getTime());
      priorStart = new Date(now.getTime() - 60 * 86400000);
      priorEnd = new Date(now.getTime() - 30 * 86400000);
    } else if (dateFilter === "this_month") {
      currentStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      currentEnd = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        0,
        23,
        59,
        59,
        999,
      );
      priorStart = new Date(
        now.getFullYear(),
        now.getMonth() - 1,
        1,
        0,
        0,
        0,
        0,
      );
      priorEnd = new Date(
        now.getFullYear(),
        now.getMonth(),
        0,
        23,
        59,
        59,
        999,
      );
    } else if (dateFilter === "this_year") {
      currentStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
      currentEnd = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
      priorStart = new Date(now.getFullYear() - 1, 0, 1, 0, 0, 0, 0);
      priorEnd = new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999);
    } else if (dateFilter === "custom") {
      const range = appliedCustomRange || {
        start: customStartDate,
        end: customEndDate,
      };
      currentStart = new Date(range.start + "T00:00:00");
      currentEnd = new Date(range.end + "T23:59:59.999");
      const durationMs = Math.max(
        86400000,
        currentEnd.getTime() - currentStart.getTime(),
      );
      priorStart = new Date(currentStart.getTime() - durationMs);
      priorEnd = new Date(currentStart.getTime() - 1);
    } else {
      // all_time fallback
      currentStart = new Date(2020, 0, 1, 0, 0, 0, 0);
      currentEnd = new Date(now.getFullYear() + 1, 11, 31, 23, 59, 59, 999);
      priorStart = new Date(2015, 0, 1, 0, 0, 0, 0);
      priorEnd = new Date(2019, 11, 31, 23, 59, 59, 999);
    }

    return {
      currentRange: { start: currentStart, end: currentEnd },
      priorRange: { start: priorStart, end: priorEnd },
    };
  }, [dateFilter, appliedCustomRange, customStartDate, customEndDate]);

  // Filter Orders by Active Date Range
  const rawOrders: Order[] = ordersData.orders || [];

  const currentPeriodOrders = useMemo(() => {
    return rawOrders.filter((o: any) => {
      const d = o.createdAt ? new Date(o.createdAt).getTime() : 0;
      return (
        d >= currentRange.start.getTime() && d <= currentRange.end.getTime()
      );
    });
  }, [rawOrders, currentRange]);

  const priorPeriodOrders = useMemo(() => {
    return rawOrders.filter((o: any) => {
      const d = o.createdAt ? new Date(o.createdAt).getTime() : 0;
      return d >= priorRange.start.getTime() && d <= priorRange.end.getTime();
    });
  }, [rawOrders, priorRange]);

  // Revenue & Order KPI Calculations
  const currentRevenue = useMemo(() => {
    return currentPeriodOrders
      .filter((o) => o.orderStatus !== "CANCELLED")
      .reduce(
        (sum, o) => sum + Number((o as any).totalAmount ?? (o as any).total ?? 0),
        0,
      );
  }, [currentPeriodOrders]);

  const priorRevenue = useMemo(() => {
    return priorPeriodOrders
      .filter((o) => o.orderStatus !== "CANCELLED")
      .reduce(
        (sum, o) => sum + Number((o as any).totalAmount ?? (o as any).total ?? 0),
        0,
      );
  }, [priorPeriodOrders]);

  const currentOrdersCount = currentPeriodOrders.length;
  const priorOrdersCount = priorPeriodOrders.length;

  const validRevenueOrdersCount = currentPeriodOrders.filter(
    (o) =>
      o.orderStatus !== "CANCELLED" &&
      Number((o as any).totalAmount ?? (o as any).total ?? 0) > 0,
  ).length;

  const averageOrderValue =
    validRevenueOrdersCount > 0 ? currentRevenue / validRevenueOrdersCount : 0;

  // Percentage Growth Calculations
  const revenueGrowthPct = useMemo(() => {
    if (priorRevenue > 0) {
      return ((currentRevenue - priorRevenue) / priorRevenue) * 100;
    }
    return currentRevenue > 0 ? 100 : 0;
  }, [currentRevenue, priorRevenue]);

  const ordersGrowthPct = useMemo(() => {
    if (priorOrdersCount > 0) {
      return ((currentOrdersCount - priorOrdersCount) / priorOrdersCount) * 100;
    }
    return currentOrdersCount > 0 ? 100 : 0;
  }, [currentOrdersCount, priorOrdersCount]);

  // Inventory KPI & Stock Classification
  const totalInventoryUnits = useMemo(
    () => allVariants.reduce((sum, v) => sum + v.stockQuantity, 0),
    [allVariants],
  );

  const lowStockVariants = useMemo(
    () =>
      allVariants.filter((v) => isLowStock(v.stockQuantity, lowStockThreshold)),
    [allVariants, lowStockThreshold],
  );

  const outOfStockVariants = useMemo(
    () => allVariants.filter((v) => isOutOfStock(v.stockQuantity)),
    [allVariants],
  );

  const lowStockProductsCount = useMemo(
    () =>
      officialProducts.filter((p: any) =>
        (p.variants || []).some((v: any) =>
          isLowStock(Number(v.stockQuantity ?? 0), lowStockThreshold),
        ),
      ).length,
    [officialProducts, lowStockThreshold],
  );

  const outOfStockProductsCount = useMemo(
    () =>
      officialProducts.filter((p: any) =>
        (p.variants || []).some((v: any) =>
          isOutOfStock(Number(v.stockQuantity ?? 0)),
        ),
      ).length,
    [officialProducts],
  );

  const inventoryValuation = useMemo(
    () =>
      allVariants.reduce((sum, v) => {
        if (v.stockQuantity > 0 && v.price > 0) {
          return sum + v.stockQuantity * v.price;
        }
        return sum;
      }, 0),
    [allVariants],
  );

  const restockingItems: RestockingVariantRow[] = useMemo(
    () =>
      allVariants
        .filter((v) => v.stockQuantity <= lowStockThreshold)
        .sort((a, b) => a.stockQuantity - b.stockQuantity),
    [allVariants, lowStockThreshold],
  );

  // Customers & Quotes counts
  const totalCustomersCount = Number(
    customersData.total ??
      customersData.pagination?.totalItems ??
      dashboardStats?.customers?.total ??
      (customersData.customers || []).length,
  );
  const quotesList: QuoteRequest[] = quotesData.quotes || [];
  const pendingQuotesCount = quotesList.filter(
    (q) => q.status === "NEW" || q.status === "UNDER_REVIEW" || q.status === "PENDING",
  ).length;

  // Order Fulfillment Pipeline Breakdown
  const completedOrders = currentPeriodOrders.filter(
    (o: any) => (o.orderStatus || o.status) === "DELIVERED",
  ).length;
  const shippedOrders = currentPeriodOrders.filter(
    (o: any) => (o.orderStatus || o.status) === "SHIPPED",
  ).length;
  const processingOrders = currentPeriodOrders.filter(
    (o: any) =>
      (o.orderStatus || o.status) === "PROCESSING" ||
      (o.orderStatus || o.status) === "CONFIRMED",
  ).length;
  const pendingOrders = currentPeriodOrders.filter(
    (o: any) => (o.orderStatus || o.status) === "PENDING",
  ).length;
  const cancelledOrders = currentPeriodOrders.filter(
    (o: any) => (o.orderStatus || o.status) === "CANCELLED",
  ).length;

  // Product Performance Calculations
  const { productSalesList, categoryStats } = useMemo(() => {
    const salesMap = new Map<
      string,
      { unitsSold: number; grossRevenue: number }
    >();

    currentPeriodOrders
      .filter((o) => o.orderStatus !== "CANCELLED")
      .forEach((o) => {
        (o.items || []).forEach((it: any) => {
          const sku = String(it.sku || it.variant?.sku || "")
            .trim()
            .toLowerCase();
          const prodId = String(it.productId || it.product?.id || "").trim();
          const qty = Number(it.quantity) || 1;
          const rev = Number(
            it.lineTotal ??
              it.total ??
              Number(it.unitPrice ?? it.price ?? 0) * qty,
          );

          const key = sku || prodId || "generic-item";
          const current = salesMap.get(key) || { unitsSold: 0, grossRevenue: 0 };
          salesMap.set(key, {
            unitsSold: current.unitsSold + qty,
            grossRevenue: current.grossRevenue + rev,
          });
        });
      });

    const list: ProductSalesRow[] = officialProducts.map((p) => {
      let prodUnits = 0;
      let prodRev = 0;
      const primarySku = String(p.sku || "")
        .trim()
        .toLowerCase();
      if (primarySku && salesMap.has(primarySku)) {
        const s = salesMap.get(primarySku)!;
        prodUnits += s.unitsSold;
        prodRev += s.grossRevenue;
      }
      if (salesMap.has(p.id)) {
        const s = salesMap.get(p.id)!;
        prodUnits += s.unitsSold;
        prodRev += s.grossRevenue;
      }
      (p.variants || []).forEach((v: any) => {
        const vSku = String(v.sku || "")
          .trim()
          .toLowerCase();
        if (vSku && salesMap.has(vSku)) {
          const s = salesMap.get(vSku)!;
          prodUnits += s.unitsSold;
          prodRev += s.grossRevenue;
        }
      });

      const totalStock = (p.variants || []).reduce(
        (sum: number, v: any) => sum + (Number(v.stockQuantity) || 0),
        0,
      );

      return {
        product: p,
        unitsSold: prodUnits,
        grossRevenue: prodRev,
        totalStock,
      };
    });

    const catMap = new Map<
      string,
      { name: string; revenue: number; units: number; count: number }
    >();
    list.forEach((item) => {
      const catName = item.product.category?.name || "General";
      const catEntry = catMap.get(catName) || {
        name: catName,
        revenue: 0,
        units: 0,
        count: 0,
      };
      catEntry.revenue += item.grossRevenue;
      catEntry.units += item.unitsSold;
      catEntry.count += 1;
      catMap.set(catName, catEntry);
    });

    return {
      productSalesList: list,
      categoryStats: Array.from(catMap.values()),
    };
  }, [officialProducts, currentPeriodOrders]);

  const bestSellingProducts = useMemo(() => {
    return [...productSalesList]
      .sort(
        (a, b) =>
          b.unitsSold - a.unitsSold || b.grossRevenue - a.grossRevenue,
      )
      .slice(0, 5);
  }, [productSalesList]);

  const leastSellingProducts = useMemo(() => {
    return [...productSalesList]
      .sort(
        (a, b) =>
          a.unitsSold - b.unitsSold || a.grossRevenue - b.grossRevenue,
      )
      .slice(0, 5);
  }, [productSalesList]);

  // Operational Alerts
  const outOfStockSignature = `out-of-stock:${outOfStockVariants.length}:${outOfStockProductsCount}`;
  const lowStockSignature = `low-stock:${lowStockVariants.length}:${lowStockThreshold}`;
  const pendingOrdersSignature = `pending-orders:${pendingOrders}`;
  const pendingQuotesSignature = `pending-quotes:${pendingQuotesCount}`;

  const activeAlerts = useMemo(() => {
    const alerts: Array<{
      id: string;
      dismissKey: string;
      type: "danger" | "warning" | "info";
      title: string;
      message: string;
      actionText: string;
      onAction: () => void;
    }> = [];

    if (
      outOfStockVariants.length > 0 &&
      !dismissedAlerts.has(outOfStockSignature)
    ) {
      alerts.push({
        id: "out-of-stock",
        dismissKey: outOfStockSignature,
        type: "danger",
        title: "Out-of-Stock Variants",
        message: `${outOfStockVariants.length} product variants across ${outOfStockProductsCount} products have 0 units in stock.`,
        actionText: "Restock Now",
        onAction: () =>
          onNavigateSection("inventory", { statusFilter: "out_of_stock" }),
      });
    }

    if (
      lowStockVariants.length > 0 &&
      !dismissedAlerts.has(lowStockSignature)
    ) {
      alerts.push({
        id: "low-stock",
        dismissKey: lowStockSignature,
        type: "warning",
        title: "Low Stock Alert",
        message: `${lowStockVariants.length} variants are at or below the threshold (≤ ${lowStockThreshold} units).`,
        actionText: "Review Low Stock",
        onAction: () =>
          onNavigateSection("inventory", { statusFilter: "low_stock" }),
      });
    }

    if (pendingOrders > 0 && !dismissedAlerts.has(pendingOrdersSignature)) {
      alerts.push({
        id: "pending-orders",
        dismissKey: pendingOrdersSignature,
        type: "warning",
        title: "Pending Orders",
        message: `${pendingOrders} customer orders are awaiting confirmation.`,
        actionText: "Process Orders",
        onAction: () => onNavigateSection("orders", { filter: "PENDING" }),
      });
    }

    if (
      pendingQuotesCount > 0 &&
      !dismissedAlerts.has(pendingQuotesSignature)
    ) {
      alerts.push({
        id: "pending-quotes",
        dismissKey: pendingQuotesSignature,
        type: "info",
        title: "Open Commercial Quotes",
        message: `${pendingQuotesCount} commercial RFQs are awaiting review.`,
        actionText: "Manage Quotes",
        onAction: () => onNavigateSection("quotes", { statusFilter: "NEW" }),
      });
    }

    return alerts;
  }, [
    outOfStockVariants.length,
    outOfStockProductsCount,
    outOfStockSignature,
    lowStockVariants.length,
    lowStockThreshold,
    lowStockSignature,
    pendingOrders,
    pendingOrdersSignature,
    pendingQuotesCount,
    pendingQuotesSignature,
    dismissedAlerts,
    onNavigateSection,
  ]);

  // Revenue Chart Buckets
  const chartBuckets = useMemo((): ChartBucket[] => {
    const buckets: ChartBucket[] = [];
    const endMs = currentRange.end.getTime();

    if (chartGranularity === "daily") {
      const cur = new Date(currentRange.start);
      cur.setHours(0, 0, 0, 0);

      while (cur.getTime() <= endMs) {
        const next = new Date(cur);
        next.setDate(next.getDate() + 1);

        const bucketOrders = currentPeriodOrders.filter((o: any) => {
          const ot = o.createdAt ? new Date(o.createdAt).getTime() : 0;
          return ot >= cur.getTime() && ot < next.getTime();
        });

        const rev = bucketOrders
          .filter((o) => o.orderStatus !== "CANCELLED")
          .reduce(
            (sum, o) =>
              sum + Number((o as any).totalAmount ?? (o as any).total ?? 0),
            0,
          );

        buckets.push({
          key: cur.toISOString().slice(0, 10),
          label: cur.toLocaleDateString("en-IN", {
            month: "short",
            day: "numeric",
          }),
          date: new Date(cur),
          revenue: rev,
          orderCount: bucketOrders.length,
        });

        cur.setDate(cur.getDate() + 1);
        if (buckets.length > 90) break;
      }
    } else if (chartGranularity === "weekly") {
      const cur = new Date(currentRange.start);
      cur.setHours(0, 0, 0, 0);

      let weekIdx = 1;
      while (cur.getTime() <= endMs) {
        const next = new Date(cur.getTime() + 7 * 86400000);

        const bucketOrders = currentPeriodOrders.filter((o: any) => {
          const ot = o.createdAt ? new Date(o.createdAt).getTime() : 0;
          return ot >= cur.getTime() && ot < next.getTime();
        });

        const rev = bucketOrders
          .filter((o) => o.orderStatus !== "CANCELLED")
          .reduce(
            (sum, o) =>
              sum + Number((o as any).totalAmount ?? (o as any).total ?? 0),
            0,
          );

        buckets.push({
          key: `week-${weekIdx}`,
          label: `Wk ${weekIdx} (${cur.toLocaleDateString("en-IN", { month: "short", day: "numeric" })})`,
          date: new Date(cur),
          revenue: rev,
          orderCount: bucketOrders.length,
        });

        cur.setTime(next.getTime());
        weekIdx++;
        if (buckets.length > 52) break;
      }
    } else {
      const cur = new Date(
        currentRange.start.getFullYear(),
        currentRange.start.getMonth(),
        1,
      );

      while (cur.getTime() <= endMs) {
        const next = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);

        const bucketOrders = currentPeriodOrders.filter((o: any) => {
          const ot = o.createdAt ? new Date(o.createdAt).getTime() : 0;
          return ot >= cur.getTime() && ot < next.getTime();
        });

        const rev = bucketOrders
          .filter((o) => o.orderStatus !== "CANCELLED")
          .reduce(
            (sum, o) =>
              sum + Number((o as any).totalAmount ?? (o as any).total ?? 0),
            0,
          );

        buckets.push({
          key: `${cur.getFullYear()}-${cur.getMonth() + 1}`,
          label: cur.toLocaleDateString("en-IN", {
            month: "short",
            year: "2-digit",
          }),
          date: new Date(cur),
          revenue: rev,
          orderCount: bucketOrders.length,
        });

        cur.setMonth(cur.getMonth() + 1);
        if (buckets.length > 24) break;
      }
    }

    return buckets;
  }, [currentPeriodOrders, currentRange, chartGranularity]);

  // Handle custom date range submit (enforce start <= end)
  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (customStartDate && customEndDate) {
      if (customStartDate <= customEndDate) {
        setAppliedCustomRange({ start: customStartDate, end: customEndDate });
      } else {
        setAppliedCustomRange({ start: customEndDate, end: customStartDate });
        setCustomStartDate(customEndDate);
        setCustomEndDate(customStartDate);
      }
    }
  };

  // Column definitions for DataTable sections
  const recentOrderColumns = useMemo<AdminColumnDef<Order>[]>(
    () => [
      {
        id: "orderNumber",
        header: "Order #",
        accessorFn: (row) => row.orderNumber,
        cell: (ctx) => (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
            {ctx.row.original.orderNumber}
          </code>
        ),
      },
      {
        id: "customer",
        header: "Customer",
        accessorFn: (row) =>
          row.customerName ||
          row.shippingAddress?.recipientName ||
          "Customer",
        cell: (ctx) => {
          const o = ctx.row.original;
          return (
            <div>
              <div className="font-medium text-foreground">
                {o.customerName ||
                  o.shippingAddress?.recipientName ||
                  "Enterprise Buyer"}
              </div>
              <div className="text-xs text-muted-foreground">
                {o.customerEmail || "—"}
              </div>
            </div>
          );
        },
      },
      {
        id: "createdAt",
        header: "Order Date",
        accessorFn: (row) => row.createdAt,
        cell: (ctx) => (
          <span className="whitespace-nowrap text-muted-foreground">
            {formatDate(ctx.row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "items",
        header: "Items",
        enableSorting: false,
        accessorFn: (row) => (row.items || []).length,
        cell: (ctx) => (
          <span className="line-clamp-2 max-w-[220px] text-xs text-muted-foreground">
            {(ctx.row.original.items || [])
              .map(
                (it: any) =>
                  `${it.productName || "Item"} (x${it.quantity || 1})`,
              )
              .join(", ")}
          </span>
        ),
      },
      {
        id: "amount",
        header: "Amount",
        accessorFn: (row: any) => Number(row.totalAmount ?? row.total ?? 0),
        cell: (ctx) => (
          <span className="font-semibold tabular-nums text-foreground">
            {formatINR(
              Number(
                (ctx.row.original as any).totalAmount ??
                  (ctx.row.original as any).total ??
                  0,
              ),
            )}
          </span>
        ),
      },
      {
        id: "payment",
        header: "Payment",
        accessorFn: (row) => row.paymentStatus || row.paymentMethod || "COD",
        cell: (ctx) => {
          const o = ctx.row.original;
          return (
            <StatusBadge
              status={String(o.paymentStatus || "PENDING")}
              label={o.paymentMethod || String(o.paymentStatus || "COD")}
            />
          );
        },
      },
      {
        id: "orderStatus",
        header: "Fulfillment",
        accessorFn: (row) => row.orderStatus,
        cell: (ctx) => (
          <StatusBadge status={String(ctx.row.original.orderStatus || "PENDING")} />
        ),
      },
      {
        id: "actions",
        header: "Action",
        enableSorting: false,
        cell: () => (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onNavigateSection("orders")}
          >
            View
          </Button>
        ),
      },
    ],
    [onNavigateSection],
  );

  const productPerformanceColumns = useMemo<
    AdminColumnDef<ProductSalesRow>[]
  >(
    () => [
      {
        id: "product",
        header: "Product",
        accessorFn: (row) => row.product.name,
        cell: (ctx) => {
          const p = ctx.row.original.product;
          return (
            <div>
              <div className="font-medium text-foreground">{p.name}</div>
              <div className="text-xs text-muted-foreground">
                SKU:{" "}
                <code className="font-mono">
                  {p.sku || (p.variants && p.variants[0]?.sku) || "SKU-GEN"}
                </code>
              </div>
            </div>
          );
        },
      },
      {
        id: "category",
        header: "Category",
        accessorFn: (row) => row.product.category?.name || "General",
        cell: (ctx) => (
          <Badge variant="outline" className="font-normal">
            {ctx.row.original.product.category?.name || "General"}
          </Badge>
        ),
      },
      {
        id: "unitsSold",
        header: "Units Sold",
        accessorFn: (row) => row.unitsSold,
        cell: (ctx) => (
          <span className="tabular-nums">
            <strong className="font-semibold text-foreground">
              {ctx.row.original.unitsSold}
            </strong>{" "}
            units
          </span>
        ),
      },
      {
        id: "grossRevenue",
        header: "Gross Revenue",
        accessorFn: (row) => row.grossRevenue,
        cell: (ctx) => (
          <span className="font-semibold tabular-nums text-primary">
            {formatINR(ctx.row.original.grossRevenue)}
          </span>
        ),
      },
      {
        id: "stock",
        header: "Stock Level",
        accessorFn: (row) => row.totalStock,
        cell: (ctx) => {
          const totalStock = ctx.row.original.totalStock;
          const tone =
            totalStock <= 0
              ? "danger"
              : totalStock <= lowStockThreshold
                ? "warning"
                : "success";
          return (
            <StatusBadge tone={tone} label={`${totalStock} in stock`} />
          );
        },
      },
    ],
    [lowStockThreshold],
  );

  const restockingColumns = useMemo<AdminColumnDef<RestockingVariantRow>[]>(
    () => [
      {
        id: "product",
        header: "Product / Variant",
        accessorFn: (row) => row.productName,
        cell: (ctx) => {
          const item = ctx.row.original;
          return (
            <div>
              <div className="font-medium text-foreground">
                {item.productName}
              </div>
              <div className="text-xs text-muted-foreground">
                {item.name || item.dimensions || item.packSize || "Standard"}
              </div>
            </div>
          );
        },
      },
      {
        id: "sku",
        header: "SKU",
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
        id: "stock",
        header: "Available Stock",
        accessorFn: (row) => row.stockQuantity,
        cell: (ctx) => {
          const qty = ctx.row.original.stockQuantity;
          return (
            <span className="tabular-nums">
              <strong
                className={cn(
                  "font-semibold",
                  qty <= 0
                    ? "text-destructive"
                    : "text-amber-600 dark:text-amber-400",
                )}
              >
                {qty}
              </strong>{" "}
              units
            </span>
          );
        },
      },
      {
        id: "status",
        header: "Stock Status",
        accessorFn: (row) => (row.stockQuantity <= 0 ? "OUT_OF_STOCK" : "LOW_STOCK"),
        cell: (ctx) =>
          ctx.row.original.stockQuantity <= 0 ? (
            <StatusBadge status="OUT_OF_STOCK" label="Out of Stock (0)" />
          ) : (
            <StatusBadge
              status="LOW_STOCK"
              label={`Low Stock (<= ${lowStockThreshold})`}
            />
          ),
      },
      {
        id: "actions",
        header: "Action",
        enableSorting: false,
        cell: () => (
          <Button
            type="button"
            size="sm"
            onClick={() => onNavigateSection("inventory")}
          >
            Restock
          </Button>
        ),
      },
    ],
    [lowStockThreshold, onNavigateSection],
  );

  const recentTransactionColumns = useMemo<
    AdminColumnDef<RecentTransactionRow>[]
  >(
    () => [
      {
        id: "paymentId",
        header: "Payment ID / UTR",
        accessorFn: (row) => row.paymentId || row.id,
        cell: (ctx) => {
          const tx = ctx.row.original;
          return (
            <div>
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                {tx.paymentId || tx.id}
              </code>
              {tx.bankReference && (
                <div className="mt-0.5 text-xs text-muted-foreground">
                  UTR: {tx.bankReference}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "order",
        header: "Order",
        accessorFn: (row) => row.orderNumber || row.orderId || "",
        cell: (ctx) => (
          <span className="font-medium text-foreground">
            {ctx.row.original.orderNumber || ctx.row.original.orderId}
          </span>
        ),
      },
      {
        id: "customer",
        header: "Customer",
        accessorFn: (row) => row.customerName || "",
        cell: (ctx) => {
          const tx = ctx.row.original;
          return (
            <div>
              <div className="text-foreground">{tx.customerName}</div>
              <div className="text-xs text-muted-foreground">
                {tx.customerEmail}
              </div>
            </div>
          );
        },
      },
      {
        id: "amount",
        header: "Amount",
        accessorFn: (row) => row.amount,
        cell: (ctx) => (
          <span className="font-semibold tabular-nums text-foreground">
            {formatINR(ctx.row.original.amount)}
          </span>
        ),
      },
      {
        id: "method",
        header: "Method",
        accessorFn: (row) => row.paymentMethod || "GATEWAY",
        cell: (ctx) => (
          <Badge variant="outline" className="font-normal">
            {ctx.row.original.paymentMethod || "GATEWAY"}
          </Badge>
        ),
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (row) => row.status,
        cell: (ctx) => (
          <StatusBadge status={String(ctx.row.original.status || "PENDING")} />
        ),
      },
      {
        id: "createdAt",
        header: "Date",
        accessorFn: (row) => row.createdAt,
        cell: (ctx) => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {formatDate(ctx.row.original.createdAt)}
          </span>
        ),
      },
    ],
    [],
  );

  const recentCustomerColumns = useMemo<AdminColumnDef<RecentCustomerRow>[]>(
    () => [
      {
        id: "name",
        header: "Customer Name",
        accessorFn: (row) => row.name,
        cell: (ctx) => (
          <span className="font-medium text-foreground">
            {ctx.row.original.name}
          </span>
        ),
      },
      {
        id: "email",
        header: "Email Address",
        accessorFn: (row) => row.email,
        cell: (ctx) => (
          <span className="text-muted-foreground">
            {ctx.row.original.email}
          </span>
        ),
      },
      {
        id: "phone",
        header: "Phone",
        accessorFn: (row) => row.phone || "",
        cell: (ctx) => (
          <span className="tabular-nums text-muted-foreground">
            {ctx.row.original.phone || "—"}
          </span>
        ),
      },
      {
        id: "role",
        header: "Role",
        accessorFn: (row) => row.role,
        cell: (ctx) => (
          <Badge variant="outline" className="font-normal">
            {ctx.row.original.role}
          </Badge>
        ),
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (row) => row.status,
        cell: (ctx) => (
          <StatusBadge status={String(ctx.row.original.status || "ACTIVE")} />
        ),
      },
      {
        id: "createdAt",
        header: "Joined",
        accessorFn: (row) => row.createdAt,
        cell: (ctx) => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {formatDate(ctx.row.original.createdAt)}
          </span>
        ),
      },
    ],
    [],
  );

  const recentOrdersSlice = useMemo(
    () => currentPeriodOrders.slice(0, 5),
    [currentPeriodOrders],
  );

  const recentTransactionsSlice: RecentTransactionRow[] = useMemo(
    () => (dashboardStats?.recentTransactions || []).slice(0, 6),
    [dashboardStats],
  );

  const recentCustomersSlice: RecentCustomerRow[] = useMemo(
    () => dashboardStats?.customers?.recent || [],
    [dashboardStats],
  );

  const revenueSparkline = useMemo(
    () => chartBuckets.map((b) => b.revenue),
    [chartBuckets],
  );

  const ordersSparkline = useMemo(
    () => chartBuckets.map((b) => b.orderCount),
    [chartBuckets],
  );

  const isChartEmpty =
    chartBuckets.length === 0 ||
    chartBuckets.every((b) => b.revenue === 0 && b.orderCount === 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Store revenue, orders, payments, customers, and inventory overview."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => loadDashboardData(true)}
              disabled={refreshing}
              data-testid="refresh-telemetry-btn"
              title="Reload dashboard metrics"
            >
              <RefreshCw
                className={cn("h-4 w-4", refreshing && "animate-spin")}
                aria-hidden="true"
              />
              <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
            </Button>

            {onNavigateStorefront && (
              <Button
                type="button"
                variant="outline"
                onClick={onNavigateStorefront}
                title="Open customer storefront"
              >
                <Store className="h-4 w-4" aria-hidden="true" />
                <span>Storefront</span>
              </Button>
            )}

            <Button
              type="button"
              onClick={() => onNavigateSection("products")}
              data-testid="quick-add-product-btn"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Product</span>
            </Button>
          </>
        }
      />

      <SectionStatusBanner
        state={quotesFeed}
        label="commercial quotes"
        timeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetry={loadQuotesSection}
        testId="quotes-widget"
      />

      {/* Date Filter & Quick Actions Toolbar */}
      <div
        className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3 sm:p-4"
        data-testid="dashboard-date-filter-bar"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Dashboard Date Filters"
          >
            <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Time Window:
            </span>
            {DATE_FILTER_OPTIONS.map((opt) => (
              <Button
                key={opt.key}
                type="button"
                size="sm"
                variant={dateFilter === opt.key ? "default" : "outline"}
                onClick={() => setDateFilter(opt.key)}
                data-testid={opt.testId}
              >
                {opt.label}
              </Button>
            ))}
            <Button
              type="button"
              size="sm"
              variant={dateFilter === "custom" ? "default" : "outline"}
              onClick={() => {
                setDateFilter("custom");
                setAppliedCustomRange({
                  start: customStartDate,
                  end: customEndDate,
                });
              }}
              data-testid="filter-date-custom"
            >
              Custom Range
            </Button>
          </div>

          <div
            className="flex flex-wrap items-center gap-2"
            aria-label="Quick Actions"
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onNavigateSection("orders")}
            >
              <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Orders</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onNavigateSection("payments")}
            >
              <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Payments</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onNavigateSection("inventory")}
            >
              <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Inventory</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onNavigateSection("reports")}
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reports</span>
            </Button>
          </div>
        </div>

        {dateFilter === "custom" && (
          <form
            onSubmit={handleApplyCustomRange}
            className="flex flex-wrap items-center gap-2 border-t border-border pt-3"
          >
            <label
              htmlFor="custom-start-date"
              className="text-xs font-medium text-muted-foreground"
            >
              From
            </label>
            <Input
              id="custom-start-date"
              type="date"
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
              required
              data-testid="custom-start-date-input"
              className="h-8 w-auto bg-background text-sm"
            />
            <label
              htmlFor="custom-end-date"
              className="text-xs font-medium text-muted-foreground"
            >
              To
            </label>
            <Input
              id="custom-end-date"
              type="date"
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
              required
              data-testid="custom-end-date-input"
              className="h-8 w-auto bg-background text-sm"
            />
            <Button
              type="submit"
              size="sm"
              data-testid="apply-custom-date-btn"
            >
              Apply
            </Button>
          </form>
        )}
      </div>

      {/* Actionable Operational Alerts Banner */}
      {activeAlerts.length > 0 && (
        <div className="space-y-2" data-testid="dashboard-alerts-panel">
          {activeAlerts.map((alert) => {
            const alertStyles =
              alert.type === "danger"
                ? "border-destructive/40 bg-destructive/10 text-foreground"
                : alert.type === "warning"
                  ? "border-amber-500/40 bg-amber-500/10 text-foreground"
                  : "border-border bg-muted/60 text-foreground";
            const iconColor =
              alert.type === "danger"
                ? "text-destructive"
                : alert.type === "warning"
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-primary";

            return (
              <div
                key={alert.id}
                role="alert"
                className={cn(
                  "flex flex-col gap-3 rounded-lg border px-4 py-3 sm:flex-row sm:items-center sm:justify-between",
                  alertStyles,
                )}
              >
                <div className="flex items-start gap-2.5 sm:items-center">
                  <AlertTriangle
                    className={cn("mt-0.5 h-4 w-4 shrink-0 sm:mt-0", iconColor)}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 text-sm">
                    <strong className="font-semibold text-foreground">
                      {alert.title}:
                    </strong>{" "}
                    <span className="text-muted-foreground">
                      {alert.message}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={alert.onAction}
                    data-testid={`alert-action-${alert.id}`}
                    className="bg-card"
                  >
                    {alert.actionText}
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-muted-foreground hover:text-foreground"
                    onClick={() =>
                      setDismissedAlerts(
                        (prev) => new Set([...prev, alert.dismissKey]),
                      )
                    }
                    title="Dismiss alert"
                    aria-label="Dismiss alert"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Section 1: KPI Cards */}
      <DashboardKpiSection
        ordersFeed={ordersFeed}
        catalogFeed={catalogFeed}
        customersFeed={customersFeed}
        statsFeed={statsFeed}
        dashboardStats={dashboardStats}
        requestTimeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        loadOrdersSection={loadOrdersSection}
        loadCatalogSection={loadCatalogSection}
        loadCustomersSection={loadCustomersSection}
        onNavigateSection={onNavigateSection}
        currentRevenue={currentRevenue}
        priorRevenue={priorRevenue}
        revenueGrowthPct={revenueGrowthPct}
        revenueSparkline={revenueSparkline}
        currentOrdersCount={currentOrdersCount}
        priorOrdersCount={priorOrdersCount}
        completedOrders={completedOrders}
        ordersGrowthPct={ordersGrowthPct}
        ordersSparkline={ordersSparkline}
        totalCustomersCount={totalCustomersCount}
        lowStockProductsCount={lowStockProductsCount}
        lowStockVariantsCount={lowStockVariants.length}
        lowStockThreshold={lowStockThreshold}
        averageOrderValue={averageOrderValue}
        validRevenueOrdersCount={validRevenueOrdersCount}
        totalProductsCount={totalProductsCount}
        allVariantsCount={allVariants.length}
        totalInventoryUnits={totalInventoryUnits}
        outOfStockProductsCount={outOfStockProductsCount}
        outOfStockVariantsCount={outOfStockVariants.length}
      />

      {/* Section 2: Revenue & Orders Chart */}
      <DashboardRevenueSection
        chartGranularity={chartGranularity}
        onChangeGranularity={setChartGranularity}
        ordersFeed={ordersFeed}
        requestTimeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetryOrders={loadOrdersSection}
        currentRevenue={currentRevenue}
        priorRevenue={priorRevenue}
        revenueGrowthPct={revenueGrowthPct}
        currentOrdersCount={currentOrdersCount}
        priorOrdersCount={priorOrdersCount}
        ordersGrowthPct={ordersGrowthPct}
        currentPeriodOrdersCount={currentPeriodOrders.length}
        isChartEmpty={isChartEmpty}
        dateFilter={dateFilter}
        chartBuckets={chartBuckets}
      />

      {/* Section 3: Order Fulfillment Pipeline & Recent Orders */}
      <DashboardOrdersSection
        ordersFeed={ordersFeed}
        requestTimeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetryOrders={loadOrdersSection}
        onNavigateSection={onNavigateSection}
        currentOrdersCount={currentOrdersCount}
        completedOrders={completedOrders}
        shippedOrders={shippedOrders}
        processingOrders={processingOrders}
        pendingOrders={pendingOrders}
        cancelledOrders={cancelledOrders}
        recentOrderColumns={recentOrderColumns}
        recentOrdersSlice={recentOrdersSlice}
        rawOrdersCount={rawOrders.length}
      />

      {/* Section 4 & 5: Product Performance & Category Contribution */}
      <DashboardCatalogSection
        productTab={productTab}
        onChangeProductTab={setProductTab}
        catalogFeed={catalogFeed}
        requestTimeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetryCatalog={loadCatalogSection}
        productPerformanceColumns={productPerformanceColumns}
        bestSellingProducts={bestSellingProducts}
        leastSellingProducts={leastSellingProducts}
        rawProductsCount={rawProducts.length}
        categoryStats={categoryStats}
        currentRevenue={currentRevenue}
        onNavigateSection={onNavigateSection}
      />

      {/* Section 6: Low-Stock & Inventory Overview */}
      <DashboardInventorySection
        catalogFeed={catalogFeed}
        requestTimeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetryCatalog={loadCatalogSection}
        lowStockThreshold={lowStockThreshold}
        inventoryValuation={inventoryValuation}
        totalInventoryUnits={totalInventoryUnits}
        allVariantsCount={allVariants.length}
        restockingItems={restockingItems}
        restockingColumns={restockingColumns}
        onNavigateSection={onNavigateSection}
      />

      {/* Section 7, 8 & 9: Recent Payments, Registrations & System Status */}
      <DashboardActivitySection
        statsFeed={statsFeed}
        healthFeed={healthFeed}
        dashboardStats={dashboardStats}
        health={health}
        requestTimeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetryStats={loadStatsSection}
        onRetryHealth={loadHealthSection}
        onNavigateSection={onNavigateSection}
        recentTransactionColumns={recentTransactionColumns}
        recentTransactionsSlice={recentTransactionsSlice}
        recentCustomerColumns={recentCustomerColumns}
        recentCustomersSlice={recentCustomersSlice}
      />
    </div>
  );
}
