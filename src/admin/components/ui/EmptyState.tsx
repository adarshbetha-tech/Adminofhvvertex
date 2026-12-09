import React from "react";
import { Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  title?: string | undefined;
  description?: string | undefined;
  icon?: React.ReactNode | undefined;
  onClearFilters?: (() => void) | undefined;
  clearLabel?: string | undefined;
  action?: React.ReactNode | undefined;
  className?: string | undefined;
  testId?: string | undefined;
}

/**
 * Consistent empty state block for filtered or zero-record admin views.
 */
export function EmptyState({
  title = "No records found",
  description = "Try adjusting your search query or filters to see results.",
  icon,
  onClearFilters,
  clearLabel = "Clear Filters",
  action,
  className,
  testId = "admin-empty-state",
}: EmptyStateProps) {
  return (
    <div
      data-testid={testId}
      role="status"
      className={cn(
        "flex flex-col items-center justify-center rounded-lg border border-border bg-card px-6 py-12 text-center",
        className,
      )}
    >
      <div
        className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground"
        aria-hidden="true"
      >
        {icon || <Package className="h-5 w-5" />}
      </div>
      <h3 className="font-display text-base font-semibold text-foreground">
        {title}
      </h3>
      {description && (
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          {description}
        </p>
      )}
      {(onClearFilters || action) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {onClearFilters && (
            <Button type="button" variant="outline" size="sm" onClick={onClearFilters}>
              {clearLabel}
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
