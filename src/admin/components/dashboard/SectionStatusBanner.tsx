import React from "react";
import { Loader2 } from "lucide-react";
import { ErrorState } from "../ui";
import type { WidgetState } from "./dashboardTypes";

export interface SectionStatusBannerProps {
  state: WidgetState<any>;
  label: string;
  timeoutMs: number;
  elapsedSeconds: number;
  onRetry: () => void;
  testId: string;
}

export function SectionStatusBanner({
  state,
  label,
  timeoutMs,
  elapsedSeconds,
  onRetry,
  testId,
}: SectionStatusBannerProps) {
  const timeoutSeconds = Math.max(1, Math.round(timeoutMs / 1000));
  if (state.status === "loading") {
    return (
      <div
        role="status"
        data-testid={`${testId}-loading`}
        className="mb-3 flex items-center gap-2.5 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-sm text-foreground"
      >
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
        <span>
          Loading {label}... (timeout: {Math.min(elapsedSeconds, timeoutSeconds)}s /{" "}
          {timeoutSeconds}s)
        </span>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <ErrorState
        compact
        testId={`${testId}-error`}
        retryTestId={`${testId}-retry`}
        title="Could not load this section."
        message={
          state.timedOut
            ? `Timed out after ${timeoutSeconds}s.`
            : state.error || "Please try again."
        }
        onRetry={onRetry}
        className="mb-3"
      />
    );
  }

  return null;
}
