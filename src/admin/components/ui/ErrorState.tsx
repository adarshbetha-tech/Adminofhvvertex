import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ErrorStateProps {
  title?: string | undefined;
  message?: string | undefined;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  testId?: string | undefined;
  retryTestId?: string | undefined;
  compact?: boolean | undefined;
  className?: string | undefined;
}

/**
 * Accessible inline error banner/panel with optional Retry trigger.
 */
export function ErrorState({
  title = "Could not load this section.",
  message = "Please try again.",
  onRetry,
  retryLabel = "Retry",
  testId = "admin-error-state",
  retryTestId = "admin-error-retry",
  compact = false,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/10 text-foreground sm:flex-row sm:items-center sm:justify-between",
        compact ? "px-3.5 py-2.5" : "p-4",
        className,
      )}
    >
      <div className="flex items-start gap-2.5 sm:items-center">
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0 text-destructive sm:mt-0"
          aria-hidden="true"
        />
        <div className="min-w-0 text-sm">
          <strong className="font-semibold text-foreground">{title}</strong>{" "}
          <span className="text-muted-foreground">{message}</span>
        </div>
      </div>

      {onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          data-testid={retryTestId}
          className="shrink-0 gap-1.5 border-border bg-card text-foreground hover:bg-accent"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{retryLabel}</span>
        </Button>
      )}
    </div>
  );
}
