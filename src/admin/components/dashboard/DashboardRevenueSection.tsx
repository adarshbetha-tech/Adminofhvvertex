import React, { Suspense, lazy } from "react";
import { BarChart3 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatINR } from "../../utils/formatters";
import { EmptyState } from "../ui";
import { SectionStatusBanner } from "./SectionStatusBanner";
import type { ChartBucket, WidgetState } from "./dashboardTypes";

const DashboardRevenueChart = lazy(() => import("../DashboardRevenueChart"));

export interface DashboardRevenueSectionProps {
  chartGranularity: "daily" | "weekly" | "monthly";
  onChangeGranularity: (g: "daily" | "weekly" | "monthly") => void;
  ordersFeed: WidgetState<any>;
  requestTimeoutMs: number;
  elapsedSeconds: number;
  onRetryOrders: () => void;
  currentRevenue: number;
  priorRevenue: number;
  revenueGrowthPct: number;
  currentOrdersCount: number;
  priorOrdersCount: number;
  ordersGrowthPct: number;
  currentPeriodOrdersCount: number;
  isChartEmpty: boolean;
  dateFilter: string;
  chartBuckets: ChartBucket[];
}

export function DashboardRevenueSection({
  chartGranularity,
  onChangeGranularity,
  ordersFeed,
  requestTimeoutMs,
  elapsedSeconds,
  onRetryOrders,
  currentRevenue,
  priorRevenue,
  revenueGrowthPct,
  currentOrdersCount,
  priorOrdersCount,
  ordersGrowthPct,
  currentPeriodOrdersCount,
  isChartEmpty,
  dateFilter,
  chartBuckets,
}: DashboardRevenueSectionProps) {
  return (
    <Card data-testid="revenue-analytics-card">
      <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base font-semibold">
            Revenue &amp; Orders Trend
          </CardTitle>
          <CardDescription>
            Revenue and order count over the selected time window
          </CardDescription>
        </div>
        <div
          className="inline-flex rounded-md border border-border bg-muted p-0.5"
          role="group"
          aria-label="Chart Interval Granularity"
        >
          {(["daily", "weekly", "monthly"] as const).map((granularity) => (
            <button
              key={granularity}
              type="button"
              onClick={() => onChangeGranularity(granularity)}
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
        <SectionStatusBanner
          state={ordersFeed}
          label="revenue and order trend"
          timeoutMs={requestTimeoutMs}
          elapsedSeconds={elapsedSeconds}
          onRetry={onRetryOrders}
          testId="revenue-chart-widget"
        />

        <div className="mb-5 grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-muted/30 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="p-3.5">
            <div className="text-xs font-medium text-muted-foreground">
              Window Revenue
            </div>
            <div className="mt-1 font-display text-xl font-bold tabular-nums text-primary">
              {formatINR(currentRevenue)}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              From {currentPeriodOrdersCount} recorded orders
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-xs font-medium text-muted-foreground">
              Previous Period Revenue
            </div>
            <div className="mt-1 font-display text-xl font-bold tabular-nums text-foreground">
              {formatINR(priorRevenue)}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs">
              <span
                className={cn(
                  "font-semibold",
                  revenueGrowthPct > 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : revenueGrowthPct < 0
                      ? "text-destructive"
                      : "text-muted-foreground",
                )}
              >
                {revenueGrowthPct > 0
                  ? `+${revenueGrowthPct.toFixed(1)}%`
                  : `${revenueGrowthPct.toFixed(1)}%`}
              </span>
              <span className="text-muted-foreground">vs prior window</span>
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-xs font-medium text-muted-foreground">
              Order Volume
            </div>
            <div className="mt-1 font-display text-xl font-bold tabular-nums text-foreground">
              {currentOrdersCount}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                vs {priorOrdersCount}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {ordersGrowthPct > 0
                ? `+${ordersGrowthPct.toFixed(1)}% order change`
                : "Selected vs prior window"}
            </div>
          </div>
        </div>

        {isChartEmpty ? (
          <div data-testid="chart-empty-state">
            <EmptyState
              icon={<BarChart3 className="h-5 w-5" />}
              title="No order revenue recorded in selected period"
              description={`No orders matched the current date filter (${dateFilter}). Choose Last 30 Days or All Time to inspect historical revenue.`}
              className="py-10"
            />
          </div>
        ) : (
          <div data-testid="interactive-revenue-chart" className="w-full">
            <Suspense
              fallback={
                <Skeleton
                  className="h-[280px] w-full rounded-md"
                  aria-label="Loading chart"
                />
              }
            >
              <DashboardRevenueChart buckets={chartBuckets} />
            </Suspense>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
