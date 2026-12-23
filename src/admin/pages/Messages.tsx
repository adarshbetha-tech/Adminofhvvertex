import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  MessageSquare,
  RefreshCw,
  Download,
  Eye,
  Trash2,
  CheckCircle2,
  Clock,
  AlertCircle,
} from "lucide-react";
import {
  getAdminMessages,
  updateAdminMessageStatus,
  deleteAdminMessage,
  replyAdminMessage,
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

export default function Messages() {
  const toast = useToast();
  const [messages, setMessages] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ message: string; type: string } | null>(null);

  // Filters & Pagination
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<{
    totalItems: number;
    totalPages: number;
    limit: number;
    page?: number;
  }>({ totalItems: 0, totalPages: 1, limit: 20 });

  // Inspection & Reply Modal
  const [selectedMsg, setSelectedMsg] = useState<any>(null);
  const [replyText, setReplyText] = useState("");
  const [replyValidationError, setReplyValidationError] = useState<string | null>(null);
  const [submittingReply, setSubmittingReply] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [summaryCounts, setSummaryCounts] = useState<any>(null);

  // Fetch messages
  const loadMessages = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await getAdminMessages({
        status: statusFilter !== "all" ? statusFilter : undefined,
        search: search || undefined,
        page,
        limit: 20,
      });
      if (res.success) {
        setMessages(res.messages || []);
        setSummaryCounts(res.counts || null);
        setPagination(
          res.pagination || {
            totalItems: (res.messages || []).length,
            totalPages: 1,
            limit: 20,
          },
        );
      }
    } catch (err: any) {
      setMessages([]);
      setSummaryCounts(null);
      setError((err as any)?.message || "Failed to load customer messages.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, page]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  const showToast = useCallback(
    (msg: string, type: string = "success") => {
      if (type === "error") {
        toast.error(msg);
      } else if (type === "warning") {
        toast.warning(msg);
      } else if (type === "info") {
        toast.info(msg);
      } else {
        toast.success(msg);
      }
      setNotification({ message: msg, type });
      setTimeout(() => setNotification(null), 4000);
    },
    [toast],
  );

  const handleStatusChange = useCallback(
    async (msgId: any, newStatus: any) => {
      try {
        setUpdatingId(String(msgId));
        await updateAdminMessageStatus(msgId, newStatus);
        showToast(`Inquiry status updated to ${newStatus}`);
        await loadMessages();
        if (selectedMsg && selectedMsg.id === msgId) {
          setSelectedMsg((prev: any) => ({ ...prev, status: newStatus }));
        }
      } catch (err: any) {
        showToast((err as any)?.message || "Failed to update status", "error");
      } finally {
        setUpdatingId(null);
      }
    },
    [loadMessages, selectedMsg, showToast],
  );

  const handleDelete = useCallback(
    async (msgId: any) => {
      if (!window.confirm("Are you sure you want to delete this message?")) return;
      try {
        setUpdatingId(String(msgId));
        await deleteAdminMessage(msgId);
        showToast("Message deleted successfully");
        if (selectedMsg?.id === msgId) setSelectedMsg(null);
        await loadMessages();
      } catch (err: any) {
        showToast((err as any)?.message || "Failed to delete message", "error");
      } finally {
        setUpdatingId(null);
      }
    },
    [loadMessages, selectedMsg, showToast],
  );

  const handleSendReply = async (e: any) => {
    e.preventDefault();
    if (!selectedMsg?.id) return;
    if (!replyText.trim()) {
      setReplyValidationError("Please enter a reply before submitting.");
      return;
    }
    setReplyValidationError(null);
    try {
      setSubmittingReply(true);
      await replyAdminMessage(selectedMsg.id, replyText.trim(), "RESOLVED");
      showToast("Reply saved and inquiry resolved.");
      setReplyText("");
      setSelectedMsg(null);
      await loadMessages();
    } catch (err: any) {
      const errMsg = (err as any)?.message || "Failed to save reply";
      setReplyValidationError(errMsg);
      showToast(errMsg, "error");
    } finally {
      setSubmittingReply(false);
    }
  };

  const exportCsv = () => {
    if (!messages.length) return;
    const headers = ["ID", "Date", "Name", "Email", "Phone", "Subject", "Status", "Message"];
    const rows = messages.map((m: any) => [
      m.id,
      new Date(m.createdAt).toLocaleDateString(),
      `"${(m.name || "").replace(/"/g, '""')}"`,
      `"${(m.email || "").replace(/"/g, '""')}"`,
      `"${(m.phone || "").replace(/"/g, '""')}"`,
      `"${(m.subject || "").replace(/"/g, '""')}"`,
      m.status,
      `"${(m.message || "").replace(/"/g, '""')}"`,
    ]);
    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `customer_inquiries_${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Customer inquiries exported to CSV successfully");
  };

  const totalAllCount = summaryCounts?.totalAll ?? pagination.totalItems;
  const newCount =
    summaryCounts?.newCount ?? messages.filter((m: any) => m.status === "NEW").length;
  const inReviewCount =
    summaryCounts?.inReviewCount ?? messages.filter((m) => m.status === "IN_REVIEW").length;
  const resolvedCount =
    summaryCounts !== null && summaryCounts !== undefined
      ? (summaryCounts.resolvedCount || 0) + (summaryCounts.repliedCount || 0)
      : messages.filter((m) => m.status === "RESOLVED" || m.status === "REPLIED").length;
  const hasActiveFilters = Boolean(search || statusFilter !== "all");

  const clearAllFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setPage(1);
  };

  const columns = useMemo<AdminColumnDef<any>[]>(
    () => [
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
        id: "sender",
        header: "Customer / Sender",
        cell: ({ row }) => {
          const m = row.original;
          return (
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">{m.name}</div>
              <div className="text-xs text-muted-foreground">{m.email}</div>
              {m.phone && <div className="text-xs text-muted-foreground">{m.phone}</div>}
            </div>
          );
        },
      },
      {
        id: "subject",
        header: "Subject",
        cell: ({ row }) => (
          <span className="font-medium text-foreground">
            {row.original.subject || "General Inquiry"}
          </span>
        ),
      },
      {
        id: "preview",
        header: "Preview",
        cell: ({ row }) => (
          <div className="max-w-[260px] truncate text-xs text-muted-foreground">
            {row.original.message}
          </div>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const m = row.original;
          const st = String(m.status || "NEW").toUpperCase();
          const tone =
            st === "NEW"
              ? "warning"
              : st === "IN_REVIEW" || st === "READ"
                ? "info"
                : st === "ARCHIVED"
                  ? "neutral"
                  : "success";
          const label =
            st === "NEW"
              ? "New"
              : st === "READ"
                ? "Read"
                : st === "IN_REVIEW"
                  ? "In Review"
                  : st === "REPLIED"
                    ? "Replied"
                    : st === "ARCHIVED"
                      ? "Archived"
                      : "Resolved";
          return <StatusBadge tone={tone} label={label} />;
        },
      },
      {
        id: "actions",
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const m = row.original;
          const rowBusy = updatingId === String(m.id);
          return (
            <div className="flex items-center justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => {
                  setReplyValidationError(null);
                  setSelectedMsg(m);
                }}
                title="Inspect & Reply"
                aria-label={`Inspect message from ${m.name}`}
              >
                <Eye className="h-4 w-4" aria-hidden="true" />
              </Button>
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[2px]"
                value={m.status}
                onChange={(e) => handleStatusChange(m.id, e.target.value)}
                disabled={rowBusy}
                title="Update Status"
                aria-label="Update status"
              >
                <option value="NEW">New</option>
                <option value="READ">Read</option>
                <option value="IN_REVIEW">In Review</option>
                <option value="REPLIED">Replied</option>
                <option value="RESOLVED">Resolved</option>
                <option value="ARCHIVED">Archived</option>
              </select>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-destructive hover:text-destructive"
                onClick={() => handleDelete(m.id)}
                disabled={rowBusy}
                title="Delete Inquiry"
                aria-label={`Delete message from ${m.name}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          );
        },
      },
    ],
    [handleDelete, handleStatusChange, updatingId],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer Inquiries & Messages"
        description="Manage engineering requests, bulk purchase inquiries, and contact form messages."
        actions={
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={loadMessages}
              title="Refresh Inquiries"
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
              disabled={!messages.length}
              title="Export Inquiries to CSV"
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
          label="Total Inquiries"
          value={totalAllCount.toLocaleString("en-IN")}
          hint="Received via contact form"
          icon={MessageSquare}
          loading={loading && !messages.length}
        />
        <StatCard
          label="New Inquiries"
          value={newCount.toLocaleString("en-IN")}
          hint="Awaiting review"
          icon={AlertCircle}
          loading={loading && !messages.length}
        />
        <StatCard
          label="In Review"
          value={inReviewCount.toLocaleString("en-IN")}
          hint="Assigned to support or engineering"
          icon={Clock}
          loading={loading && !messages.length}
        />
        <StatCard
          label="Resolved"
          value={resolvedCount.toLocaleString("en-IN")}
          hint="Completed or response sent"
          icon={CheckCircle2}
          changeTone="positive"
          loading={loading && !messages.length}
        />
      </div>

      {/* Filter and Search Bar */}
      <FilterBar
        searchValue={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        searchPlaceholder="Search sender name, email, subject, or message content..."
        searchLabel="Search inquiries"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={clearAllFilters}
        filters={
          <div className="w-full sm:w-[200px]">
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter inquiries by status"
            >
              <option value="all">All Statuses</option>
              <option value="NEW">New</option>
              <option value="READ">Read</option>
              <option value="IN_REVIEW">In Review</option>
              <option value="REPLIED">Replied</option>
              <option value="RESOLVED">Resolved</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>
        }
      />

      {error && (
        <ErrorState title="Error Loading Messages" message={error} onRetry={loadMessages} />
      )}

      {/* Messages Table */}
      <DataTable
        columns={columns}
        data={messages}
        loading={loading}
        skeletonRows={5}
        ariaLabel="Customer inquiries table"
        emptyTitle="No Inquiries Found"
        emptyDescription={
          hasActiveFilters
            ? "No customer inquiries match your current search or filter criteria."
            : "All customer inquiries have been addressed. Check back later."
        }
        onClearFilters={hasActiveFilters ? clearAllFilters : undefined}
        getRowId={(row) => String(row.id)}
        pagination={
          pagination.totalItems > 0
            ? {
                page,
                limit: pagination.limit,
                totalItems: pagination.totalItems,
                totalPages: pagination.totalPages,
              }
            : undefined
        }
        pageSizeOptions={[20]}
        onPageChange={setPage}
      />

      {/* Message Inspection & Response Dialog */}
      <Dialog open={Boolean(selectedMsg)} onOpenChange={(open) => !open && setSelectedMsg(null)}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          {selectedMsg && (
            <>
              <DialogHeader className="border-b border-border pb-4">
                <DialogTitle>Inquiry Details</DialogTitle>
                <DialogDescription>
                  Review customer message and record an official response.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="grid gap-3 rounded-lg border border-border bg-muted/40 p-4 text-sm sm:grid-cols-2">
                  <div>
                    <span className="text-xs text-muted-foreground">Sender</span>
                    <div className="font-semibold text-foreground">{selectedMsg.name}</div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Email</span>
                    <div>
                      <a
                        href={`mailto:${selectedMsg.email}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {selectedMsg.email}
                      </a>
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Phone Number</span>
                    <div className="text-foreground">{selectedMsg.phone || "Not provided"}</div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Date Submitted</span>
                    <div className="text-foreground">
                      {new Date(selectedMsg.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground">Current Status</span>
                    <div className="pt-0.5">
                      <StatusBadge
                        tone={
                          selectedMsg.status === "NEW"
                            ? "warning"
                            : selectedMsg.status === "IN_REVIEW" || selectedMsg.status === "READ"
                              ? "info"
                              : selectedMsg.status === "ARCHIVED"
                                ? "neutral"
                                : "success"
                        }
                        label={selectedMsg.status}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">Subject</span>
                  <p className="text-base font-semibold text-foreground">
                    {selectedMsg.subject || "General Inquiry"}
                  </p>
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">Message Content</span>
                  <div className="whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3.5 text-sm leading-relaxed text-foreground">
                    {selectedMsg.message}
                  </div>
                </div>

                {selectedMsg.adminNotes && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      Internal Notes
                    </span>
                    <p className="text-sm text-muted-foreground">{selectedMsg.adminNotes}</p>
                  </div>
                )}

                {selectedMsg.reply && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
                    <div className="mb-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      Dispatched Reply ({new Date(selectedMsg.reply.sentAt).toLocaleString()})
                    </div>
                    <p className="text-foreground">{selectedMsg.reply.text}</p>
                  </div>
                )}

                <form
                  onSubmit={handleSendReply}
                  noValidate
                  className="space-y-3 border-t border-border pt-4"
                >
                  {replyValidationError && (
                    <div
                      role="alert"
                      data-testid="reply-error-alert"
                      className="rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"
                    >
                      {replyValidationError}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="reply-textarea">Record Staff Response / Customer Email</Label>
                    <Textarea
                      id="reply-textarea"
                      rows={4}
                      placeholder="Type official reply notes or customer communication..."
                      value={replyText}
                      onChange={(e) => {
                        setReplyText(e.target.value);
                        if (replyValidationError) setReplyValidationError(null);
                      }}
                      disabled={submittingReply}
                      required
                    />
                  </div>
                  <DialogFooter className="gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setReplyValidationError(null);
                        setSelectedMsg(null);
                      }}
                      disabled={submittingReply}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={submittingReply || !replyText.trim()}>
                      {submittingReply ? "Saving..." : "Record Reply & Resolve"}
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
