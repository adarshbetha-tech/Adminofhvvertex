import React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatDate } from "../../utils/formatters";
import { DataTable, StatusBadge, type AdminColumnDef } from "../ui";
import { SectionStatusBanner } from "./SectionStatusBanner";
import type { RecentCustomerRow, RecentTransactionRow, WidgetState } from "./dashboardTypes";

export interface DashboardActivitySectionProps {
  statsFeed: WidgetState<any>;
  healthFeed: WidgetState<any>;
  dashboardStats: any;
  health: any;
  requestTimeoutMs: number;
  elapsedSeconds: number;
  onRetryStats: () => void;
  onRetryHealth: () => void;
  onNavigateSection: (section: string, state?: any) => void;
  recentTransactionColumns: AdminColumnDef<RecentTransactionRow>[];
  recentTransactionsSlice: RecentTransactionRow[];
  recentCustomerColumns: AdminColumnDef<RecentCustomerRow>[];
  recentCustomersSlice: RecentCustomerRow[];
}

export function DashboardActivitySection({
  statsFeed,
  healthFeed,
  dashboardStats,
  health,
  requestTimeoutMs,
  elapsedSeconds,
  onRetryStats,
  onRetryHealth,
  onNavigateSection,
  recentTransactionColumns,
  recentTransactionsSlice,
  recentCustomerColumns,
  recentCustomersSlice,
}: DashboardActivitySectionProps) {
  return (
    <>
      {/* Section 7: Recent Payments */}
      <Card data-testid="live-payments-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base font-semibold">Recent Payments</CardTitle>
            <CardDescription>
              Payment gateway records and settlement status
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onNavigateSection("payments")}
          >
            All Payment Records
          </Button>
        </CardHeader>

        <CardContent className="space-y-4 p-4 sm:p-5">
          <SectionStatusBanner
            state={statsFeed}
            label="recent payments"
            timeoutMs={requestTimeoutMs}
            elapsedSeconds={elapsedSeconds}
            onRetry={onRetryStats}
            testId="live-payments-widget"
          />

          <div className="grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-muted/30 sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
            <div className="p-3.5">
              <div className="text-xs font-medium text-muted-foreground">
                Successful Payments
              </div>
              <div className="mt-1 font-display text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {dashboardStats?.payments?.successful ?? 0}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Captured transactions
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs font-medium text-muted-foreground">
                Pending Payments
              </div>
              <div className="mt-1 font-display text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {dashboardStats?.payments?.pending ?? 0}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Awaiting confirmation
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs font-medium text-muted-foreground">
                Failed / Dropped
              </div>
              <div className="mt-1 font-display text-xl font-bold tabular-nums text-destructive">
                {dashboardStats?.payments?.failed ?? 0}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Declined or cancelled
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs font-medium text-muted-foreground">Refunded</div>
              <div className="mt-1 font-display text-xl font-bold tabular-nums text-foreground">
                {dashboardStats?.payments?.refunded ?? 0}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Returned to customer
              </div>
            </div>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-semibold text-foreground">
              Recent Payment Gateway Records
            </h3>
            <DataTable
              columns={recentTransactionColumns}
              data={recentTransactionsSlice}
              loading={statsFeed.status === "loading" && !dashboardStats}
              emptyTitle="No payment attempts logged yet"
              emptyDescription="Customer checkout payments will appear here."
              ariaLabel="Recent Transactions Table"
              enableColumnVisibility={false}
              enableDensityToggle={false}
              getRowId={(row) => row.id}
            />
          </div>
        </CardContent>
      </Card>

      {/* Section 8: Recent Customer Registrations */}
      <Card data-testid="live-customers-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Recent Customer Registrations
            </CardTitle>
            <CardDescription>
              Latest accounts registered across the storefront
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onNavigateSection("customers")}
          >
            Customer Directory
          </Button>
        </CardHeader>

        <CardContent className="p-4 sm:p-5">
          <SectionStatusBanner
            state={statsFeed}
            label="recent customer registrations"
            timeoutMs={requestTimeoutMs}
            elapsedSeconds={elapsedSeconds}
            onRetry={onRetryStats}
            testId="live-customers-widget"
          />

          <DataTable
            columns={recentCustomerColumns}
            data={recentCustomersSlice}
            loading={statsFeed.status === "loading" && !dashboardStats}
            emptyTitle="No recent customer registrations"
            emptyDescription="New customer signups will appear here."
            ariaLabel="Recent Customers Table"
            enableColumnVisibility={false}
            enableDensityToggle={false}
            getRowId={(row) => row.id}
          />
        </CardContent>
      </Card>

      {/* Section 9: System Status */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border pb-4">
          <CardTitle className="text-base font-semibold">System Status</CardTitle>
          <StatusBadge
            tone={health?.status === "UP" ? "success" : "warning"}
            label={health?.status === "UP" ? "OPERATIONAL" : "DEGRADED"}
          />
        </CardHeader>

        <CardContent className="p-4 sm:p-5">
          <SectionStatusBanner
            state={healthFeed}
            label="system status"
            timeoutMs={requestTimeoutMs}
            elapsedSeconds={elapsedSeconds}
            onRetry={onRetryHealth}
            testId="system-health-widget"
          />

          <div className="grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-muted/30 sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
            <div className="p-3.5">
              <div className="text-xs font-medium text-muted-foreground">Database</div>
              <div className="mt-1 text-sm font-semibold text-foreground">
                {health?.mode === "LIVE_POSTGRESQL" ||
                health?.database?.type === "PostgreSQL"
                  ? "Live Database Pool"
                  : "Database (With Cache)"}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {health?.mode === "LIVE_POSTGRESQL"
                  ? `Database: ${health?.database?.name || "hv_vertex_ecommerce"}`
                  : "Connected via backend APIs"}
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs font-medium text-muted-foreground">
                API Server
              </div>
              <div
                className={cn(
                  "mt-1 text-sm font-semibold",
                  health?.status === "UP"
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-destructive",
                )}
              >
                {health?.status === "UP" ? "Online" : "Degraded"}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Node.js REST service
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs font-medium text-muted-foreground">
                Access Control
              </div>
              <div className="mt-1 text-sm font-semibold text-primary">
                RBAC Active
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Admin session authorization enforced
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-xs font-medium text-muted-foreground">
                Last Updated
              </div>
              <div className="mt-1 text-sm font-semibold text-foreground tabular-nums">
                {health?.timestamp
                  ? formatDate(health.timestamp)
                  : formatDate(new Date().toISOString())}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Server health check timestamp
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
