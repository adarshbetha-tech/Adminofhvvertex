import React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface StatCardProps {
  label: string;
  value: React.ReactNode;
  change?: string | undefined;
  changeTone?: "positive" | "negative" | "neutral" | undefined;
  hint?: string | undefined;
  icon?: React.ComponentType<{ className?: string }> | undefined;
  sparkline?: number[] | undefined;
  loading?: boolean | undefined;
  onClick?: (() => void) | undefined;
  testId?: string | undefined;
  className?: string | undefined;
}

function buildSparklinePoints(values: number[]): string {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const width = 64;
  const height = 24;
  return values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * width;
      const y = height - ((v - min) / range) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

/**
 * Flat single-level KPI card displaying metric value, optional delta, and mini sparkline.
 */
export function StatCard({
  label,
  value,
  change,
  changeTone = "neutral",
  hint,
  icon: Icon,
  sparkline,
  loading = false,
  onClick,
  testId,
  className,
}: StatCardProps) {
  const toneClass =
    changeTone === "positive"
      ? "text-emerald-700 dark:text-emerald-400"
      : changeTone === "negative"
        ? "text-destructive"
        : "text-muted-foreground";

  const sparklinePoints = sparkline && sparkline.length >= 2 ? buildSparklinePoints(sparkline) : null;

  const content = (
    <CardContent className="p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        {Icon && (
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-foreground"
            aria-hidden="true"
          >
            <Icon className="h-4 w-4" />
          </span>
        )}
      </div>

      {loading ? (
        <div className="mt-3 space-y-2" aria-busy="true">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-3.5 w-32" />
        </div>
      ) : (
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="font-display text-2xl font-bold tracking-tight text-foreground tabular-nums">
              {value}
            </div>
            {(change || hint) && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                {change && <span className={cn("font-semibold", toneClass)}>{change}</span>}
                {hint && <span className="text-muted-foreground">{hint}</span>}
              </div>
            )}
          </div>

          {sparklinePoints && (
            <svg
              width="64"
              height="24"
              viewBox="0 0 64 24"
              className="shrink-0 text-primary"
              aria-hidden="true"
            >
              <polyline
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={sparklinePoints}
              />
            </svg>
          )}
        </div>
      )}
    </CardContent>
  );

  if (onClick) {
    return (
      <Card
        data-testid={testId}
        className={cn(
          "border-border bg-card shadow-none transition-colors duration-150 hover:border-primary/60",
          className,
        )}
      >
        <button
          type="button"
          onClick={onClick}
          className="block w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {content}
        </button>
      </Card>
    );
  }

  return (
    <Card
      data-testid={testId}
      className={cn("border-border bg-card shadow-none", className)}
    >
      {content}
    </Card>
  );
}
