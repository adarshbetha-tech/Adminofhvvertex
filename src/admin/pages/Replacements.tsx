import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  ShieldCheck,
  RefreshCw,
  Clock,
  CheckCircle2,
  Info,
  AlertCircle,
} from "lucide-react";
import {
  getAdminReplacements,
  reviewAdminReplacement,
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

export default function AdminReplacements({ onNavigateOrders }: AdminReplacementsProps) {
  const toast = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  // Pagination states
  const [replPage, setReplPage] = useState(1);
  const [replPageSize, setReplPageSize] = useState(10);

  // Replacement Requests state
  const [replacements, setReplacements] = useState<any[]>([]);
  const [replacementsLoading, setReplacementsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedReplacement, setSelectedReplacement] = useState<any>(null);
  const [reviewStatus, setReviewStatus] = useState("APPROVED_FOR_DISPATCH");
  const [reviewAdminNotes, setReviewAdminNotes] = useState("");
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<{ type: string; message: string } | null>(null);

  const fetchReplacements = useCallback(() => {
    setReplacementsLoading(true);
    setError(null);
    try {
      const p = typeof getAdminReplacements === "function" ? getAdminReplacements() : null;
      if (p && typeof p.then === "function") {
        p.then((res) => {
          if (res && res.replacements && Array.isArray(res.replacements)) {
            setReplacements(res.replacements);
          }
        })
          .catch((err: any) => {
            setError(err?.message || "Failed to load replacement requests.");
          })
          .finally(() => setReplacementsLoading(false));
      } else {
        setReplacementsLoading(false);
      }
    } catch {
      setReplacementsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchReplacements();
  }, [fetchReplacements]);

  const filteredReplacements = useMemo(() => {
    return replacements.filter((r: any) => {
      const custName = r.customerName || r.customer?.fullName || r.customer?.email || r.customerEmail || "";
      const matchesSearch =
        (r.orderNumber || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        custName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (r.productName || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (r.reason || "").toLowerCase().includes(searchQuery.toLowerCase());
      const matchesStatus = statusFilter === "all" || r.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [replacements, searchQuery, statusFilter]);

  const paginatedReplacements = useMemo(() => {
    return filteredReplacements.slice(
      (replPage - 1) * replPageSize,
      replPage * replPageSize
    );
  }, [filteredReplacements, replPage, replPageSize]);

  const handleOpenReviewModal = (repl: any) => {
    setSelectedReplacement(repl);
    setReviewStatus(repl.status === "PENDING_REVIEW" ? "APPROVED_FOR_DISPATCH" : repl.status);
    setReviewAdminNotes(repl.adminNotes || "");
    setReviewFeedback(null);
  };

  const handleCloseReviewModal = () => {
    if (isSubmittingReview) return;
    setSelectedReplacement(null);
    setReviewFeedback(null);
  };

  const handleSubmitReview = async (e?: any) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!selectedReplacement || isSubmittingReview) return;

    if (!reviewAdminNotes.trim() || reviewAdminNotes.trim().length < 2) {
      setReviewFeedback({
        type: "error",
        message: "Please enter at least 2 characters for administrative review notes.",
      });
      return;
    }

    setIsSubmittingReview(true);
    setReviewFeedback(null);

    try {
      const res = await reviewAdminReplacement(selectedReplacement.orderNumber, {
        status: reviewStatus,
        adminNotes: reviewAdminNotes.trim(),
      });

      if (res && res.success) {
        setReviewFeedback({
          type: "success",
          message: `Replacement request for Order #${selectedReplacement.orderNumber} successfully updated to ${reviewStatus}.`,
        });
        toast.success(`Replacement request for Order #${selectedReplacement.orderNumber} successfully updated.`);
        fetchReplacements();
        setTimeout(() => {
          setSelectedReplacement(null);
          setReviewFeedback(null);
        }, 1200);
      } else {
        setReviewFeedback({
          type: "error",
          message: res?.message || "Failed to update replacement status.",
        });
        toast.error(res?.message || "Failed to update replacement status.");
      }
    } catch (err: any) {
      setReviewFeedback({
        type: "error",
        message: (err as any)?.message || "An error occurred while updating replacement status.",
      });
      toast.error((err as any)?.message || "An error occurred while updating replacement status.");
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const pendingCount = replacements.filter((r) => r.status === "PENDING_REVIEW").length;
  const approvedCount = replacements.filter((r) => r.status === "APPROVED_FOR_DISPATCH").length;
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
        header: "Order Number",
        cell: ({ row }) => {
          const repl = row.original;
          return (
            <button
              type="button"
              className="font-mono text-xs font-semibold text-primary hover:underline"
              onClick={() => onNavigateOrders && onNavigateOrders(repl.orderNumber)}
              title="Navigate to Order Details"
            >
              {repl.orderNumber}
            </button>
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
          return (
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">{customerName}</div>
              {repl.customer?.companyName && (
                <div className="text-xs text-muted-foreground">{repl.customer.companyName}</div>
              )}
              {customerEmail && (
                <div className="text-xs text-muted-foreground">{customerEmail}</div>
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
                : "Unverified"}
            </span>
          );
        },
      },
      {
        id: "eligibility",
        header: "7-Day Eligibility",
        cell: ({ row }) => {
          const repl = row.original;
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
          return (
            <div className="max-w-[240px] space-y-0.5 text-sm">
              <div className="font-medium text-foreground">{repl.reason}</div>
              {repl.productName && (
                <div className="text-xs text-muted-foreground">
                  {repl.productName} {repl.quantity ? `(×${repl.quantity})` : ""}
                </div>
              )}
              {repl.items && repl.items.length > 0 && (
                <div className="text-xs text-muted-foreground">
                  {repl.items.map((it: any) => `${it.productName} (×${it.quantity})`).join(", ")}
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
          <StatusBadge
            status={row.original.status}
            label={String(row.original.status || "").replace(/_/g, " ")}
          />
        ),
      },
      {
        id: "requestedAt",
        header: "Requested At",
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
                data-testid={`review-replacement-btn-${repl.orderNumber}`}
              >
                Review
              </Button>
            </div>
          );
        },
      },
    ],
    [onNavigateOrders]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Component Replacements"
        description="Manage 7-day hardware replacement requests, inspect damage documentation, and issue warehouse dispatch approvals."
        actions={
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="font-medium">
              7-Day Window Enforced
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={fetchReplacements}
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
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
        <div className="leading-relaxed">
          <strong className="font-semibold">HV VERTEX Replacement-Only Policy:</strong> Customers are entitled to component replacements within 7 days of verified delivery. HV VERTEX operates exclusively on a component replacement model and does not issue financial refunds. All approved claims are fulfilled through expedited warehouse replacement dispatch.
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Total Replacement Claims"
          value={replacements.length.toLocaleString("en-IN")}
          hint="Lifetime registered claims"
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
          label="Approved for Dispatch"
          value={approvedCount.toLocaleString("en-IN")}
          hint="Warehouse consignment authorized"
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
        searchPlaceholder="Search by order number (VTX-...), customer name, or reason..."
        searchLabel="Search replacement records"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={clearAllFilters}
        filters={
          <div className="w-full sm:w-[220px]">
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setReplPage(1);
              }}
              aria-label="Filter replacements by status"
            >
              <option value="all">All Request Statuses</option>
              <option value="PENDING_REVIEW">Pending Review</option>
              <option value="IN_REVIEW">In Review</option>
              <option value="APPROVED_FOR_DISPATCH">Approved for Dispatch</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
        }
      />

      {error && (
        <ErrorState
          title="Could not load replacement requests"
          message={error}
          onRetry={fetchReplacements}
        />
      )}

      {/* Replacement Requests Table */}
      <DataTable
        columns={columns}
        data={paginatedReplacements}
        loading={replacementsLoading}
        skeletonRows={4}
        ariaLabel="Replacements table"
        emptyTitle="No Replacement Requests Found"
        emptyDescription={
          hasActiveFilters
            ? "No replacement requests match the current filters."
            : "No customer replacement requests are currently registered."
        }
        onClearFilters={hasActiveFilters ? clearAllFilters : undefined}
        getRowId={(row) => row.id || row.orderNumber}
        pagination={{
          page: replPage,
          limit: replPageSize,
          totalItems: filteredReplacements.length,
          totalPages: Math.ceil(filteredReplacements.length / replPageSize) || 1,
        }}
        pageSizeOptions={[10, 25, 50]}
        onPageChange={setReplPage}
        onPageSizeChange={(s) => {
          setReplPageSize(s);
          setReplPage(1);
        }}
      />

      {/* Replacement Review Dialog */}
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
                  Review Replacement: Order #{selectedReplacement.orderNumber}
                </DialogTitle>
                <DialogDescription>
                  Inspect customer damage claim details and authorize warehouse replacement dispatch.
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
                        selectedReplacement.customer?.email ||
                        selectedReplacement.customerEmail ||
                        "Verified Customer"}
                    </div>
                    {(selectedReplacement.customerEmail || selectedReplacement.customer?.email) && (
                      <div className="text-xs text-muted-foreground">
                        {selectedReplacement.customerEmail || selectedReplacement.customer?.email}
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
                        : "Unverified"}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">7-Day Window Status</span>
                    <div className="pt-0.5">
                      {selectedReplacement.isWithinWindow ? (
                        <StatusBadge tone="success" label="Within 7-Day Window" />
                      ) : (
                        <StatusBadge tone="danger" label="Expired (Post 7 Days)" />
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">Customer Reason</span>
                  <p className="text-sm font-semibold text-foreground">{selectedReplacement.reason}</p>
                </div>

                {selectedReplacement.details && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      Technical / Defect Description
                    </span>
                    <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground">
                      {selectedReplacement.details}
                    </p>
                  </div>
                )}

                {(selectedReplacement.productName ||
                  (selectedReplacement.items && selectedReplacement.items.length > 0)) && (
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      Items Requested for Replacement
                    </span>
                    {selectedReplacement.productName && (
                      <p className="text-sm text-foreground">
                        <strong>{selectedReplacement.productName}</strong> — Quantity:{" "}
                        <strong>{selectedReplacement.quantity || 1} units</strong>
                      </p>
                    )}
                    {selectedReplacement.items && selectedReplacement.items.length > 0 && (
                      <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
                        {selectedReplacement.items.map((it: any, idx: number) => (
                          <li key={idx}>
                            <strong>{it.productName}</strong>{" "}
                            <code className="font-mono text-xs text-muted-foreground">({it.sku})</code>{" "}
                            — Quantity: <strong>{it.quantity}</strong>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <form onSubmit={handleSubmitReview} className="space-y-4 border-t border-border pt-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="admin-review-status-select">Review Decision Status</Label>
                    <select
                      id="admin-review-status-select"
                      className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                      value={reviewStatus}
                      onChange={(e) => setReviewStatus(e.target.value)}
                      disabled={isSubmittingReview}
                      data-testid="admin-review-status-select"
                    >
                      <option value="APPROVED_FOR_DISPATCH">APPROVED FOR DISPATCH</option>
                      <option value="IN_REVIEW">IN REVIEW (Awaiting Inspection)</option>
                      <option value="REJECTED">REJECTED</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="admin-review-notes">
                      Administrative Notes &amp; Dispatch Instructions
                    </Label>
                    <Textarea
                      id="admin-review-notes"
                      rows={3}
                      placeholder="Document inspection outcome, consignment tracking, or justification..."
                      value={reviewAdminNotes}
                      onChange={(e) => setReviewAdminNotes(e.target.value)}
                      disabled={isSubmittingReview}
                      data-testid="admin-review-notes-input"
                      required
                    />
                  </div>

                  <div className="flex items-start gap-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-foreground">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                    <div>
                      <strong className="font-semibold">Warehouse Replacement Dispatch:</strong> Approving this request authorizes warehouse packaging and courier dispatch of replacement components. Under HV VERTEX policy, no financial refunds are processed.
                    </div>
                  </div>

                  <DialogFooter className="gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleCloseReviewModal}
                      disabled={isSubmittingReview}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={isSubmittingReview}
                      data-testid="confirm-admin-review-btn"
                    >
                      {isSubmittingReview ? "Saving Decision..." : "Save Review Decision"}
                    </Button>
                  </DialogFooter>
                </form>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
