import React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, type AdminColumnDef } from "../ui";
import { SectionStatusBanner } from "./SectionStatusBanner";
import type { WidgetState } from "./dashboardTypes";

export interface DashboardOrdersSectionProps {
  ordersFeed: WidgetState<any>;
  requestTimeoutMs: number;
  elapsedSeconds: number;
  onRetryOrders: () => void;
  onNavigateSection: (section: string, state?: any) => void;
  currentOrdersCount: number;
  completedOrders: number;
  shippedOrders: number;
  processingOrders: number;
  pendingOrders: number;
  cancelledOrders: number;
  recentOrderColumns: AdminColumnDef<any>[];
  recentOrdersSlice: any[];
  rawOrdersCount: number;
}

export function DashboardOrdersSection({
  ordersFeed,
  requestTimeoutMs,
  elapsedSeconds,
  onRetryOrders,
  onNavigateSection,
  currentOrdersCount,
  completedOrders,
  shippedOrders,
  processingOrders,
  pendingOrders,
  cancelledOrders,
  recentOrderColumns,
  recentOrdersSlice,
  rawOrdersCount,
}: DashboardOrdersSectionProps) {
  return (
    <Card data-testid="sales-analytics-card">
      <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base font-semibold">
            Order Pipeline &amp; Recent Orders
          </CardTitle>
          <CardDescription>
            Fulfillment breakdown and latest orders within the selected window
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onNavigateSection("orders")}
        >
          View All Orders
        </Button>
      </CardHeader>

      <CardContent className="p-4 sm:p-5">
        <SectionStatusBanner
          state={ordersFeed}
          label="sales analytics and recent orders"
          timeoutMs={requestTimeoutMs}
          elapsedSeconds={elapsedSeconds}
          onRetry={onRetryOrders}
          testId="sales-analytics-widget"
        />

        {/* Status Breakdown Bar */}
        <div
          className="mb-4 flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Order status breakdown"
        >
          {currentOrdersCount > 0 ? (
            <>
              <div
                className="h-full bg-primary"
                style={{ width: `${(completedOrders / currentOrdersCount) * 100}%` }}
                title={`Delivered: ${completedOrders}`}
              />
              <div
                className="h-full bg-sky-600 dark:bg-sky-500"
                style={{ width: `${(shippedOrders / currentOrdersCount) * 100}%` }}
                title={`Shipped: ${shippedOrders}`}
              />
              <div
                className="h-full bg-amber-500"
                style={{ width: `${(processingOrders / currentOrdersCount) * 100}%` }}
                title={`Processing: ${processingOrders}`}
              />
              <div
                className="h-full bg-muted-foreground/60"
                style={{ width: `${(pendingOrders / currentOrdersCount) * 100}%` }}
                title={`Pending: ${pendingOrders}`}
              />
              <div
                className="h-full bg-destructive"
                style={{ width: `${(cancelledOrders / currentOrdersCount) * 100}%` }}
                title={`Cancelled: ${cancelledOrders}`}
              />
            </>
          ) : null}
        </div>

        {/* 5 Interactive Pipeline Status Tiles */}
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <button
            type="button"
            onClick={() => onNavigateSection("orders", { filter: "DELIVERED" })}
            data-testid="status-completed-orders"
            className="flex flex-col items-start rounded-lg border border-border bg-muted/30 p-3 text-left transition-colors hover:bg-muted/60"
          >
            <span className="font-display text-2xl font-bold tabular-nums text-primary">
              {completedOrders}
            </span>
            <span className="text-xs font-semibold text-foreground">
              Completed Orders
            </span>
            <span className="text-xs text-muted-foreground">Delivered to customer</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection("orders", { filter: "SHIPPED" })}
            data-testid="status-shipped-orders"
            className="flex flex-col items-start rounded-lg border border-border bg-muted/30 p-3 text-left transition-colors hover:bg-muted/60"
          >
            <span className="font-display text-2xl font-bold tabular-nums text-sky-700 dark:text-sky-400">
              {shippedOrders}
            </span>
            <span className="text-xs font-semibold text-foreground">
              Shipped Orders
            </span>
            <span className="text-xs text-muted-foreground">In transit</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection("orders", { filter: "PROCESSING" })}
            data-testid="status-processing-orders"
            className="flex flex-col items-start rounded-lg border border-border bg-muted/30 p-3 text-left transition-colors hover:bg-muted/60"
          >
            <span className="font-display text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {processingOrders}
            </span>
            <span className="text-xs font-semibold text-foreground">
              Processing Orders
            </span>
            <span className="text-xs text-muted-foreground">Picking and packing</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection("orders", { filter: "PENDING" })}
            data-testid="status-pending-orders"
            className="flex flex-col items-start rounded-lg border border-border bg-muted/30 p-3 text-left transition-colors hover:bg-muted/60"
          >
            <span className="font-display text-2xl font-bold tabular-nums text-foreground">
              {pendingOrders}
            </span>
            <span className="text-xs font-semibold text-foreground">
              Pending Orders
            </span>
            <span className="text-xs text-muted-foreground">Awaiting confirmation</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigateSection("orders", { filter: "CANCELLED" })}
            data-testid="status-cancelled-orders"
            className="col-span-2 flex flex-col items-start rounded-lg border border-border bg-muted/30 p-3 text-left transition-colors hover:bg-muted/60 sm:col-span-1"
          >
            <span className="font-display text-2xl font-bold tabular-nums text-destructive">
              {cancelledOrders}
            </span>
            <span className="text-xs font-semibold text-foreground">
              Cancelled Orders
            </span>
            <span className="text-xs text-muted-foreground">Voided or returned</span>
          </button>
        </div>

        {/* Recent Orders DataTable */}
        <div>
          <h3 className="mb-3 text-sm font-semibold text-foreground">
            Recent Orders in Window
          </h3>
          <DataTable
            columns={recentOrderColumns}
            data={recentOrdersSlice}
            loading={ordersFeed.status === "loading" && rawOrdersCount === 0}
            emptyTitle="No orders in selected window"
            emptyDescription="No customer orders were placed within this date range."
            ariaLabel="Recent Orders Table"
            enableColumnVisibility={false}
            enableDensityToggle={false}
            getRowId={(row) => row.id}
          />
        </div>
      </CardContent>
    </Card>
  );
}
