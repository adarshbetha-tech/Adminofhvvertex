import React from "react";
import {
  AlertCircle,
  AlertTriangle,
  Boxes,
  Clock,
  IndianRupee,
  Package,
  ReceiptText,
  ShoppingBag,
  Users,
} from "lucide-react";
import { formatINR } from "../../utils/formatters";
import { StatCard } from "../ui";
import { SectionStatusBanner } from "./SectionStatusBanner";
import type { WidgetState } from "./dashboardTypes";

export interface DashboardKpiSectionProps {
  ordersFeed: WidgetState<any>;
  catalogFeed: WidgetState<any>;
  customersFeed: WidgetState<any>;
  statsFeed: WidgetState<any>;
  dashboardStats: any;
  requestTimeoutMs: number;
  elapsedSeconds: number;
  loadOrdersSection: () => void;
  loadCatalogSection: () => void;
  loadCustomersSection: () => void;
  onNavigateSection: (section: string, state?: any) => void;
  currentRevenue: number;
  priorRevenue: number;
  revenueGrowthPct: number;
  revenueSparkline: number[];
  currentOrdersCount: number;
  priorOrdersCount: number;
  completedOrders: number;
  ordersGrowthPct: number;
  ordersSparkline: number[];
  totalCustomersCount: number;
  lowStockProductsCount: number;
  lowStockVariantsCount: number;
  lowStockThreshold: number;
  averageOrderValue: number;
  validRevenueOrdersCount: number;
  totalProductsCount: number;
  allVariantsCount: number;
  totalInventoryUnits: number;
  outOfStockProductsCount: number;
  outOfStockVariantsCount: number;
}

export function DashboardKpiSection({
  ordersFeed,
  catalogFeed,
  customersFeed,
  statsFeed,
  dashboardStats,
  requestTimeoutMs,
  elapsedSeconds,
  loadOrdersSection,
  loadCatalogSection,
  loadCustomersSection,
  onNavigateSection,
  currentRevenue,
  priorRevenue,
  revenueGrowthPct,
  revenueSparkline,
  currentOrdersCount,
  priorOrdersCount,
  completedOrders,
  ordersGrowthPct,
  ordersSparkline,
  totalCustomersCount,
  lowStockProductsCount,
  lowStockVariantsCount,
  lowStockThreshold,
  averageOrderValue,
  validRevenueOrdersCount,
  totalProductsCount,
  allVariantsCount,
  totalInventoryUnits,
  outOfStockProductsCount,
  outOfStockVariantsCount,
}: DashboardKpiSectionProps) {
  return (
    <div>
      <SectionStatusBanner
        state={ordersFeed}
        label="order and revenue KPIs"
        timeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetry={loadOrdersSection}
        testId="kpi-orders-widget"
      />
      <SectionStatusBanner
        state={catalogFeed}
        label="catalog and inventory KPIs"
        timeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetry={loadCatalogSection}
        testId="kpi-catalog-widget"
      />
      <SectionStatusBanner
        state={customersFeed}
        label="customer directory count"
        timeoutMs={requestTimeoutMs}
        elapsedSeconds={elapsedSeconds}
        onRetry={loadCustomersSection}
        testId="kpi-customers-widget"
      />

      <div className="space-y-4" data-testid="kpi-cards-grid">
        {/* Primary KPI Row: Revenue, Orders, Pending Payments, Customers, Low Stock */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard
            testId="kpi-total-revenue"
            label="Revenue"
            value={formatINR(currentRevenue)}
            change={
              revenueGrowthPct > 0
                ? `+${revenueGrowthPct.toFixed(1)}%`
                : `${revenueGrowthPct.toFixed(1)}%`
            }
            changeTone={
              revenueGrowthPct > 0
                ? "positive"
                : revenueGrowthPct < 0
                  ? "negative"
                  : "neutral"
            }
            hint={`Prior: ${formatINR(priorRevenue)}`}
            icon={IndianRupee}
            sparkline={revenueSparkline}
            loading={ordersFeed.status === "loading"}
            onClick={() => onNavigateSection("orders")}
          />

          <StatCard
            testId="kpi-total-orders"
            label="Orders"
            value={currentOrdersCount.toLocaleString()}
            change={
              ordersGrowthPct > 0
                ? `+${ordersGrowthPct.toFixed(1)}%`
                : `${ordersGrowthPct.toFixed(1)}%`
            }
            changeTone={
              ordersGrowthPct > 0
                ? "positive"
                : ordersGrowthPct < 0
                  ? "negative"
                  : "neutral"
            }
            hint={`${completedOrders} delivered (Prior: ${priorOrdersCount})`}
            icon={ShoppingBag}
            sparkline={ordersSparkline}
            loading={ordersFeed.status === "loading"}
            onClick={() => onNavigateSection("orders")}
          />

          <StatCard
            testId="kpi-pending-payments"
            label="Pending Payments"
            value={Number(dashboardStats?.payments?.pending ?? 0).toLocaleString()}
            changeTone={
              Number(dashboardStats?.payments?.pending ?? 0) > 0
                ? "negative"
                : "neutral"
            }
            hint="Awaiting gateway confirmation"
            icon={Clock}
            loading={statsFeed.status === "loading"}
            onClick={() => onNavigateSection("payments")}
          />

          <StatCard
            testId="kpi-total-customers"
            label="Customers"
            value={totalCustomersCount.toLocaleString()}
            hint="Registered accounts"
            icon={Users}
            loading={customersFeed.status === "loading"}
            onClick={() => onNavigateSection("customers")}
          />

          <StatCard
            testId="kpi-low-stock"
            label="Low Stock"
            value={lowStockProductsCount.toLocaleString()}
            change={
              lowStockVariantsCount > 0 ? `${lowStockVariantsCount} variants` : "Healthy"
            }
            changeTone={lowStockProductsCount > 0 ? "negative" : "positive"}
            hint={`Threshold ≤ ${lowStockThreshold} units`}
            icon={AlertTriangle}
            loading={catalogFeed.status === "loading"}
            onClick={() =>
              onNavigateSection("inventory", { statusFilter: "low_stock" })
            }
          />
        </div>

        {/* Secondary Operational KPI Row */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            testId="kpi-average-order-value"
            label="Average Order Value"
            value={formatINR(averageOrderValue)}
            hint={
              validRevenueOrdersCount > 0
                ? `Across ${validRevenueOrdersCount} paying orders`
                : "No paid orders in window"
            }
            icon={ReceiptText}
            loading={ordersFeed.status === "loading"}
            onClick={() => onNavigateSection("orders")}
          />

          <StatCard
            testId="kpi-total-products"
            label="Catalog Products"
            value={totalProductsCount.toLocaleString()}
            hint={`${allVariantsCount} active variant SKUs`}
            icon={Package}
            loading={catalogFeed.status === "loading"}
            onClick={() => onNavigateSection("products")}
          />

          <StatCard
            testId="kpi-inventory-units"
            label="Inventory Units"
            value={totalInventoryUnits.toLocaleString()}
            hint={`Across ${allVariantsCount} catalog variants`}
            icon={Boxes}
            loading={catalogFeed.status === "loading"}
            onClick={() => onNavigateSection("inventory")}
          />

          <StatCard
            testId="kpi-out-of-stock"
            label="Out of Stock"
            value={outOfStockProductsCount.toLocaleString()}
            changeTone={outOfStockProductsCount > 0 ? "negative" : "neutral"}
            hint={`${outOfStockVariantsCount} variants depleted (0 units)`}
            icon={AlertCircle}
            loading={catalogFeed.status === "loading"}
            onClick={() =>
              onNavigateSection("inventory", { statusFilter: "out_of_stock" })
            }
          />
        </div>
      </div>
    </div>
  );
}
