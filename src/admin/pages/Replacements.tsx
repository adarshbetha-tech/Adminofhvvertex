import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  ShieldCheck,
  RefreshCw,
  Clock,
  CheckCircle2,
  Info,
  AlertCircle,
  Truck,
  Paperclip,
} from "lucide-react";
import {
  getAdminReplacements,
  reviewAdminReplacement,
  dispatchAdminReplacement,
} from "../services/adminApi";
import { useToast } from "../context/ToastContext";
import {
  PageHeader,
  StatCard,
  FilterBar,
  DataTable,
  StatusBadge,
  ErrorState,
  type AdminColumnDef,
} from "../components/ui";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface AdminReplacementsProps {
  onNavigateOrders?: (filter?: string) => void;
}

function formatFileSize(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 KB";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AdminReplacements({ onNavigateOrders }: AdminReplacementsProps) {
  const toast = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  // Pagination states
  const [replPage, setReplPage] = useState(1);
  const [replPageSize, setReplPageSize] = useState(10);
  const [pagination, setPagination] = useState<{
    totalItems: number;
    totalPages: number;
    limit: number;
  }>({ totalItems: 0, totalPages: 1, limit: 10 });

  // Replacement Requests state
  const [replacements, setReplacements] = useState<any[]>([]);
  const [summaryCounts, setSummaryCounts] = useState<Record<string, number> | null>(null);
  const [replacementsLoading, setReplacementsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedReplacement, setSelectedReplacement] = useState<any>(null);
  const [reviewStatus, setReviewStatus] = useState("APPROVED");
  const [reviewAdminNotes, setReviewAdminNotes] = useState("");
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<{ type: string; message: string } | null>(
    null,
  );

  // Dispatch form state
  const [dispatchCarrier, setDispatchCarrier] = useState("");
  const [dispatchTracking, setDispatchTracking] = useState("");
  const [dispatchNotes, setDispatchNotes] = useState("");
  const [isDispatching, setIsDispatching] = useState(false);

  const fetchReplacements = useCallback(async () => {
    setReplacementsLoading(true);
    setError(null);
    try {
      const res = await getAdminReplacements({
        status: statusFilter !== "all" ? statusFilter : undefined,
        search: searchQuery.trim() || undefined,
        page: replPage,
        limit: replPageSize,
      });
      const list = res && Array.isArray(res.replacements) ? res.replacements : [];
      setReplacements(list);
      setSummaryCounts(res?.counts || null);
      setPagination(
        res?.pagination || {
          totalItems: Number(res?.total ?? list.length),
          totalPages: Math.max(1, Math.ceil(Number(res?.total ?? list.length) / replPageSize)),
          limit: replPageSize,
        },
      );
    } catch (err: any) {
      setReplacements([]);
      setSummaryCounts(null);
      setError(err?.message || "Failed to load replacement claims.");
    } finally {
      setReplacementsLoading(false);
    }
  }, [statusFilter, searchQuery, replPage, replPageSize]);

  useEffect(() => {
    fetchReplacements();
  }, [fetchReplacements]);

  const handleOpenReviewModal = (repl: any) => {
    setSelectedReplacement(repl);
    const current = String(repl.status || "PENDING").toUpperCase();
    setReviewStatus(current === "PENDING" ? "APPROVED" : current);
    setReviewAdminNotes(repl.adminNotes || "");
    setDispatchCarrier(repl.carrier || "");
    setDispatchTracking(repl.trackingNumber || "");
    setDispatchNotes(repl.replacementAdminNotes || "");
    setReviewFeedback(null);
  };

  const handleCloseReviewModal = () => {
    if (isSubmittingReview || isDispatching) return;
    setSelectedReplacement(null);
    setReviewFeedback(null);
  };

  const handleSubmitReview = async (e?: React.FormEvent) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!selectedReplacement || isSubmittingReview || isDispatching) return;

    const trimmedNotes = reviewAdminNotes.trim();
    if (!trimmedNotes || trimmedNotes.length < 2) {
      setReviewFeedback({
        type: "error",
        message: "Please enter at least 2 characters for administrative review notes.",
      });
      return;
    }

    setIsSubmittingReview(true);
    setReviewFeedback(null);

    try {
      const claimId = String(selectedReplacement.claimId || selectedReplacement.id);
      const res = await reviewAdminReplacement(claimId, {
        status: reviewStatus,
        adminNotes: trimmedNotes,
      });

      if (res && res.success) {
        const updatedClaim = res.claim || {};
        const createdReplacement = res.replacement || null;
        setSelectedReplacement((prev: any) =>
          prev
            ? {
                ...prev,
                ...updatedClaim,
                status: updatedClaim.status || reviewStatus,
                adminNotes: updatedClaim.adminNotes ?? trimmedNotes,
                replacementId:
                  updatedClaim.replacementId ||
                  createdReplacement?.id ||
                  prev.replacementId ||
                  null,
                replacementStatus:
                  updatedClaim.replacementStatus ||
                  createdReplacement?.status ||
                  prev.replacementStatus ||
                  null,
              }
            : null,
        );
        const msg =
          res.message ||
          `Claim ${claimId} for Order #${selectedReplacement.orderNumber} updated to ${reviewStatus}.`;
        setReviewFeedback({ type: "success", message: msg });
        toast.success(msg);
        await fetchReplacements();
      } else {
        const errMsg = res?.error || res?.message || "Failed to update replacement status.";
        setReviewFeedback({ type: "error", message: errMsg });
        toast.error(errMsg);
      }
    } catch (err: any) {
      const errMsg = err?.message || "An error occurred while updating replacement status.";
      setReviewFeedback({ type: "error", message: errMsg });
      toast.error(errMsg);
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReplacement?.replacementId || isDispatching || isSubmittingReview) return;

    const carrier = dispatchCarrier.trim();
    const trackingNumber = dispatchTracking.trim();
    if (carrier.length < 2) {
      setReviewFeedback({
        type: "error",
        message: "Please enter a valid courier carrier name (at least 2 characters).",
      });
      return;
    }
    if (trackingNumber.length < 3) {
      setReviewFeedback({
        type: "error",
        message: "Please enter a valid tracking / AWB number (at least 3 characters).",
      });
      return;
    }

    setIsDispatching(true);
    setReviewFeedback(null);

    try {
      const res = await dispatchAdminReplacement(selectedReplacement.replacementId, {
        carrier,
        trackingNumber,
        notes: dispatchNotes.trim(),
      });

      if (res && res.success) {
        const updatedRep = res.replacement || {};
        setSelectedReplacement((prev: any) =>
          prev
            ? {
                ...prev,
                status: "REPLACED",
                replacementStatus: updatedRep.status || "DISPATCHED",
                carrier: updatedRep.carrier || carrier,
                trackingNumber: updatedRep.trackingNumber || trackingNumber,
                dispatchedAt: updatedRep.dispatchedAt || new Date().toISOString(),
              }
            : null,
        );
        const msg =
          res.message || `Replacement dispatched via ${carrier} (AWB: ${trackingNumber}).`;
        setReviewFeedback({ type: "success", message: msg });
        toast.success(msg);
        await fetchReplacements();
      } else {
        const errMsg = res?.error || res?.message || "Failed to dispatch replacement.";
        setReviewFeedback({ type: "error", message: errMsg });
        toast.error(errMsg);
      }
    } catch (err: any) {
      const errMsg = err?.message || "An error occurred while dispatching replacement.";
      setReviewFeedback({ type: "error", message: errMsg });
      toast.error(errMsg);
    } finally {
      setIsDispatching(false);
    }
  };

  const totalClaimsCount = summaryCounts?.["all"] ?? pagination.totalItems ?? replacements.length;
  const pendingCount =
    summaryCounts?.["PENDING"] ??
    replacements.filter((r) => String(r.status || "").toUpperCase() === "PENDING").length;
  const fulfilledCount =
    summaryCounts !== null
      ? Number(summaryCounts["APPROVED"] ?? 0) + Number(summaryCounts["REPLACED"] ?? 0)
      : replacements.filter((r) => {
          const st = String(r.status || "").toUpperCase();
          return st === "APPROVED" || st === "REPLACED";
        }).length;

  const hasActiveFilters = Boolean(searchQuery || statusFilter !== "all");

  const clearAllFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setReplPage(1);
  };

  const columns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "orderNumber",
        header: "Order & Claim",
        cell: ({ row }) => {
          const repl = row.original;
          return (
            <div className="space-y-0.5">
              <button
                type="button"
                className="font-mono text-xs font-semibold text-primary hover:underline"
                onClick={() => onNavigateOrders && onNavigateOrders(repl.orderNumber)}
                title="Navigate to Order Details"
              >
                {repl.orderNumber}
              </button>
              <div className="font-mono text-[11px] text-muted-foreground">{repl.id}</div>
            </div>
          );
        },
      },
      {
        id: "customer",
        header: "Customer",
        cell: ({ row }) => {
          const repl = row.original;
          const customerName =
            repl.customerName ||
            repl.customer?.fullName ||
            repl.customer?.email ||
            repl.customerEmail ||
            "Verified Customer";
          const customerEmail = repl.customerEmail || repl.customer?.email || "";
          const customerPhone = repl.customerPhone || repl.customer?.phone || "";
          const companyName = repl.companyName || repl.customer?.companyName || "";
          return (
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">{customerName}</div>
              {companyName && <div className="text-xs text-muted-foreground">{companyName}</div>}
              {customerEmail && (
                <div className="text-xs text-muted-foreground">{customerEmail}</div>
              )}
              {customerPhone && (
                <div className="text-xs text-muted-foreground">{customerPhone}</div>
              )}
            </div>
          );
        },
      },
      {
        id: "deliveryDate",
        header: "Delivery Date",
        cell: ({ row }) => {
          const repl = row.original;
          return (
            <span className="whitespace-nowrap text-xs text-muted-foreground">
              {repl.deliveryDate
                ? new Date(repl.deliveryDate).toLocaleDateString("en-IN")
                : repl.orderStatus || "Pending Delivery"}
            </span>
          );
        },
      },
      {
        id: "eligibility",
        header: "7-Day Eligibility",
        cell: ({ row }) => {
          const repl = row.original;
          if (!repl.deliveryDate) {
            return <StatusBadge tone="neutral" label="Pre-Delivery" />;
          }
          return repl.isWithinWindow ? (
            <StatusBadge tone="success" label="Within 7 Days" />
          ) : (
            <StatusBadge tone="neutral" label="Window Ended" />
          );
        },
      },
      {
        id: "reason",
        header: "Reason & Items",
        cell: ({ row }) => {
          const repl = row.original;
          const evidenceCount = Array.isArray(repl.evidence) ? repl.evidence.length : 0;
          return (
            <div className="max-w-[260px] space-y-1 text-sm">
              <div className="font-medium text-foreground">{repl.reason || repl.description}</div>
              {repl.productName && (
                <div className="text-xs text-muted-foreground">
                  {repl.productName}
                  {repl.sku ? ` (${repl.sku})` : ""}
                  {repl.quantity ? ` ×${repl.quantity}` : ""}
                </div>
              )}
              {repl.trackingNumber && (
                <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                  {repl.carrier || "Courier"}: {repl.trackingNumber}
                </div>
              )}
              {evidenceCount > 0 && (
                <div className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Paperclip className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {evidenceCount} evidence file{evidenceCount === 1 ? "" : "s"}
                  </span>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <div className="space-y-1">
            <StatusBadge
              status={row.original.status}
              label={String(row.original.status || "").replace(/_/g, " ")}
            />
            {row.original.replacementStatus && (
              <div className="text-[11px] font-medium text-muted-foreground">
                Dispatch: {row.original.replacementStatus}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "requestedAt",
        header: "Submitted At",
        cell: ({ row }) => {
          const repl = row.original;
          return (
            <span className="whitespace-nowrap text-xs text-muted-foreground">
              {repl.requestedAt || repl.createdAt
                ? new Date(repl.requestedAt || repl.createdAt).toLocaleDateString("en-IN")
                : "Recent"}
            </span>
          );
        },
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const repl = row.original;
          return (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenReviewModal(repl)}
                data-testid={`review-replacement-btn-${repl.id}`}
              >
                Review
              </Button>
            </div>
          );
        },
      },
    ],
    [onNavigateOrders],
  );

  const canDispatch = Boolean(
    selectedReplacement &&
    selectedReplacement.replacementId &&
    selectedReplacement.status === "APPROVED" &&
    selectedReplacement.replacementStatus !== "DISPATCHED" &&
    selectedReplacement.replacementStatus !== "DELIVERED" &&
    selectedReplacement.replacementStatus !== "CANCELLED",
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Component Replacements"
        description="Manage 7-day hardware replacement claims, inspect customer damage evidence, and authorize warehouse dispatch."
        actions={
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="font-medium">
              7-Day Window Enforced
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void fetchReplacements()}
              disabled={replacementsLoading}
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${replacementsLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>
        }
      />

      {/* Policy Notice */}
      <div
        role="status"
        className="flex items-start gap-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3.5 text-sm text-foreground"
      >
        <ShieldCheck
          className="mt-0.5 h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400"
          aria-hidden="true"
        />
        <div className="leading-relaxed">
          <strong className="font-semibold">HV VERTEX Replacement-Only Policy:</strong> Customers
          are entitled to component replacements within 7 days of verified delivery. Approved damage
          claims generate a warehouse replacement consignment that is tracked through courier
          dispatch.
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Total Replacement Claims"
          value={totalClaimsCount.toLocaleString("en-IN")}
          hint="Live claims in PostgreSQL"
          icon={RefreshCw}
          loading={replacementsLoading && !replacements.length}
        />
        <StatCard
          label="Pending Review"
          value={pendingCount.toLocaleString("en-IN")}
          hint="Awaiting inspection decision"
          icon={Clock}
          loading={replacementsLoading && !replacements.length}
        />
        <StatCard
          label="Approved & Replaced"
          value={fulfilledCount.toLocaleString("en-IN")}
          hint="Authorized or dispatched consignments"
          icon={CheckCircle2}
          changeTone="positive"
          loading={replacementsLoading && !replacements.length}
        />
      </div>

      {/* Search & Filter Bar */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setReplPage(1);
        }}
        searchPlaceholder="Search by order number (VTX-...), customer, SKU, tracking, or reason..."
        searchLabel="Search replacement records"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={clearAllFilters}
        filters={
          <div className="w-full sm:w-[230px]">
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setReplPage(1);
              }}
              aria-label="Filter replacements by status"
            >
              <option value="all">All Claim Statuses</option>
              <option value="PENDING">Pending Review</option>
              <option value="APPROVED">Approved (Dispatch Pending)</option>
              <option value="REPLACED">Replaced / Dispatched</option>
              <option value="REJECTED">Rejected</option>
              <option value="REFUNDED">Refunded Exception</option>
            </select>
          </div>
        }
      />

      {error && (
        <ErrorState
          title="Could not load replacement requests"
          message={error}
          onRetry={() => void fetchReplacements()}
        />
      )}

      {/* Replacement Requests Table */}
      <DataTable
        columns={columns}
        data={replacements}
        loading={replacementsLoading}
        skeletonRows={4}
        ariaLabel="Replacements table"
        emptyTitle="No Replacement Requests Found"
        emptyDescription={
          hasActiveFilters
            ? "No replacement requests match the current filters."
            : "No customer replacement claims are currently registered in the database."
        }
        onClearFilters={hasActiveFilters ? clearAllFilters : undefined}
        getRowId={(row) => row.id || row.orderNumber}
        pagination={{
          page: replPage,
          limit: replPageSize,
          totalItems: pagination.totalItems,
          totalPages: pagination.totalPages,
        }}
        pageSizeOptions={[10, 25, 50]}
        onPageChange={setReplPage}
        onPageSizeChange={(s) => {
          setReplPageSize(s);
          setReplPage(1);
        }}
      />

      {/* Replacement Review & Dispatch Dialog */}
      <Dialog
        open={Boolean(selectedReplacement)}
        onOpenChange={(open) => !open && handleCloseReviewModal()}
      >
        <DialogContent
          className="max-h-[90vh] max-w-2xl overflow-y-auto"
          aria-labelledby="replacement-modal-title"
          data-testid="admin-replacement-review-modal"
        >
          {selectedReplacement && (
            <>
              <DialogHeader className="border-b border-border pb-4">
                <DialogTitle id="replacement-modal-title">
                  Review Claim {selectedReplacement.id} — Order #{selectedReplacement.orderNumber}
                </DialogTitle>
                <DialogDescription>
                  Inspect customer damage claim details, evidence references, and dispatch
                  replacement consignments.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                {reviewFeedback && (
                  <div
                    role="alert"
                    className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                      reviewFeedback.type === "success"
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-destructive/30 bg-destructive/10 text-destructive"
                    }`}
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{reviewFeedback.message}</span>
                  </div>
                )}

                <div className="grid gap-3 rounded-lg border border-border bg-muted/40 p-4 text-sm sm:grid-cols-2">
                  <div>
                    <span className="text-xs text-muted-foreground">Order Number</span>
                    <div className="font-mono font-semibold text-foreground">
                      {selectedReplacement.orderNumber}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Customer</span>
                    <div className="font-semibold text-foreground">
                      {selectedReplacement.customerName ||
                        selectedReplacement.customer?.fullName ||
                        selectedReplacement.customerEmail ||
                        "Verified Customer"}
                    </div>
                    {(selectedReplacement.customerEmail || selectedReplacement.customer?.email) && (
                      <div className="text-xs text-muted-foreground">
                        {selectedReplacement.customerEmail || selectedReplacement.customer?.email}
                      </div>
                    )}
                    {(selectedReplacement.customerPhone || selectedReplacement.customer?.phone) && (
                      <div className="text-xs text-muted-foreground">
                        {selectedReplacement.customerPhone || selectedReplacement.customer?.phone}
                      </div>
                    )}
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Delivery Date</span>
                    <div className="text-foreground">
                      {selectedReplacement.deliveryDate
                        ? new Date(selectedReplacement.deliveryDate).toLocaleDateString("en-IN", {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                          })
                        : selectedReplacement.orderStatus || "Pending Delivery"}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">7-Day Window Status</span>
                    <div className="pt-0.5">
                      {!selectedReplacement.deliveryDate ? (
                        <StatusBadge tone="neutral" label="Not Yet Delivered" />
                      ) : selectedReplacement.isWithinWindow ? (
                        <StatusBadge tone="success" label="Within 7-Day Window" />
                      ) : (
                        <StatusBadge tone="danger" label="Expired (Post 7 Days)" />
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Customer Reason / Damage Description
                  </span>
                  <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground">
                    {selectedReplacement.description || selectedReplacement.reason}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Claimed Product &amp; Quantity
                  </span>
                  <p className="text-sm text-foreground">
                    <strong>{selectedReplacement.productName || "Ordered Component"}</strong>
                    {selectedReplacement.variantName ? ` — ${selectedReplacement.variantName}` : ""}
                    {selectedReplacement.sku ? (
                      <>
                        {" "}
                        <code className="font-mono text-xs text-muted-foreground">
                          ({selectedReplacement.sku})
                        </code>
                      </>
                    ) : null}
                    {" — "}Claimed Quantity: <strong>{selectedReplacement.quantity || 1}</strong>
                    {selectedReplacement.orderedQuantity
                      ? ` / ${selectedReplacement.orderedQuantity} ordered`
                      : ""}
                  </p>
                </div>

                {/* Claim Evidence References */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Submitted Evidence References
                  </span>
                  {Array.isArray(selectedReplacement.evidence) &&
                  selectedReplacement.evidence.length > 0 ? (
                    <ul
                      className="space-y-1.5 rounded-md border border-border bg-muted/30 p-3 text-xs"
                      data-testid="claim-evidence-list"
                    >
                      {selectedReplacement.evidence.map((ev: any) => (
                        <li
                          key={ev.id}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span className="font-medium text-foreground">
                            {ev.originalName} ({ev.mimeType})
                          </span>
                          <span className="flex items-center gap-2 text-muted-foreground">
                            <span>
                              {formatFileSize(ev.fileSizeBytes)} ·{" "}
                              {ev.uploadedAt
                                ? new Date(ev.uploadedAt).toLocaleDateString("en-IN")
                                : ""}
                            </span>
                            {ev.id && (
                              <a
                                href={`/api/admin/claims/evidence/${encodeURIComponent(ev.id)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium text-primary hover:underline"
                              >
                                View
                              </a>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No uploaded evidence attachments recorded for this claim.
                    </p>
                  )}
                </div>

                {/* Linked Warehouse Shipment Details */}
                {(selectedReplacement.replacementId || selectedReplacement.trackingNumber) && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <Truck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        Replacement Record {selectedReplacement.replacementId || ""} —{" "}
                        {selectedReplacement.replacementStatus || "PROCESSING"}
                      </span>
                    </div>
                    {selectedReplacement.trackingNumber && (
                      <div className="mt-1 text-xs text-foreground">
                        Carrier: <strong>{selectedReplacement.carrier || "Courier"}</strong> ·
                        Tracking:{" "}
                        <code className="font-mono font-semibold">
                          {selectedReplacement.trackingNumber}
                        </code>
                        {selectedReplacement.dispatchedAt
                          ? ` · Dispatched ${new Date(
                              selectedReplacement.dispatchedAt,
                            ).toLocaleString("en-IN")}`
                          : ""}
                      </div>
                    )}
                  </div>
                )}

                {selectedReplacement.status === "REFUNDED" ? (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground">
                    This damage claim was already settled as a refund exception and is locked from
                    replacement status changes.
                  </div>
                ) : (
                  <form
                    onSubmit={handleSubmitReview}
                    className="space-y-4 border-t border-border pt-4"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-review-status-select">Claim Decision Status</Label>
                      <select
                        id="admin-review-status-select"
                        className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                        value={reviewStatus}
                        onChange={(e) => setReviewStatus(e.target.value)}
                        disabled={isSubmittingReview || isDispatching}
                        data-testid="admin-review-status-select"
                      >
                        <option value="APPROVED">APPROVED (Create Replacement Record)</option>
                        <option value="PENDING">PENDING (Hold for Review)</option>
                        <option value="REJECTED">REJECTED (Decline Claim)</option>
                        {selectedReplacement.status === "REPLACED" && (
                          <option value="REPLACED">REPLACED (Dispatched)</option>
                        )}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="admin-review-notes">
                        Administrative Notes &amp; Inspection Outcome
                      </Label>
                      <Textarea
                        id="admin-review-notes"
                        rows={3}
                        placeholder="Document inspection outcome, consignment instructions, or rejection reason..."
                        value={reviewAdminNotes}
                        onChange={(e) => setReviewAdminNotes(e.target.value)}
                        disabled={isSubmittingReview || isDispatching}
                        data-testid="admin-review-notes-input"
                        required
                      />
                    </div>

                    <div className="flex items-start gap-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-foreground">
                      <Info
                        className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
                        aria-hidden="true"
                      />
                      <div>
                        <strong className="font-semibold">Replacement Decision:</strong> Saving{" "}
                        <code>APPROVED</code> updates the claim in Supabase and creates a warehouse
                        replacement record ready for courier dispatch.
                      </div>
                    </div>

                    <DialogFooter className="gap-2 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleCloseReviewModal}
                        disabled={isSubmittingReview || isDispatching}
                      >
                        Close
                      </Button>
                      <Button
                        type="submit"
                        disabled={isSubmittingReview || isDispatching}
                        data-testid="confirm-admin-review-btn"
                      >
                        {isSubmittingReview ? "Saving Decision..." : "Save Review Decision"}
                      </Button>
                    </DialogFooter>
                  </form>
                )}

                {canDispatch && (
                  <form
                    onSubmit={handleDispatchSubmit}
                    className="space-y-3 rounded-lg border border-border bg-muted/20 p-4"
                    data-testid="replacement-dispatch-form"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <Truck className="h-4 w-4 text-primary" />
                      <span>Dispatch Replacement Package</span>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="dispatch-carrier-input">Courier Carrier</Label>
                        <Input
                          id="dispatch-carrier-input"
                          placeholder="e.g. Blue Dart"
                          value={dispatchCarrier}
                          onChange={(e) => setDispatchCarrier(e.target.value)}
                          disabled={isDispatching || isSubmittingReview}
                          data-testid="dispatch-carrier-input"
                          required
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="dispatch-tracking-input">Tracking / AWB Number</Label>
                        <Input
                          id="dispatch-tracking-input"
                          placeholder="e.g. BD-AWB-99102"
                          value={dispatchTracking}
                          onChange={(e) => setDispatchTracking(e.target.value)}
                          disabled={isDispatching || isSubmittingReview}
                          data-testid="dispatch-tracking-input"
                          required
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="dispatch-notes-input">Dispatch Notes (Optional)</Label>
                      <Input
                        id="dispatch-notes-input"
                        placeholder="Optional warehouse handover notes"
                        value={dispatchNotes}
                        onChange={(e) => setDispatchNotes(e.target.value)}
                        disabled={isDispatching || isSubmittingReview}
                        data-testid="dispatch-notes-input"
                      />
                    </div>

                    <div className="flex justify-end">
                      <Button
                        type="submit"
                        disabled={isDispatching || isSubmittingReview}
                        data-testid="confirm-replacement-dispatch-btn"
                      >
                        {isDispatching ? "Dispatching..." : "Dispatch Replacement"}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
