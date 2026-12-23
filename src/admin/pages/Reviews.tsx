import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  RefreshCw,
  Download,
  Eye,
  Trash2,
  CheckCircle2,
  Clock,
  AlertCircle,
  Star,
} from "lucide-react";
import { getAdminReviews, moderateAdminReview, deleteAdminReview } from "../services/adminApi";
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

function RatingStars({ rating }: { rating: number }) {
  const safeRating = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return (
    <div className="inline-flex items-center gap-0.5" aria-label={`${safeRating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((idx) => (
        <Star
          key={idx}
          className={`h-3.5 w-3.5 ${
            idx <= safeRating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"
          }`}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

export default function AdminReviews() {
  const toast = useToast();
  const [reviews, setReviews] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ message: string; type: string } | null>(null);

  // Filters & Pagination
  const [searchQuery, setSearchQuery] = useState("");
  const [ratingFilter, setRatingFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<{
    totalItems: number;
    totalPages: number;
    limit: number;
    page: number;
  }>({ totalItems: 0, totalPages: 1, limit: 20, page: 1 });

  // Inspection & Moderation Modal
  const [selectedReview, setSelectedReview] = useState<any>(null);
  const [moderatorNotes, setModeratorNotes] = useState("");
  const [submittingMod, setSubmittingMod] = useState(false);

  const showToast = useCallback(
    (message: string, type: string = "success") => {
      if (type === "error") {
        toast.error(message);
      } else {
        toast.success(message);
      }
      setNotification({ message, type });
      setTimeout(() => setNotification(null), 4000);
    },
    [toast],
  );

  // Fetch reviews from live API
  const loadReviews = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await getAdminReviews({
        search: searchQuery,
        rating: ratingFilter !== "all" ? ratingFilter : undefined,
        status: statusFilter !== "all" ? statusFilter : undefined,
        page,
        limit: 20,
      });

      if (res.success) {
        setReviews(res.reviews || []);
        setPagination(
          res.pagination || {
            totalItems: (res.reviews || []).length,
            totalPages: 1,
            limit: 20,
            page: 1,
          },
        );
      }
    } catch (err: any) {
      setError((err as any)?.message || "Failed to load product reviews.");
    } finally {
      setLoading(false);
    }
  }, [searchQuery, ratingFilter, statusFilter, page]);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

  // Open inspection modal
  const handleInspect = useCallback((rev: any) => {
    setSelectedReview(rev);
    setModeratorNotes(rev.moderatorNotes || "");
  }, []);

  // Perform moderation action (Approve / Reject / Pending)
  const handleModerate = useCallback(
    async (reviewId: any, newStatus: any, notes: string = "") => {
      try {
        setSubmittingMod(true);
        const res = await moderateAdminReview(reviewId, newStatus, notes);
        showToast(res.message || `Review status updated to ${newStatus}.`);
        if (selectedReview && selectedReview.id === reviewId) {
          setSelectedReview((prev: any) => ({
            ...prev,
            status: newStatus,
            moderatorNotes: notes,
          }));
        }
        loadReviews();
      } catch (err: any) {
        showToast((err as any)?.message || "Failed to moderate review.", "error");
      } finally {
        setSubmittingMod(false);
      }
    },
    [selectedReview, loadReviews, showToast],
  );

  // Delete review
  const handleDelete = useCallback(
    async (reviewId: any) => {
      if (!window.confirm("Are you sure you want to permanently delete this product review?")) {
        return;
      }
      try {
        await deleteAdminReview(reviewId);
        showToast("Review deleted successfully.");
        if (selectedReview?.id === reviewId) {
          setSelectedReview(null);
        }
        loadReviews();
      } catch (err: any) {
        showToast((err as any)?.message || "Failed to delete review.", "error");
      }
    },
    [selectedReview, loadReviews, showToast],
  );

  // Export reviews to CSV
  const exportCsv = () => {
    if (!reviews.length) return;
    const headers = [
      "Review ID",
      "Date",
      "Product Name",
      "SKU",
      "Customer",
      "Rating",
      "Title",
      "Comment",
      "Verified Purchase",
      "Status",
      "Moderator Notes",
    ];
    const rows = reviews.map((r: any) => [
      r.id,
      new Date(r.createdAt).toLocaleDateString(),
      `"${(r.productName || "").replace(/"/g, '""')}"`,
      `"${(r.sku || "").replace(/"/g, '""')}"`,
      `"${(r.customer || "").replace(/"/g, '""')}"`,
      r.rating,
      `"${(r.title || "").replace(/"/g, '""')}"`,
      `"${(r.comment || "").replace(/"/g, '""')}"`,
      r.verifiedPurchase ? "YES" : "NO",
      r.status,
      `"${(r.moderatorNotes || "").replace(/"/g, '""')}"`,
    ]);
    const csvContent = [headers.join(","), ...rows.map((row) => row.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `product_reviews_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const pendingCount = reviews.filter((r: any) => r.status === "PENDING_MODERATION").length;
  const approvedCount = reviews.filter((r) => r.status === "APPROVED").length;
  const rejectedCount = reviews.filter((r) => r.status === "REJECTED").length;
  const hasActiveFilters = Boolean(searchQuery || ratingFilter !== "all" || statusFilter !== "all");

  const clearAllFilters = () => {
    setSearchQuery("");
    setRatingFilter("all");
    setStatusFilter("all");
    setPage(1);
  };

  const columns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "product",
        header: "Product",
        cell: ({ row }) => {
          const rev = row.original;
          return (
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">{rev.productName}</div>
              <div className="font-mono text-xs text-muted-foreground">{rev.sku}</div>
            </div>
          );
        },
      },
      {
        id: "customer",
        header: "Customer",
        cell: ({ row }) => {
          const rev = row.original;
          return (
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">{rev.customer}</div>
              {rev.authorRole && (
                <div className="text-xs text-muted-foreground">{rev.authorRole}</div>
              )}
            </div>
          );
        },
      },
      {
        id: "rating",
        header: "Rating",
        cell: ({ row }) => <RatingStars rating={row.original.rating} />,
      },
      {
        id: "comment",
        header: "Headline & Comment",
        cell: ({ row }) => {
          const rev = row.original;
          return (
            <div className="max-w-[280px] space-y-0.5">
              <div className="truncate font-medium text-foreground">{rev.title}</div>
              <div className="truncate text-xs text-muted-foreground">{rev.comment}</div>
            </div>
          );
        },
      },
      {
        id: "verifiedPurchase",
        header: "Verified Purchase",
        cell: ({ row }) =>
          row.original.verifiedPurchase ? (
            <StatusBadge tone="success" label="Verified" />
          ) : (
            <StatusBadge tone="neutral" label="Unverified" />
          ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const rev = row.original;
          const tone =
            rev.status === "APPROVED"
              ? "success"
              : rev.status === "PENDING_MODERATION"
                ? "warning"
                : "danger";
          const label =
            rev.status === "APPROVED"
              ? "Approved"
              : rev.status === "PENDING_MODERATION"
                ? "Pending"
                : "Rejected";
          return <StatusBadge tone={tone} label={label} />;
        },
      },
      {
        id: "createdAt",
        header: "Date",
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {new Date(row.original.createdAt).toLocaleDateString("en-IN", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}
          </span>
        ),
      },
      {
        id: "actions",
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const rev = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => handleInspect(rev)}
                title="Inspect & Moderate"
                aria-label={`Inspect review for ${rev.productName}`}
              >
                <Eye className="h-4 w-4" aria-hidden="true" />
              </Button>
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[2px]"
                value={rev.status}
                onChange={(e) => handleModerate(rev.id, e.target.value, rev.moderatorNotes || "")}
                title="Quick Status Update"
                aria-label="Quick status update"
              >
                <option value="APPROVED">Approve</option>
                <option value="PENDING_MODERATION">Pending</option>
                <option value="REJECTED">Reject</option>
              </select>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-destructive hover:text-destructive"
                onClick={() => handleDelete(rev.id)}
                title="Delete Review"
                aria-label={`Delete review for ${rev.productName}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          );
        },
      },
    ],
    [handleInspect, handleModerate, handleDelete],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Product Reviews"
        description="Moderate verified customer product reviews, evaluate feedback, and maintain catalog quality."
        actions={
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={loadReviews}
              title="Refresh Reviews"
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={exportCsv}
              disabled={!reviews.length}
              title="Export Reviews to CSV"
            >
              <Download className="mr-2 h-4 w-4" aria-hidden="true" />
              Export CSV
            </Button>
          </div>
        }
      />

      {notification && (
        <div
          role="alert"
          className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
            notification.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          {notification.type === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{notification.message}</span>
        </div>
      )}

      {/* Metric KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Reviews"
          value={pagination.totalItems.toLocaleString("en-IN")}
          hint="All customer product reviews"
          icon={Star}
          loading={loading && !reviews.length}
        />
        <StatCard
          label="Pending Moderation"
          value={pendingCount.toLocaleString("en-IN")}
          hint="Awaiting review decision"
          icon={Clock}
          loading={loading && !reviews.length}
        />
        <StatCard
          label="Approved"
          value={approvedCount.toLocaleString("en-IN")}
          hint="Published on storefront"
          icon={CheckCircle2}
          changeTone="positive"
          loading={loading && !reviews.length}
        />
        <StatCard
          label="Rejected"
          value={rejectedCount.toLocaleString("en-IN")}
          hint="Declined submissions"
          icon={AlertCircle}
          loading={loading && !reviews.length}
        />
      </div>

      {/* Filter and Search Bar */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setPage(1);
        }}
        searchPlaceholder="Search by product name, title, customer, or comment..."
        searchLabel="Search reviews"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={clearAllFilters}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={ratingFilter}
              onChange={(e) => {
                setRatingFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by star rating"
            >
              <option value="all">All Star Ratings</option>
              <option value="5">5 Stars</option>
              <option value="4">4 Stars</option>
              <option value="3">3 Stars</option>
              <option value="2">2 Stars</option>
              <option value="1">1 Star</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by moderation status"
            >
              <option value="all">All Moderation Statuses</option>
              <option value="APPROVED">Approved</option>
              <option value="PENDING_MODERATION">Pending Moderation</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
        }
      />

      {error && <ErrorState title="Error Loading Reviews" message={error} onRetry={loadReviews} />}

      {/* Reviews Table */}
      <DataTable
        columns={columns}
        data={reviews}
        loading={loading}
        skeletonRows={6}
        ariaLabel="Customer reviews table"
        emptyTitle="No Reviews Found"
        emptyDescription={
          hasActiveFilters
            ? "No product reviews match your search or filter criteria."
            : "No customer reviews have been submitted yet."
        }
        onClearFilters={hasActiveFilters ? clearAllFilters : undefined}
        getRowId={(row) => String(row.id)}
        pagination={{
          page,
          limit: pagination.limit,
          totalItems: pagination.totalItems,
          totalPages: pagination.totalPages,
        }}
        pageSizeOptions={[20]}
        onPageChange={setPage}
      />

      {/* Review Details & Moderation Dialog */}
      <Dialog
        open={Boolean(selectedReview)}
        onOpenChange={(open) => !open && setSelectedReview(null)}
      >
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          {selectedReview && (
            <>
              <DialogHeader className="border-b border-border pb-4">
                <DialogTitle>Review Inspection &amp; Moderation</DialogTitle>
                <DialogDescription>
                  Review customer feedback and update publication status.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="grid gap-3 rounded-lg border border-border bg-muted/40 p-4 text-sm sm:grid-cols-2">
                  <div>
                    <span className="text-xs text-muted-foreground">Product Name</span>
                    <div className="font-semibold text-foreground">
                      {selectedReview.productName}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">
                      SKU: {selectedReview.sku}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Customer / Author</span>
                    <div className="font-medium text-foreground">{selectedReview.customer}</div>
                    {selectedReview.authorRole && (
                      <div className="text-xs text-muted-foreground">
                        Role: {selectedReview.authorRole}
                      </div>
                    )}
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Star Rating</span>
                    <div className="flex items-center gap-2 pt-0.5">
                      <RatingStars rating={selectedReview.rating} />
                      <span className="text-xs font-medium text-muted-foreground">
                        ({selectedReview.rating}/5)
                      </span>
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Verified Purchase Status</span>
                    <div className="pt-0.5">
                      {selectedReview.verifiedPurchase ? (
                        <StatusBadge tone="success" label="Verified Historical Order" />
                      ) : (
                        <StatusBadge tone="neutral" label="Unverified Public Feedback" />
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">Review Headline</span>
                  <p className="text-base font-semibold text-foreground">{selectedReview.title}</p>
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    Customer Feedback Text
                  </span>
                  <div className="whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3.5 text-sm leading-relaxed text-foreground">
                    {selectedReview.comment}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="moderator-notes">Internal Moderator Notes</Label>
                  <Textarea
                    id="moderator-notes"
                    rows={3}
                    placeholder="Record reasons for approval, rejection, or compliance observations..."
                    value={moderatorNotes}
                    onChange={(e) => setModeratorNotes(e.target.value)}
                  />
                </div>

                <DialogFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 sm:justify-between">
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    onClick={() => handleDelete(selectedReview.id)}
                    disabled={submittingMod}
                  >
                    <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    Delete Review
                  </Button>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="border-destructive/50 text-destructive hover:bg-destructive/10"
                      onClick={() => handleModerate(selectedReview.id, "REJECTED", moderatorNotes)}
                      disabled={submittingMod || selectedReview.status === "REJECTED"}
                    >
                      Reject Review
                    </Button>
                    <Button
                      type="button"
                      onClick={() => handleModerate(selectedReview.id, "APPROVED", moderatorNotes)}
                      disabled={submittingMod || selectedReview.status === "APPROVED"}
                    >
                      {submittingMod ? "Saving..." : "Approve & Publish"}
                    </Button>
                  </div>
                </DialogFooter>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
