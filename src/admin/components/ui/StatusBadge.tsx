import React from "react";
import { cn } from "@/lib/utils";

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

const STATUS_TONE_MAP: Record<string, StatusTone> = {
  // Positive / Completed / Healthy
  PAID: "success",
  DELIVERED: "success",
  COMPLETED: "success",
  ACTIVE: "success",
  APPROVED: "success",
  ACCEPTED: "success",
  VERIFIED: "success",
  IN_STOCK: "success",
  PUBLISHED: "success",
  RESOLVED: "success",
  UP: "success",

  // In-progress / Dispatched
  SHIPPED: "info",
  IN_TRANSIT: "info",
  DISPATCHED: "info",
  PROCESSING: "info",
  PACKED: "info",
  QUOTED: "info",
  NEW: "info",
  OPEN: "info",

  // Warning / Attention needed
  PENDING: "warning",
  PENDING_PAYMENT: "warning",
  PARTIALLY_PAID: "warning",
  REVIEW_REQUIRED: "warning",
  AWAITING_PAYMENT: "warning",
  AWAITING_VERIFICATION: "warning",
  UNDER_REVIEW: "warning",
  LOW_STOCK: "warning",
  PARTIAL: "warning",
  HOLD: "warning",
  UNREAD: "warning",

  // Negative / Failed / Cancelled
  FAILED: "danger",
  CANCELLED: "danger",
  CANCELED: "danger",
  REJECTED: "danger",
  DECLINED: "danger",
  AMOUNT_MISMATCH: "danger",
  OUT_OF_STOCK: "danger",
  EXPIRED: "danger",
  REFUNDED: "danger",
  DISCONNECTED: "danger",
  DOWN: "danger",

  // Neutral / Dormant
  INACTIVE: "neutral",
  ARCHIVED: "neutral",
  CLOSED: "neutral",
  DRAFT: "neutral",
  READ: "neutral",
  UNSUBSCRIBED: "neutral",
};

const TONE_CLASSES: Record<StatusTone, string> = {
  success:
    "border-emerald-600/30 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300",
  info:
    "border-sky-600/30 bg-sky-500/10 text-sky-800 dark:border-sky-400/30 dark:bg-sky-500/15 dark:text-sky-300",
  warning:
    "border-amber-600/30 bg-amber-500/10 text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-300",
  danger:
    "border-red-600/30 bg-red-500/10 text-red-800 dark:border-red-400/30 dark:bg-red-500/15 dark:text-red-300",
  neutral:
    "border-border bg-muted text-muted-foreground",
};

export function normalizeStatusKey(status?: string | null): string {
  return String(status || "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
}

export function getStatusBadgeTone(status?: string | null): StatusTone {
  const key = normalizeStatusKey(status);
  return STATUS_TONE_MAP[key] || "neutral";
}

export function formatStatusLabel(status?: string | null): string {
  const raw = String(status || "").trim();
  if (!raw) return "Unknown";
  return raw
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export interface StatusBadgeProps {
  status?: string | null | undefined;
  label?: string | undefined;
  tone?: StatusTone | undefined;
  className?: string | undefined;
  testId?: string | undefined;
}

/**
 * Consistent semantic badge for order, payment, catalog, and operational statuses.
 */
export function StatusBadge({
  status,
  label,
  tone,
  className,
  testId,
}: StatusBadgeProps) {
  const resolvedTone = tone ?? getStatusBadgeTone(status);
  const displayLabel = label ?? formatStatusLabel(status);

  return (
    <span
      data-testid={testId}
      data-status={normalizeStatusKey(status)}
      data-tone={resolvedTone}
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold leading-tight",
        TONE_CLASSES[resolvedTone],
        className,
      )}
    >
      {displayLabel}
    </span>
  );
}
