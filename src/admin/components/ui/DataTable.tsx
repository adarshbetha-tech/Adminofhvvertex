import React, { useState } from "react";
import {
  type ColumnDef,
  type ColumnVisibilityState,
  type OnChangeFn,
  type RowData,
  type SortingState,
  columnVisibilityFeature,
  createSortedRowModel,
  flexRender,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Columns3,
  Rows3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { EmptyState } from "./EmptyState";
import { ErrorState } from "./ErrorState";

export const adminTableFeatures = tableFeatures({
  rowSortingFeature,
  columnVisibilityFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    text: sortFn_text,
    basic: sortFn_basic,
    datetime: sortFn_datetime,
  },
});

export type AdminColumnDef<TData extends RowData, TValue = unknown> = ColumnDef<
  typeof adminTableFeatures,
  TData,
  TValue
>;

export type TableDensity = "comfortable" | "compact";

export interface ServerPaginationInfo {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export interface DataTableProps<TData extends RowData> {
  columns: AdminColumnDef<TData, any>[];
  data: TData[];
  loading?: boolean | undefined;
  skeletonRows?: number | undefined;
  error?: string | null | undefined;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  emptyTitle?: string | undefined;
  emptyDescription?: string | undefined;
  emptyState?: React.ReactNode | undefined;
  emptyAction?: React.ReactNode | undefined;
  onClearFilters?: (() => void) | undefined;
  sorting?: SortingState | undefined;
  onSortingChange?: OnChangeFn<SortingState> | undefined;
  manualSorting?: boolean | undefined;
  columnVisibility?: ColumnVisibilityState | undefined;
  onColumnVisibilityChange?: OnChangeFn<ColumnVisibilityState> | undefined;
  enableColumnVisibility?: boolean | undefined;
  density?: TableDensity | undefined;
  onDensityChange?: ((density: TableDensity) => void) | undefined;
  enableDensityToggle?: boolean | undefined;
  stickyHeader?: boolean | undefined;
  maxHeightClassName?: string | undefined;
  onRowClick?: ((row: TData) => void) | undefined;
  getRowId?: ((originalRow: TData, index: number) => string) | undefined;
  pagination?: ServerPaginationInfo | undefined;
  onPageChange?: ((page: number) => void) | undefined;
  onPageSizeChange?: ((limit: number) => void) | undefined;
  pageSizeOptions?: number[] | undefined;
  toolbarLeft?: React.ReactNode | undefined;
  toolbarRight?: React.ReactNode | undefined;
  ariaLabel?: string | undefined;
  testId?: string | undefined;
  className?: string | undefined;
}

/**
 * Shared TanStack Table v9 DataTable for Admin Portal.
 * Supports sorting, column visibility, density toggle, sticky header,
 * skeleton loading, inline error+Retry, empty state, and server pagination.
 */
export function DataTable<TData extends RowData>({
  columns,
  data,
  loading = false,
  skeletonRows = 5,
  error = null,
  onRetry,
  retryLabel = "Retry",
  emptyTitle,
  emptyDescription,
  emptyState,
  emptyAction,
  onClearFilters,
  sorting: controlledSorting,
  onSortingChange,
  manualSorting = false,
  columnVisibility: controlledVisibility,
  onColumnVisibilityChange,
  enableColumnVisibility = true,
  density: controlledDensity,
  onDensityChange,
  enableDensityToggle = true,
  stickyHeader = true,
  maxHeightClassName,
  onRowClick,
  getRowId,
  pagination,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  toolbarLeft,
  toolbarRight,
  ariaLabel = "Admin data table",
  testId = "admin-data-table",
  className,
}: DataTableProps<TData>) {
  const [internalSorting, setInternalSorting] = useState<SortingState>([]);
  const [internalVisibility, setInternalVisibility] = useState<ColumnVisibilityState>({});
  const [internalDensity, setInternalDensity] = useState<TableDensity>("comfortable");

  const activeSorting = controlledSorting ?? internalSorting;
  const handleSortingChange: OnChangeFn<SortingState> = onSortingChange ?? setInternalSorting;

  const activeVisibility = controlledVisibility ?? internalVisibility;
  const handleVisibilityChange: OnChangeFn<ColumnVisibilityState> =
    onColumnVisibilityChange ?? setInternalVisibility;

  const activeDensity = controlledDensity ?? internalDensity;
  const handleDensityToggle = () => {
    const next: TableDensity = activeDensity === "comfortable" ? "compact" : "comfortable";
    if (onDensityChange) onDensityChange(next);
    else setInternalDensity(next);
  };

  const table = useTable(
    {
      features: adminTableFeatures,
      data,
      columns,
      state: {
        sorting: activeSorting,
        columnVisibility: activeVisibility,
      },
      onSortingChange: handleSortingChange,
      onColumnVisibilityChange: handleVisibilityChange,
      manualSorting,
      ...(getRowId ? { getRowId } : {}),
    },
    (state) => ({
      sorting: state.sorting,
      columnVisibility: state.columnVisibility,
    }),
  );

  const visibleColumns = table.getVisibleLeafColumns();
  const hideableColumns = table
    .getAllLeafColumns()
    .filter((col) => col.getCanHide());
  const rows = table.getRowModel().rows;

  const cellPadding = activeDensity === "compact" ? "px-3 py-2" : "px-4 py-3";
  const headPadding = activeDensity === "compact" ? "px-3 py-2" : "px-4 py-2.5";

  const showToolbar =
    Boolean(toolbarLeft) ||
    Boolean(toolbarRight) ||
    (enableColumnVisibility && hideableColumns.length > 0) ||
    enableDensityToggle;

  if (error) {
    return (
      <div className={cn("space-y-3", className)} data-testid={testId}>
        <ErrorState
          message={error}
          onRetry={onRetry}
          retryLabel={retryLabel}
          testId={`${testId}-error`}
          retryTestId={`${testId}-retry`}
        />
      </div>
    );
  }

  return (
    <div
      data-testid={testId}
      data-density={activeDensity}
      className={cn(
        "overflow-hidden rounded-lg border border-border bg-card text-card-foreground",
        className,
      )}
    >
      {showToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {toolbarLeft}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {toolbarRight}
            {enableDensityToggle && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDensityToggle}
                aria-label={`Toggle row density (current: ${activeDensity})`}
                data-testid={`${testId}-density-toggle`}
                className="h-8 gap-1.5 text-xs"
              >
                <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{activeDensity === "compact" ? "Compact" : "Comfortable"}</span>
              </Button>
            )}
            {enableColumnVisibility && hideableColumns.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid={`${testId}-columns-toggle`}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Columns</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuLabel className="text-xs">Toggle columns</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {hideableColumns.map((column) => {
                    const headerText =
                      typeof column.columnDef.header === "string"
                        ? column.columnDef.header
                        : column.id;
                    return (
                      <DropdownMenuCheckboxItem
                        key={column.id}
                        checked={column.getIsVisible()}
                        onCheckedChange={(checked) => column.toggleVisibility(Boolean(checked))}
                        className="text-xs"
                      >
                        {headerText}
                      </DropdownMenuCheckboxItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      )}

      {!loading && rows.length === 0 ? (
        <div className="p-4">
          {emptyState ?? (
            <EmptyState
              title={emptyTitle}
              description={emptyDescription}
              onClearFilters={onClearFilters}
              action={emptyAction}
              testId={`${testId}-empty`}
            />
          )}
        </div>
      ) : (
        <div
          className={cn(
            "relative w-full overflow-x-auto",
            maxHeightClassName && cn("overflow-y-auto", maxHeightClassName),
          )}
        >
          <table
            className="w-full border-collapse text-left text-sm"
            aria-label={ariaLabel}
          >
            <thead
              className={cn(
                "border-b border-border bg-muted/90 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
                stickyHeader && "sticky top-0 z-10 backdrop-blur-xs",
              )}
            >
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => {
                    const canSort = header.column.getCanSort();
                    const sorted = header.column.getIsSorted();
                    return (
                      <th
                        key={header.id}
                        colSpan={header.colSpan}
                        scope="col"
                        aria-sort={
                          sorted === "asc"
                            ? "ascending"
                            : sorted === "desc"
                              ? "descending"
                              : canSort
                                ? "none"
                                : undefined
                        }
                        className={cn("whitespace-nowrap align-middle", headPadding)}
                      >
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="inline-flex items-center gap-1 rounded text-left font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span>
                              {flexRender(
                                header.column.columnDef.header,
                                header.getContext(),
                              )}
                            </span>
                            {sorted === "asc" ? (
                              <ArrowUp className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                            ) : sorted === "desc" ? (
                              <ArrowDown className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                            ) : (
                              <ArrowUpDown className="h-3.5 w-3.5 opacity-50" aria-hidden="true" />
                            )}
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>

            {loading ? (
              <tbody
                role="status"
                aria-busy="true"
                aria-label="Loading table records"
                data-testid={`${testId}-loading`}
              >
                {Array.from({ length: skeletonRows }).map((_, rIdx) => (
                  <tr key={`skel-row-${rIdx}`} className="border-b border-border last:border-b-0">
                    {Array.from({ length: Math.max(1, visibleColumns.length) }).map((__, cIdx) => (
                      <td key={`skel-cell-${rIdx}-${cIdx}`} className={cellPadding}>
                        <Skeleton
                          className={cn(
                            "h-4",
                            cIdx === 0 ? "w-3/4" : cIdx === visibleColumns.length - 1 ? "w-1/2" : "w-5/6",
                          )}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ) : (
              <tbody className="divide-y divide-border bg-card">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onRowClick(row.original);
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      "transition-colors duration-150 hover:bg-muted/50",
                      onRowClick && "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className={cn("align-middle text-sm text-foreground", cellPadding)}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>
      )}

      {pagination && pagination.totalItems > 0 && (
        <div
          data-testid={`${testId}-pagination`}
          className="flex flex-col gap-3 border-t border-border bg-card px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Showing{" "}
              <strong className="font-semibold text-foreground">
                {(pagination.page - 1) * pagination.limit + 1}
              </strong>
              –
              <strong className="font-semibold text-foreground">
                {Math.min(pagination.page * pagination.limit, pagination.totalItems)}
              </strong>{" "}
              of{" "}
              <strong className="font-semibold text-foreground">
                {pagination.totalItems}
              </strong>
            </span>

            {onPageSizeChange && (
              <label className="inline-flex items-center gap-1.5">
                <span>Rows:</span>
                <select
                  aria-label="Rows per page"
                  value={pagination.limit}
                  onChange={(e) => onPageSizeChange(Number(e.target.value))}
                  disabled={loading}
                  className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {pageSizeOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={loading || pagination.page <= 1}
              onClick={() => onPageChange?.(1)}
              aria-label="First page"
              className="h-7 w-7"
            >
              <ChevronsLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={loading || pagination.page <= 1}
              onClick={() => onPageChange?.(pagination.page - 1)}
              aria-label="Previous page"
              className="h-7 w-7"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <span className="px-2 text-xs font-medium text-foreground">
              Page {pagination.page} of {Math.max(1, pagination.totalPages)}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={loading || pagination.page >= pagination.totalPages}
              onClick={() => onPageChange?.(pagination.page + 1)}
              aria-label="Next page"
              className="h-7 w-7"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={loading || pagination.page >= pagination.totalPages}
              onClick={() => onPageChange?.(pagination.totalPages)}
              aria-label="Last page"
              className="h-7 w-7"
            >
              <ChevronsRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
