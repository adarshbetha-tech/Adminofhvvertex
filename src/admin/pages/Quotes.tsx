import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  FileText,
  Building2,
  MapPin,
  Paperclip,
  RefreshCw,
  Clock,
  Send,
  CheckCircle2,
  IndianRupee,
  Download,
  Zap,
  AlertCircle,
} from "lucide-react";
import {
  getAdminQuotes,
  updateAdminQuote,
  convertAdminQuoteToOrder,
  getAdminQuoteMetrics,
  getAdminQuoteHistory,
  getAdminQuoteAttachments,
  getAdminQuoteAttachmentById,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const STATUS_OPTIONS = [
  { value: "all", label: "All Statuses" },
  { value: "NEW", label: "New (Unprocessed)" },
  { value: "UNDER_REVIEW", label: "Under Review" },
  { value: "QUOTATION_SENT", label: "Quotation Sent" },
  { value: "ACCEPTED", label: "Accepted by Customer" },
  { value: "CONVERTED_TO_ORDER", label: "Converted to Order" },
  { value: "REJECTED", label: "Rejected" },
  { value: "CLOSED", label: "Closed" },
  { value: "EXPIRED", label: "Expired" },
];

export interface AdminQuotesProps {
  initialStatusFilter?: string;
}

export default function AdminQuotes({ initialStatusFilter }: AdminQuotesProps = {}) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<any[]>([]);
  const [pagination, setPagination] = useState({
    totalItems: 0,
    page: 1,
    limit: 10,
    totalPages: 1,
  });

  // Metrics
  const [metrics, setMetrics] = useState<{
    totalInquiries: number;
    newInquiries: number;
    underReview: number;
    quotationsSent: number;
    accepted: number;
    rejected: number;
    closed: number;
    totalQuotedValue: number;
  } | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState(() => initialStatusFilter || "all");
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    if (initialStatusFilter) {
      setStatusFilter(initialStatusFilter);
    }
  }, [initialStatusFilter]);

  // Inspect Modal State
  const [inspectingQuote, setInspectingQuote] = useState<any>(null);
  const [activeModalTab, setActiveModalTab] = useState<"builder" | "details" | "history">(
    "builder",
  );
  const [editStatus, setEditStatus] = useState("UNDER_REVIEW");
  const [editUnitPrice, setEditUnitPrice] = useState("");
  const [editQuantity, setEditQuantity] = useState("1");
  const [editShippingFee, setEditShippingFee] = useState("0");
  const [editTaxAmount, setEditTaxAmount] = useState("0");
  const [editValidityDate, setEditValidityDate] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [historyList, setHistoryList] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [storedAttachments, setStoredAttachments] = useState<any[]>([]);
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{ type: string; message: string } | null>(
    null,
  );

  const loadQuotes = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);

        const [res, metricsRes, attachmentsRes] = await Promise.all([
          getAdminQuotes({
            status: statusFilter !== "all" ? statusFilter : "",
            search: searchQuery.trim(),
            page: pagination.page,
            limit: pagination.limit,
          }),
          getAdminQuoteMetrics(),
          getAdminQuoteAttachments(),
        ]);

        if (res && res.quotes) {
          setQuotes(res.quotes);
          if (res.pagination) {
            setPagination(res.pagination);
          }
        }
        if (metricsRes && metricsRes.metrics) {
          setMetrics(metricsRes.metrics);
        }
        if (attachmentsRes && attachmentsRes.success && Array.isArray(attachmentsRes.attachments)) {
          setStoredAttachments(attachmentsRes.attachments);
        }
      } catch (err: any) {
        setError((err as any)?.message || "Failed to load commercial quote requests.");
        setQuotes([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [statusFilter, searchQuery, pagination.page, pagination.limit],
  );

  useEffect(() => {
    loadQuotes();
  }, [loadQuotes]);

  // Load quote history
  const loadHistory = useCallback(async (quoteId: string) => {
    setLoadingHistory(true);
    try {
      const res = await getAdminQuoteHistory(quoteId);
      if (res && res.success && Array.isArray(res.history)) {
        setHistoryList(res.history);
      } else {
        setHistoryList([]);
      }
    } catch {
      setHistoryList([]);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  // Modal open & close
  const handleOpenQuote = (quote: any) => {
    setInspectingQuote(quote);
    setActiveModalTab("builder");
    setEditStatus(quote.status || "NEW");
    setEditUnitPrice(
      quote.quotedPrice !== null && quote.quotedPrice !== undefined
        ? String(quote.quotedPrice)
        : quote.quotedAmount !== null && quote.quotedAmount !== undefined
          ? String(quote.quotedAmount)
          : "",
    );
    setEditQuantity(String(quote.quotedQuantity || quote.quantity || 1));
    setEditShippingFee(String(quote.shippingFee ?? 0));
    setEditTaxAmount(String(quote.taxAmount ?? 0));

    // Default validity date: 15 days from today if not set
    if (quote.validityDate) {
      const d = new Date(quote.validityDate);
      if (!isNaN(d.getTime())) {
        setEditValidityDate(d.toISOString().slice(0, 10));
      } else {
        setEditValidityDate("");
      }
    } else {
      const d = new Date();
      d.setDate(d.getDate() + 15);
      setEditValidityDate(d.toISOString().slice(0, 10));
    }

    setEditNotes(quote.adminNotes || "");
    setUpdateFeedback(null);
    loadHistory(quote.id);
    if (storedAttachments.length === 0) {
      getAdminQuoteAttachments()
        .then((res) => {
          if (res?.success && Array.isArray(res.attachments)) {
            setStoredAttachments(res.attachments);
          }
        })
        .catch(() => {});
    }
  };

  const handleDownloadStoredAttachment = async (att: any) => {
    if (!att) return;
    const triggerDownload = (href: string, fileName: string) => {
      const link = document.createElement("a");
      link.href = href;
      link.download = fileName || "rfq-attachment";
      link.rel = "noopener noreferrer";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    };

    if (att.fileUrl) {
      triggerDownload(att.fileUrl, att.fileName || "rfq-attachment");
      return;
    }

    if (!att.id) return;
    setDownloadingAttachmentId(att.id);
    try {
      const res = await getAdminQuoteAttachmentById(att.id);
      if (res?.success && res.attachment?.dataUrl) {
        triggerDownload(res.attachment.dataUrl, res.attachment.fileName || att.fileName || att.id);
      } else {
        toast.error("Attachment could not be loaded.");
      }
    } catch {
      toast.error("Failed to download attachment.");
    } finally {
      setDownloadingAttachmentId(null);
    }
  };

  const handleCloseModal = () => {
    setInspectingQuote(null);
    setUpdateFeedback(null);
  };

  // Auto calculate 18% GST helper
  const handleAutoCalcTax = () => {
    const up = Number(editUnitPrice) || 0;
    const qty = Number(editQuantity) || 1;
    const sub = up * qty;
    const gst = Math.round(sub * 0.18 * 100) / 100;
    setEditTaxAmount(String(gst));
  };

  // Convert Quote to Order
  const handleConvertToOrder = async () => {
    if (!inspectingQuote || updating) return;
    try {
      setUpdating(true);
      const res = await convertAdminQuoteToOrder(inspectingQuote.id);
      if (res && res.success) {
        toast.success(
          res.message || `Quotation successfully converted to Order #${res.orderNumber}!`,
        );
        setUpdateFeedback({
          type: "success",
          message: res.message || `Quotation converted to Customer Order #${res.orderNumber}.`,
        });
        loadQuotes(true);
      } else {
        const errMsg = res?.error || "Failed to convert quote to order.";
        toast.error(errMsg);
        setUpdateFeedback({ type: "error", message: errMsg });
      }
    } catch (err: any) {
      const errMsg = err?.message || "Failed to convert quote.";
      toast.error(errMsg);
      setUpdateFeedback({ type: "error", message: errMsg });
    } finally {
      setUpdating(false);
    }
  };

  // Save Quotation update (either status update or official quotation sent)
  const handleSaveQuotation = async (shouldSendEmail = false) => {
    if (!inspectingQuote || updating) return;

    try {
      setUpdating(true);
      setUpdateFeedback(null);

      const unitPrice = editUnitPrice !== "" ? Number(editUnitPrice) : undefined;
      const quantity =
        editQuantity !== "" ? Number(editQuantity) : Number(inspectingQuote.quantity || 1);
      const shipping = Number(editShippingFee) || 0;
      const tax = Number(editTaxAmount) || 0;

      const targetStatus = shouldSendEmail ? "QUOTATION_SENT" : editStatus;

      const payload: any = {
        status: targetStatus,
        quotedPrice: unitPrice,
        quotedQuantity: quantity,
        shippingFee: shipping,
        taxAmount: tax,
        validityDate: editValidityDate || undefined,
        adminNotes: editNotes.trim() || undefined,
      };

      const res = await updateAdminQuote(inspectingQuote.id, payload);
      const updatedQuote = res.quote || { ...inspectingQuote, ...payload };

      setInspectingQuote(updatedQuote);
      setEditStatus(updatedQuote.status);
      const msg = shouldSendEmail
        ? "Official quotation emailed to customer and revision saved."
        : "Quote request details and status updated successfully.";

      setUpdateFeedback({ type: "success", message: msg });
      toast.success(msg);

      // Refresh list & history
      setQuotes((prev) =>
        prev.map((q) => (q.id === updatedQuote.id ? { ...q, ...updatedQuote } : q)),
      );
      loadHistory(updatedQuote.id);
    } catch (err: any) {
      const errMsg = (err as any)?.message || "Failed to update quote request.";
      setUpdateFeedback({ type: "error", message: errMsg });
      toast.error(errMsg);
    } finally {
      setUpdating(false);
    }
  };

  // Calculated Total in modal
  const calcUnitPrice = Number(editUnitPrice) || 0;
  const calcQty = Number(editQuantity) || 1;
  const calcShipping = Number(editShippingFee) || 0;
  const calcTax = Number(editTaxAmount) || 0;
  const calcSubtotal = calcUnitPrice * calcQty;
  const calcGrandTotal = calcSubtotal + calcShipping + calcTax;

  // KPI card metrics
  const totalCount = Number(metrics?.totalInquiries ?? pagination.totalItems ?? quotes.length) || 0;
  const pendingCount =
    metrics !== null
      ? Number(metrics.newInquiries || 0) + Number(metrics.underReview || 0)
      : quotes.filter(
          (q) => q.status === "NEW" || q.status === "PENDING" || q.status === "UNDER_REVIEW",
        ).length;
  const quotedCount =
    metrics !== null
      ? Number(metrics.quotationsSent ?? 0)
      : quotes.filter((q) => q.status === "QUOTATION_SENT" || q.status === "QUOTED").length;
  const acceptedCount =
    metrics !== null
      ? Number(metrics.accepted ?? 0)
      : quotes.filter((q) => q.status === "ACCEPTED" || q.status === "CONVERTED_TO_ORDER").length;
  const totalQuotedValue =
    Number(
      metrics?.totalQuotedValue ??
        quotes.reduce((acc, q) => acc + (Number(q.quotedAmount ?? q.quotedPrice) || 0), 0),
    ) || 0;

  const hasActiveFilters = Boolean(searchQuery || statusFilter !== "all");

  const clearAllFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setPagination((prev) => ({ ...prev, page: 1 }));
  };

  const columns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "rfqNumber",
        header: "RFQ Reference",
        cell: ({ row }) => {
          const quote = row.original;
          const refNumber =
            quote.rfqNumber ||
            (quote.id.startsWith("rfq-")
              ? quote.id.toUpperCase()
              : `RFQ-${quote.id.slice(0, 8).toUpperCase()}`);
          return (
            <div className="space-y-1">
              <div className="font-mono text-xs font-semibold text-foreground">{refNumber}</div>
              <div className="text-xs text-muted-foreground">
                {quote.createdAt ? new Date(quote.createdAt).toLocaleDateString("en-IN") : "—"}
              </div>
              {quote.attachments &&
                Array.isArray(quote.attachments) &&
                quote.attachments.length > 0 && (
                  <Badge variant="secondary" className="gap-1 text-[11px] font-medium">
                    <Paperclip className="h-3 w-3" aria-hidden="true" />
                    {quote.attachments.length} file{quote.attachments.length > 1 ? "s" : ""}
                  </Badge>
                )}
            </div>
          );
        },
      },
      {
        id: "customer",
        header: "Customer & Company",
        cell: ({ row }) => {
          const quote = row.original;
          return (
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">
                {quote.contactPerson || quote.contactName || "Customer Lead"}
              </div>
              <div className="text-xs text-muted-foreground">{quote.email}</div>
              {quote.phone && <div className="text-xs text-muted-foreground">{quote.phone}</div>}
              {quote.companyName && (
                <div className="flex items-center gap-1 pt-0.5 text-xs font-medium text-primary">
                  <Building2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{quote.companyName}</span>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "product",
        header: "Product & Quantity",
        cell: ({ row }) => {
          const quote = row.original;
          return (
            <div className="max-w-[260px] space-y-0.5">
              <div className="font-medium text-foreground">
                {quote.productName || quote.productDetails || "Product Requirement"}
              </div>
              <div className="text-xs text-muted-foreground">
                Requested:{" "}
                <span className="font-semibold text-foreground">
                  {Number(quote.quantity).toLocaleString("en-IN")} units
                </span>
              </div>
              {quote.deliveryLocation && (
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{quote.deliveryLocation}</span>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "quotedBreakdown",
        header: "Quoted Breakdown",
        cell: ({ row }) => {
          const quote = row.original;
          const hasQuote =
            (quote.quotedAmount !== null && quote.quotedAmount !== undefined) ||
            (quote.quotedPrice !== null && quote.quotedPrice !== undefined);
          if (!hasQuote) {
            return <span className="text-xs italic text-muted-foreground">Pending Quotation</span>;
          }
          return (
            <div className="space-y-0.5 tabular-nums">
              <div className="font-semibold text-primary">
                ₹
                {Number(
                  quote.quotedAmount ??
                    Number(quote.quotedPrice) * Number(quote.quotedQuantity || quote.quantity),
                ).toLocaleString("en-IN")}
              </div>
              <div className="text-xs text-muted-foreground">
                @ ₹{Number(quote.quotedPrice).toLocaleString("en-IN")} / unit
              </div>
            </div>
          );
        },
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const quote = row.original;
          return (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenQuote(quote)}
                aria-label={`Inspect quote for ${quote.contactPerson || quote.contactName || "Customer"}`}
              >
                Inspect &amp; Quote
              </Button>
            </div>
          );
        },
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Commercial RFQs & Quotes"
        description="Review custom customer inquiries, build quotations, send proposals, and convert accepted quotes to orders."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => loadQuotes(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            {refreshing ? "Refreshing..." : "Refresh RFQs"}
          </Button>
        }
      />

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Total Inquiries"
          value={totalCount.toLocaleString("en-IN")}
          hint="All registered RFQ submissions"
          icon={FileText}
          loading={loading && !quotes.length}
        />
        <StatCard
          label="New / Under Review"
          value={pendingCount.toLocaleString("en-IN")}
          hint="Awaiting pricing action"
          icon={Clock}
          loading={loading && !quotes.length}
        />
        <StatCard
          label="Quotations Dispatched"
          value={quotedCount.toLocaleString("en-IN")}
          hint="Proposals sent via email"
          icon={Send}
          loading={loading && !quotes.length}
        />
        <StatCard
          label="Accepted Quotes"
          value={acceptedCount.toLocaleString("en-IN")}
          hint="Approved for order creation"
          icon={CheckCircle2}
          changeTone="positive"
          loading={loading && !quotes.length}
        />
        <StatCard
          label="Quoted Pipeline Value"
          value={`₹${totalQuotedValue.toLocaleString("en-IN")}`}
          hint="Active quoted volume"
          icon={IndianRupee}
          loading={loading && !quotes.length}
        />
      </div>

      {/* Filter Toolbar */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setPagination((prev) => ({ ...prev, page: 1 }));
        }}
        searchPlaceholder="Search by contact, email, company, product, or RFQ#..."
        searchLabel="Search quote inquiries"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={clearAllFilters}
        filters={
          <div className="w-full sm:w-[220px]">
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPagination((prev) => ({ ...prev, page: 1 }));
              }}
              aria-label="Filter quotes by status"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        }
      />

      {/* Error Alert */}
      {error && (
        <ErrorState
          title="Could not load quote requests"
          message={error}
          onRetry={() => loadQuotes(true)}
        />
      )}

      {/* Quotes Table */}
      <DataTable
        columns={columns}
        data={quotes}
        loading={loading}
        skeletonRows={5}
        ariaLabel="Commercial Quotes Table"
        emptyTitle="No RFQs Found"
        emptyDescription={
          hasActiveFilters
            ? "No RFQs match your search and filter criteria."
            : "No customer RFQs have been submitted yet."
        }
        onClearFilters={hasActiveFilters ? clearAllFilters : undefined}
        getRowId={(row) => row.id}
        pagination={{
          page: pagination.page,
          limit: pagination.limit,
          totalItems: pagination.totalItems,
          totalPages:
            pagination.totalPages || Math.ceil((pagination.totalItems || 1) / pagination.limit),
        }}
        pageSizeOptions={[10, 25, 50]}
        onPageChange={(page) => setPagination((prev) => ({ ...prev, page }))}
        onPageSizeChange={(limit) => setPagination((prev) => ({ ...prev, limit, page: 1 }))}
      />

      {/* Inspect & Quotation Builder Dialog */}
      <Dialog open={Boolean(inspectingQuote)} onOpenChange={(open) => !open && handleCloseModal()}>
        <DialogContent
          className="max-h-[90vh] max-w-3xl overflow-y-auto"
          showCloseButton={false}
          aria-labelledby="quote-inspect-modal-title"
        >
          {inspectingQuote && (
            <>
              <DialogHeader className="flex flex-row items-start justify-between gap-4 border-b border-border pb-4">
                <div className="space-y-1">
                  <Badge variant="outline" className="text-[11px] font-medium">
                    Quote Builder
                  </Badge>
                  <DialogTitle id="quote-inspect-modal-title" className="text-lg font-semibold">
                    Inquiry: {inspectingQuote.rfqNumber || inspectingQuote.id}
                  </DialogTitle>
                  <DialogDescription className="text-xs">
                    Prepare pricing, review customer attachments, or check revision history.
                  </DialogDescription>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleCloseModal}
                  aria-label="Close quote modal"
                >
                  Close
                </Button>
              </DialogHeader>

              {updateFeedback && (
                <div
                  role="alert"
                  className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                    updateFeedback.type === "success"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-destructive/30 bg-destructive/10 text-destructive"
                  }`}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{updateFeedback.message}</span>
                </div>
              )}

              <Tabs
                value={activeModalTab}
                onValueChange={(v) => setActiveModalTab(v as "builder" | "details" | "history")}
                className="w-full"
              >
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="builder">Quotation Builder</TabsTrigger>
                  <TabsTrigger value="details">
                    Customer Specs &amp; Files{" "}
                    {inspectingQuote.attachments?.length
                      ? `(${inspectingQuote.attachments.length})`
                      : ""}
                  </TabsTrigger>
                  <TabsTrigger value="history">
                    Quotation History ({historyList.length})
                  </TabsTrigger>
                </TabsList>

                {/* TAB 1: Quotation Builder */}
                <TabsContent value="builder" className="mt-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Customer &amp; Product
                      </div>
                      <div className="text-sm font-semibold text-foreground">
                        {inspectingQuote.contactPerson || inspectingQuote.contactName} (
                        {inspectingQuote.email})
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Item:{" "}
                        <strong className="text-foreground">{inspectingQuote.productName}</strong> ·
                        Requested:{" "}
                        <strong className="text-foreground">
                          {inspectingQuote.quantity} units
                        </strong>
                      </div>
                    </div>
                    <StatusBadge status={inspectingQuote.status} />
                  </div>

                  <div className="grid gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="quote-unit-price">Unit Price (₹) *</Label>
                      <Input
                        id="quote-unit-price"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="e.g. 125.50"
                        value={editUnitPrice}
                        onChange={(e) => setEditUnitPrice(e.target.value)}
                        required
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="quote-qty">Quoted Quantity (units) *</Label>
                      <Input
                        id="quote-qty"
                        type="number"
                        min="1"
                        step="1"
                        value={editQuantity}
                        onChange={(e) => setEditQuantity(e.target.value)}
                        required
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="quote-shipping">Shipping / Delivery Fee (₹)</Label>
                      <Input
                        id="quote-shipping"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={editShippingFee}
                        onChange={(e) => setEditShippingFee(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="quote-tax">Taxes (GST in ₹)</Label>
                        <button
                          type="button"
                          onClick={handleAutoCalcTax}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          + Auto 18% GST
                        </button>
                      </div>
                      <Input
                        id="quote-tax"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={editTaxAmount}
                        onChange={(e) => setEditTaxAmount(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="quote-validity">Quotation Validity Date</Label>
                      <Input
                        id="quote-validity"
                        type="date"
                        value={editValidityDate}
                        onChange={(e) => setEditValidityDate(e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="quote-status-select">Workflow Status</Label>
                      <Select value={editStatus} onValueChange={setEditStatus}>
                        <SelectTrigger id="quote-status-select">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="NEW">NEW (Unprocessed)</SelectItem>
                          <SelectItem value="UNDER_REVIEW">UNDER_REVIEW</SelectItem>
                          <SelectItem value="QUOTATION_SENT">QUOTATION_SENT</SelectItem>
                          <SelectItem value="ACCEPTED">ACCEPTED (Customer approved)</SelectItem>
                          <SelectItem value="REJECTED">REJECTED</SelectItem>
                          <SelectItem value="CLOSED">CLOSED</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="quote-admin-notes">
                        Commercial Terms &amp; Admin Remarks (Dispatched in email)
                      </Label>
                      <Textarea
                        id="quote-admin-notes"
                        rows={3}
                        placeholder="e.g. Price valid for 15 days. Delivery dispatch within 3 business days of PO receipt. Payment 100% advance."
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                      />
                    </div>
                  </div>

                  {/* Calculation Summary */}
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
                    <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                      Quotation Summary
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                      <div>
                        <span className="text-xs text-muted-foreground">Subtotal</span>
                        <div className="font-semibold tabular-nums text-foreground">
                          ₹{calcSubtotal.toLocaleString("en-IN")}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs text-muted-foreground">Shipping Fee</span>
                        <div className="font-semibold tabular-nums text-foreground">
                          ₹{calcShipping.toLocaleString("en-IN")}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs text-muted-foreground">Taxes (GST)</span>
                        <div className="font-semibold tabular-nums text-foreground">
                          ₹{calcTax.toLocaleString("en-IN")}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          Total Quotation
                        </span>
                        <div className="text-base font-bold tabular-nums text-primary">
                          ₹{calcGrandTotal.toLocaleString("en-IN")}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div>
                      {(inspectingQuote.status === "ACCEPTED" || editStatus === "ACCEPTED") && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleConvertToOrder}
                          disabled={updating}
                          className="border-primary text-primary hover:bg-primary/10"
                        >
                          <Zap className="mr-1.5 h-4 w-4" aria-hidden="true" />
                          Convert Quotation to Customer Order
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => handleSaveQuotation(false)}
                        disabled={updating}
                      >
                        {updating ? "Saving..." : "Save Status / Draft"}
                      </Button>
                      <Button
                        type="button"
                        onClick={() => handleSaveQuotation(true)}
                        disabled={updating || !editUnitPrice || Number(editUnitPrice) <= 0}
                        title="Dispatches official proposal email to customer with complete quotation details"
                      >
                        <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        {updating ? "Sending..." : "Send Official Quotation (Email)"}
                      </Button>
                    </div>
                  </div>
                </TabsContent>

                {/* TAB 2: Customer Specs & Attachments */}
                <TabsContent value="details" className="mt-4 space-y-4">
                  <div className="rounded-lg border border-border bg-muted/40 p-4">
                    <h4 className="mb-3 text-sm font-semibold text-foreground">
                      Customer &amp; Commercial Entity
                    </h4>
                    <div className="grid gap-3 text-sm sm:grid-cols-2">
                      <div>
                        <span className="text-xs text-muted-foreground">Contact Name</span>
                        <div className="font-medium text-foreground">
                          {inspectingQuote.contactPerson || inspectingQuote.contactName}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs text-muted-foreground">Email</span>
                        <div className="font-medium text-foreground">{inspectingQuote.email}</div>
                      </div>
                      <div>
                        <span className="text-xs text-muted-foreground">Phone Number</span>
                        <div className="font-medium text-foreground">
                          {inspectingQuote.phone || "—"}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs text-muted-foreground">Company</span>
                        <div className="font-medium text-foreground">
                          {inspectingQuote.companyName || "Independent"}
                        </div>
                      </div>
                      {inspectingQuote.deliveryLocation && (
                        <div className="sm:col-span-2">
                          <span className="text-xs text-muted-foreground">
                            Delivery Destination
                          </span>
                          <div className="mt-0.5 flex items-center gap-1.5 font-medium text-foreground">
                            <MapPin
                              className="h-3.5 w-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span>{inspectingQuote.deliveryLocation}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-muted/40 p-4">
                    <h4 className="mb-3 text-sm font-semibold text-foreground">
                      Technical Requirements &amp; Notes
                    </h4>
                    {inspectingQuote.technicalSpecs ? (
                      <div className="whitespace-pre-wrap rounded-md border border-border bg-card p-3 text-sm text-foreground">
                        {inspectingQuote.technicalSpecs}
                      </div>
                    ) : (
                      <p className="text-sm italic text-muted-foreground">
                        No technical specifications provided by customer.
                      </p>
                    )}

                    {(inspectingQuote.notes || inspectingQuote.message) && (
                      <div className="mt-3 space-y-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          Additional Inquiry Notes
                        </span>
                        <div className="rounded-md border border-border bg-card p-3 text-sm text-foreground">
                          {inspectingQuote.notes || inspectingQuote.message}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-border bg-muted/40 p-4">
                    <h4 className="mb-3 text-sm font-semibold text-foreground">
                      Customer File Attachments (Drawings, Specs, PDFs)
                    </h4>
                    {inspectingQuote.attachments &&
                    Array.isArray(inspectingQuote.attachments) &&
                    inspectingQuote.attachments.length > 0 ? (
                      <div className="space-y-2">
                        {inspectingQuote.attachments.map((att: any, idx: number) => (
                          <div
                            key={idx}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card px-3.5 py-2.5"
                          >
                            <div className="flex items-center gap-2.5">
                              <FileText
                                className="h-5 w-5 text-muted-foreground"
                                aria-hidden="true"
                              />
                              <div>
                                <div className="text-sm font-medium text-foreground">
                                  {att.fileName || `Attachment-${idx + 1}`}
                                </div>
                                {att.fileSize && (
                                  <div className="text-xs text-muted-foreground">
                                    {(att.fileSize / 1024).toFixed(1)} KB ·{" "}
                                    {att.fileType || "Document"}
                                  </div>
                                )}
                              </div>
                            </div>
                            {att.fileUrl ? (
                              <Button asChild variant="outline" size="sm">
                                <a href={att.fileUrl} target="_blank" rel="noopener noreferrer">
                                  <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                  Download / View
                                </a>
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={downloadingAttachmentId === att.id}
                                onClick={() => handleDownloadStoredAttachment(att)}
                              >
                                <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                {downloadingAttachmentId === att.id
                                  ? "Loading..."
                                  : "Download / View"}
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm italic text-muted-foreground">
                        No files or drawings attached with this request.
                      </p>
                    )}

                    {(() => {
                      const linkedIds = new Set(
                        (inspectingQuote.attachments || [])
                          .map((a: any) => String(a?.id || "").trim())
                          .filter(Boolean),
                      );
                      const linkedNames = new Set(
                        (inspectingQuote.attachments || [])
                          .map((a: any) => String(a?.fileName || "").trim())
                          .filter(Boolean),
                      );
                      const scopedStoredAttachments = storedAttachments.filter(
                        (att: any) =>
                          linkedIds.has(String(att.id || "")) ||
                          (linkedIds.size === 0 && linkedNames.has(String(att.fileName || ""))),
                      );
                      if (scopedStoredAttachments.length === 0) return null;
                      return (
                        <div className="mt-4 border-t border-border pt-3">
                          <h5 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Uploaded RFQ Files (Database Repository)
                          </h5>
                          <div className="space-y-2">
                            {scopedStoredAttachments.map((att: any) => (
                              <div
                                key={att.id}
                                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card px-3.5 py-2"
                              >
                                <div className="flex items-center gap-2.5">
                                  <FileText
                                    className="h-4 w-4 text-muted-foreground"
                                    aria-hidden="true"
                                  />
                                  <div>
                                    <div className="text-sm font-medium text-foreground">
                                      {att.fileName || att.id}
                                    </div>
                                    <div className="text-xs text-muted-foreground">
                                      {att.fileSize
                                        ? `${(att.fileSize / 1024).toFixed(1)} KB · `
                                        : ""}
                                      {att.fileType || "Document"}
                                    </div>
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={downloadingAttachmentId === att.id}
                                  onClick={() => handleDownloadStoredAttachment(att)}
                                >
                                  <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                  {downloadingAttachmentId === att.id
                                    ? "Loading..."
                                    : "Download / View"}
                                </Button>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </TabsContent>

                {/* TAB 3: Quotation Revision History */}
                <TabsContent value="history" className="mt-4 space-y-3">
                  <h4 className="text-sm font-semibold text-foreground">
                    Quotation Revision History &amp; Customer Responses
                  </h4>
                  {loadingHistory ? (
                    <p className="text-sm text-muted-foreground">Loading revision history...</p>
                  ) : historyList.length === 0 ? (
                    <div className="rounded-lg border border-border bg-muted/40 p-6 text-center">
                      <p className="text-sm text-muted-foreground">
                        No quotation revisions recorded yet for this RFQ.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {historyList.map((item: any, idx: number) => (
                        <div
                          key={item.id || idx}
                          className="rounded-lg border border-border bg-card p-3.5"
                        >
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs font-semibold text-primary">
                              Revision #{historyList.length - idx} ·{" "}
                              {new Date(item.createdAt).toLocaleString("en-IN")}
                            </div>
                            {item.customerResponse && (
                              <StatusBadge status={item.customerResponse} />
                            )}
                          </div>

                          <div className="mb-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                            <div>
                              <span className="text-muted-foreground">Unit Price</span>
                              <div className="font-semibold tabular-nums text-foreground">
                                ₹{Number(item.quotedPrice).toLocaleString("en-IN")}
                              </div>
                            </div>
                            <div>
                              <span className="text-muted-foreground">Quantity</span>
                              <div className="font-semibold tabular-nums text-foreground">
                                {item.quotedQuantity || 1} units
                              </div>
                            </div>
                            <div>
                              <span className="text-muted-foreground">Shipping + Tax</span>
                              <div className="font-semibold tabular-nums text-foreground">
                                ₹
                                {(
                                  Number(item.shippingFee || 0) + Number(item.taxAmount || 0)
                                ).toLocaleString("en-IN")}
                              </div>
                            </div>
                            <div>
                              <span className="font-semibold text-primary">Total</span>
                              <div className="font-bold tabular-nums text-primary">
                                ₹{Number(item.totalAmount).toLocaleString("en-IN")}
                              </div>
                            </div>
                          </div>

                          {item.adminNotes && (
                            <div className="rounded bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground">
                              <strong className="text-foreground">Terms/Notes:</strong>{" "}
                              {item.adminNotes}
                            </div>
                          )}

                          {item.responseNotes && (
                            <div className="mt-1.5 text-xs text-primary">
                              <strong>Customer Remarks:</strong> {item.responseNotes}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
