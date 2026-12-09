import React from "react";
import { CheckCircle2, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatINR } from "../../utils/formatters";
import { DataTable, EmptyState, type AdminColumnDef } from "../ui";
import { SectionStatusBanner } from "./SectionStatusBanner";
import type { RestockingVariantRow, WidgetState } from "./dashboardTypes";

export interface DashboardInventorySectionProps {
  catalogFeed: WidgetState<any>;
  requestTimeoutMs: number;
  elapsedSeconds: number;
  onRetryCatalog: () => void;
  lowStockThreshold: number;
  inventoryValuation: number;
  totalInventoryUnits: number;
  allVariantsCount: number;
  restockingItems: RestockingVariantRow[];
  restockingColumns: AdminColumnDef<RestockingVariantRow>[];
  onNavigateSection: (section: string, state?: any) => void;
}

export function DashboardInventorySection({
  catalogFeed,
  requestTimeoutMs,
  elapsedSeconds,
  onRetryCatalog,
  lowStockThreshold,
  inventoryValuation,
  totalInventoryUnits,
  allVariantsCount,
  restockingItems,
  restockingColumns,
  onNavigateSection,
}: DashboardInventorySectionProps) {
  return (
    <Card data-testid="inventory-overview-card">
      <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base font-semibold">
            Inventory &amp; Low-Stock Overview
          </CardTitle>
          <CardDescription>
            Stock status across variants (low stock threshold ≤ {lowStockThreshold} units)
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="font-normal">
            Est. Retail Value:{" "}
            <strong className="ml-1 text-foreground">
              {formatINR(inventoryValuation)}
            </strong>
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onNavigateSection("inventory")}
          >
            Inventory Manager
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 p-4 sm:p-5">
        <SectionStatusBanner
          state={catalogFeed}
          label="warehouse inventory"
          timeoutMs={requestTimeoutMs}
          elapsedSeconds={elapsedSeconds}
          onRetry={onRetryCatalog}
          testId="inventory-health-widget"
        />

        <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            <strong>Valuation Note:</strong> Estimated retail inventory value is calculated at active variant selling prices.
          </span>
        </div>

        <div className="grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-muted/30 sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
          <div className="p-3.5">
            <div className="text-xs font-medium text-muted-foreground">
              Total Units in Stock
            </div>
            <div className="mt-1 font-display text-xl font-bold tabular-nums text-foreground">
              {totalInventoryUnits.toLocaleString()} units
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Across {allVariantsCount} variants
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-xs font-medium text-muted-foreground">
              Est. Retail Value
            </div>
            <div className="mt-1 font-display text-xl font-bold tabular-nums text-primary">
              {formatINR(inventoryValuation)}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              At active selling prices
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-xs font-medium text-muted-foreground">
              Low-Stock Threshold
            </div>
            <div className="mt-1 font-display text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
              ≤ {lowStockThreshold} units
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Store inventory setting
            </div>
          </div>

          <div className="p-3.5">
            <div className="text-xs font-medium text-muted-foreground">
              Needs Restocking
            </div>
            <div
              className={cn(
                "mt-1 font-display text-xl font-bold tabular-nums",
                restockingItems.length > 0
                  ? "text-destructive"
                  : "text-emerald-700 dark:text-emerald-400",
              )}
            >
              {restockingItems.length} variants
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              At or below threshold
            </div>
          </div>
        </div>

        <div>
          <h3 className="mb-3 text-sm font-semibold text-foreground">
            Variants Requiring Restock
          </h3>
          {restockingItems.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="h-5 w-5" />}
              title="All stocked variants are healthy"
              description={`No catalog variants are currently at or below the ${lowStockThreshold}-unit threshold.`}
              className="py-8"
            />
          ) : (
            <DataTable
              columns={restockingColumns}
              data={restockingItems.slice(0, 6)}
              ariaLabel="Restocking Urgency Table"
              enableColumnVisibility={false}
              enableDensityToggle={false}
              getRowId={(row) => row.id}
            />
          )}
        </div>
      </CardContent>
    </Card>
  );
}
