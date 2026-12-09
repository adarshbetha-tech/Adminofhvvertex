import React from "react";
import { FolderKanban, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatINR } from "../../utils/formatters";
import { DataTable, EmptyState, type AdminColumnDef } from "../ui";
import { SectionStatusBanner } from "./SectionStatusBanner";
import type { CategoryStatRow, ProductSalesRow, WidgetState } from "./dashboardTypes";

export interface DashboardCatalogSectionProps {
  productTab: "best" | "least";
  onChangeProductTab: (tab: "best" | "least") => void;
  catalogFeed: WidgetState<any>;
  requestTimeoutMs: number;
  elapsedSeconds: number;
  onRetryCatalog: () => void;
  productPerformanceColumns: AdminColumnDef<ProductSalesRow>[];
  bestSellingProducts: ProductSalesRow[];
  leastSellingProducts: ProductSalesRow[];
  rawProductsCount: number;
  categoryStats: CategoryStatRow[];
  currentRevenue: number;
  onNavigateSection: (section: string, state?: any) => void;
}

export function DashboardCatalogSection({
  productTab,
  onChangeProductTab,
  catalogFeed,
  requestTimeoutMs,
  elapsedSeconds,
  onRetryCatalog,
  productPerformanceColumns,
  bestSellingProducts,
  leastSellingProducts,
  rawProductsCount,
  categoryStats,
  currentRevenue,
  onNavigateSection,
}: DashboardCatalogSectionProps) {
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      {/* Product Performance Leaderboard */}
      <Card data-testid="product-performance-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Product Performance
            </CardTitle>
            <CardDescription>
              Units sold and gross revenue from recorded order items
            </CardDescription>
          </div>
          <div className="inline-flex rounded-md border border-border bg-muted p-0.5">
            <button
              type="button"
              onClick={() => onChangeProductTab("best")}
              data-testid="tab-best-selling"
              className={cn(
                "rounded px-3 py-1 text-xs font-medium transition-colors",
                productTab === "best"
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Best Selling
            </button>
            <button
              type="button"
              onClick={() => onChangeProductTab("least")}
              data-testid="tab-least-selling"
              className={cn(
                "rounded px-3 py-1 text-xs font-medium transition-colors",
                productTab === "least"
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Least Selling
            </button>
          </div>
        </CardHeader>

        <CardContent className="space-y-3 p-4 sm:p-5">
          <SectionStatusBanner
            state={catalogFeed}
            label="product performance"
            timeoutMs={requestTimeoutMs}
            elapsedSeconds={elapsedSeconds}
            onRetry={onRetryCatalog}
            testId="product-performance-widget"
          />

          <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Rankings reflect gross sales revenue based on recorded order items (acquisition cost is not stored).
            </span>
          </div>

          <DataTable
            columns={productPerformanceColumns}
            data={productTab === "best" ? bestSellingProducts : leastSellingProducts}
            loading={catalogFeed.status === "loading" && rawProductsCount === 0}
            emptyTitle="No catalog products"
            emptyDescription="No products found to rank for this period."
            ariaLabel="Product Performance Table"
            enableColumnVisibility={false}
            enableDensityToggle={false}
            getRowId={(row, idx) => String(row.product.id || row.product.name || idx)}
          />
        </CardContent>
      </Card>

      {/* Category Contribution */}
      <Card data-testid="category-performance-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Category Breakdown
            </CardTitle>
            <CardDescription>
              Revenue share and unit volume across catalog categories
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onNavigateSection("categories")}
          >
            Categories
          </Button>
        </CardHeader>

        <CardContent className="p-4 sm:p-5">
          <SectionStatusBanner
            state={catalogFeed}
            label="category breakdown"
            timeoutMs={requestTimeoutMs}
            elapsedSeconds={elapsedSeconds}
            onRetry={onRetryCatalog}
            testId="category-performance-widget"
          />

          {categoryStats.length === 0 ? (
            <EmptyState
              icon={<FolderKanban className="h-5 w-5" />}
              title="No category sales data"
              description="Category contribution appears once catalog items are loaded."
              className="py-10"
            />
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {categoryStats.map((cat) => {
                const revSharePct =
                  currentRevenue > 0
                    ? Math.round((cat.revenue / currentRevenue) * 100)
                    : 0;
                return (
                  <div key={cat.name} className="space-y-2 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <FolderKanban
                          className="h-4 w-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="font-medium text-foreground">{cat.name}</span>
                        <Badge variant="outline" className="font-normal">
                          {cat.count} items
                        </Badge>
                      </div>
                      <div className="text-right tabular-nums">
                        <span className="font-semibold text-primary">
                          {formatINR(cat.revenue)}
                        </span>
                        <span className="ml-1.5 text-xs text-muted-foreground">
                          ({revSharePct}%)
                        </span>
                      </div>
                    </div>

                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${Math.min(100, revSharePct)}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                      <span>
                        Units sold:{" "}
                        <strong className="font-medium text-foreground">
                          {cat.units}
                        </strong>
                      </span>
                      <span>
                        Avg unit value:{" "}
                        <strong className="font-medium text-foreground">
                          {cat.units > 0 ? formatINR(cat.revenue / cat.units) : "₹0"}
                        </strong>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
