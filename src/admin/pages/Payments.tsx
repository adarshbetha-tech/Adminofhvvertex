import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  Info,
  Package,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  User,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  DataTable,
  FilterBar,
  PageHeader,
  StatCard,
  StatusBadge,
  type AdminColumnDef,
} from "../components/ui";
import { useToast } from "../context/ToastContext";
import {
  getAdminPayments,
  reconcileAdminPayment,
  getAdminPaymentConfig,
  updateAdminPaymentConfig,
  removeAdminPaymentQr,
} from "../services/adminApi";
import { formatINR } from "../utils/formatters";

interface AdminPaymentsProps {
  onNavigateOrders?: ((filter?: string) => void) | undefined;
}

export default function AdminPayments({
  onNavigateOrders: _onNavigateOrders,
}: AdminPaymentsProps) {
  const toast = useToast();
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentsData, setPaymentsData] = useState<any>(null);

  // Filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [methodFilter, setMethodFilter] = useState("all");
  const [environmentFilter, setEnvironmentFilter] = useState("all");
  const [dateRangeFilter, setDateRangeFilter] = useState("all");

  // Sheet inspection & reconciliation state
  const [selectedPayment, setSelectedPayment] = useState<any>(null);
  const [reconcileAction, setReconcileAction] = useState(
    "VERIFY_OFFLINE_SETTLEMENT",
  );
  const [reconcileNotes, setReconcileNotes] = useState("");
  const [settlementRefInput, setSettlementRefInput] = useState("");
  const [confirmedCheckbox, setConfirmedCheckbox] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    type: string;
    message: string;
  } | null>(null);

  // UPI & QR Configuration Dialog state
  const [isUpiConfigOpen, setIsUpiConfigOpen] = useState(false);
  const [upiConfigLoading, setUpiConfigLoading] = useState(false);
  const [upiConfigSaving, setUpiConfigSaving] = useState(false);
  const [upiConfigFeedback, setUpiConfigFeedback] = useState<{
    type: string;
    message: string;
  } | null>(null);
  const [merchantUpiInput, setMerchantUpiInput] = useState(
    "billing.vertex@icici",
  );
  const [merchantNameInput, setMerchantNameInput] = useState(
    "VERTEX Industrial E-Commerce",
  );
  const [upiEnabledInput, setUpiEnabledInput] = useState(true);
  const [qrModeInput, setQrModeInput] = useState("DYNAMIC");
  const [instructionsInput, setInstructionsInput] = useState("");
  const [staticQrPreview, setStaticQrPreview] = useState<any>(null);
  const [staticQrFile, setStaticQrFile] = useState<any>(null);
  const [removingQr, setRemovingQr] = useState(false);

  const loadPayments = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);
        const res = await getAdminPayments({
          paymentStatus: statusFilter !== "all" ? statusFilter : "",
          paymentMethod: methodFilter !== "all" ? methodFilter : "",
          environment: environmentFilter !== "all" ? environmentFilter : "",
          search: searchQuery.trim(),
          dateRange: dateRangeFilter,
          page: currentPage,
          limit: pageSize,
        });
        setPaymentsData(res);
      } catch (err: any) {
        setError(
          (err as any)?.message || "Failed to load payment transactions.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      statusFilter,
      methodFilter,
      environmentFilter,
      searchQuery,
      dateRangeFilter,
      currentPage,
      pageSize,
    ],
  );

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const handleClearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setMethodFilter("all");
    setEnvironmentFilter("all");
    setDateRangeFilter("all");
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    statusFilter !== "all" ||
    methodFilter !== "all" ||
    environmentFilter !== "all" ||
    dateRangeFilter !== "all";

  const handleOpenPayment = useCallback((payment: any) => {
    setSelectedPayment(payment);
    setActionFeedback(null);
    setReconcileNotes("");
    setSettlementRefInput(payment.paymentId || "");
    setConfirmedCheckbox(false);
    if (payment.paymentStatus === "FAILED") {
      setReconcileAction("FLAG_UNRESOLVED");
    } else {
      setReconcileAction("VERIFY_OFFLINE_SETTLEMENT");
    }
  }, []);

  const handleCloseModal = () => {
    setSelectedPayment(null);
    setActionFeedback(null);
  };

  const handleExecuteReconcile = async (e: any) => {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    if (!selectedPayment || reconciling) return;

    if (!confirmedCheckbox) {
      setActionFeedback({
        type: "error",
        message:
          "You must check the confirmation box before executing this financial action.",
      });
      return;
    }

    if (!reconcileNotes.trim() || reconcileNotes.trim().length < 3) {
      setActionFeedback({
        type: "error",
        message:
          "Please enter detailed resolution notes (at least 3 characters).",
      });
      return;
    }

    try {
      setReconciling(true);
      setActionFeedback(null);

      const payload = {
        action: reconcileAction,
        notes: reconcileNotes.trim(),
        settlementReference: settlementRefInput.trim() || null,
        confirmed: true,
      };

      const res = await reconcileAdminPayment(
        selectedPayment.orderId || selectedPayment.id,
        payload,
      );

      setActionFeedback({
        type: "success",
        message:
          res.message ||
          "Payment reconciliation recorded successfully in audit log.",
      });
      toast.success(
        res.message || "Payment reconciliation recorded successfully.",
      );

      loadPayments(true);
    } catch (err: any) {
      setActionFeedback({
        type: "error",
        message:
          (err as any)?.message || "Failed to execute payment resolution.",
      });
      toast.error(
        (err as any)?.message || "Failed to execute payment resolution.",
      );
    } finally {
      setReconciling(false);
    }
  };

  const handleOpenUpiConfig = async () => {
    setIsUpiConfigOpen(true);
    setUpiConfigFeedback(null);
    setStaticQrFile(null);
    try {
      setUpiConfigLoading(true);
      const res = await getAdminPaymentConfig();
      if (res && res.config) {
        setMerchantUpiInput(res.config.merchantUpiId || "billing.vertex@icici");
        setMerchantNameInput(
          res.config.merchantName || "VERTEX Industrial E-Commerce",
        );
        setUpiEnabledInput(res.config.upiEnabled !== false);
        setQrModeInput(res.config.qrMode || "DYNAMIC");
        setInstructionsInput(res.config.instructions || "");
        setStaticQrPreview(res.config.staticQrImageUrl || null);
      }
    } catch (err: any) {
      setUpiConfigFeedback({
        type: "error",
        message: err?.message || "Failed to load UPI payment configuration from database.",
      });
    } finally {
      setUpiConfigLoading(false);
    }
  };

  const handleCloseUpiConfig = () => {
    setIsUpiConfigOpen(false);
    setUpiConfigFeedback(null);
    setStaticQrFile(null);
  };

  const handleQrFileSelected = (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (
      !["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(
        file.type,
      )
    ) {
      setUpiConfigFeedback({
        type: "error",
        message:
          "Invalid file format. Only PNG, JPEG, and WebP images are permitted for QR codes.",
      });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setUpiConfigFeedback({
        type: "error",
        message:
          "Image file size exceeds 5MB limit. Please upload a smaller QR code image.",
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      setStaticQrPreview(dataUrl);
      setStaticQrFile({
        fileName: file.name,
        fileData: dataUrl,
        fileType: file.type,
        fileSize: file.size,
      });
      setUpiConfigFeedback(null);
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveQrCode = async () => {
    try {
      setRemovingQr(true);
      setUpiConfigFeedback(null);
      await removeAdminPaymentQr();
      setStaticQrPreview(null);
      setStaticQrFile(null);
      setQrModeInput("DYNAMIC");
      setUpiConfigFeedback({
        type: "success",
        message:
          "Static QR code image removed. Checkout will use dynamic UPI QR generation.",
      });
      toast.info(
        "Static QR code image removed. Checkout will use dynamic UPI QR generation.",
      );
      loadPayments(true);
    } catch (err: any) {
      setUpiConfigFeedback({
        type: "error",
        message:
          (err as any)?.message || "Failed to remove static QR code image.",
      });
      toast.error(
        (err as any)?.message || "Failed to remove static QR code image.",
      );
    } finally {
      setRemovingQr(false);
    }
  };

  const handleSaveUpiConfig = async (e?: any) => {
    if (e && typeof e.preventDefault === "function") e.preventDefault();

    const upiRegex = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;
    if (!upiRegex.test(merchantUpiInput.trim())) {
      setUpiConfigFeedback({
        type: "error",
        message:
          "Invalid UPI VPA format. Must be formatted like merchant@bank (e.g. billing.vertex@icici).",
      });
      return;
    }

    if (!merchantNameInput.trim() || merchantNameInput.trim().length < 2) {
      setUpiConfigFeedback({
        type: "error",
        message: "Merchant display name must be at least 2 characters.",
      });
      return;
    }

    try {
      setUpiConfigSaving(true);
      setUpiConfigFeedback(null);

      const payload = {
        merchantUpiId: merchantUpiInput.trim(),
        merchantName: merchantNameInput.trim(),
        upiEnabled: upiEnabledInput,
        qrMode: qrModeInput,
        instructions: instructionsInput.trim() || null,
        staticQrImage: staticQrFile,
      };

      const res = await updateAdminPaymentConfig(payload);
      setUpiConfigFeedback({
        type: "success",
        message:
          res.message ||
          "Merchant UPI and payment configuration saved successfully.",
      });
      toast.success(
        res.message ||
          "Merchant UPI and payment configuration saved successfully.",
      );
      setStaticQrFile(null);
      loadPayments(true);
    } catch (err: any) {
      setUpiConfigFeedback({
        type: "error",
        message:
          (err as any)?.message || "Failed to save payment configuration.",
      });
      toast.error(
        (err as any)?.message || "Failed to save payment configuration.",
      );
    } finally {
      setUpiConfigSaving(false);
    }
  };

  const formatPaymentDate = (iso: any) => {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "Recent";
    return d.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const formatDateTime = (iso: any) => {
    if (!iso) return { date: "—", time: "—", full: "—" };
    const d = new Date(iso);
    if (isNaN(d.getTime())) return { date: "Recent", time: "—", full: "Recent" };
    const date = d.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const time = d.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    });
    return { date, time, full: `${date}, ${time}` };
  };

  const renderStatusBadge = (status: string) => {
    const s = String(status || "").toUpperCase();
    switch (s) {
      case "PAID":
      case "CAPTURED":
      case "SUCCESS":
        return (
          <StatusBadge
            status="PAID"
            label="PAID"
            testId="status-badge-paid"
          />
        );
      case "FAILED":
      case "USER_DROPPED":
        return (
          <StatusBadge
            status="FAILED"
            label="FAILED"
            testId="status-badge-failed"
          />
        );
      case "REFUNDED":
        return (
          <StatusBadge
            status="REFUNDED"
            label="REFUNDED"
            testId="status-badge-refunded"
          />
        );
      case "PENDING":
      default:
        return (
          <StatusBadge
            status={s || "PENDING"}
            label={s === "PARTIALLY_PAID" || s === "REVIEW_REQUIRED" || s === "AMOUNT_MISMATCH" ? s : "PENDING"}
            testId="status-badge-pending"
          />
        );
    }
  };

  const renderEnvBadge = (p: any) => {
    const isProd =
      String(p.environment || "").toLowerCase() === "production" && !p.isTest;
    if (isProd) {
      return (
        <StatusBadge
          tone="success"
          label="LIVE"
          testId="env-badge-live"
        />
      );
    }
    return (
      <StatusBadge
        tone="warning"
        label="TEST"
        testId="env-badge-test"
      />
    );
  };

  const summary = paymentsData?.summary || {
    totalCount: 0,
    totalGrossVolume: 0,
    paidCount: 0,
    paidVolume: 0,
    pendingCount: 0,
    pendingVolume: 0,
    failedCount: 0,
    failedVolume: 0,
  };

  const payments = paymentsData?.payments || [];
  const unresolved = paymentsData?.unresolvedIssues || [];

  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchQuery,
    statusFilter,
    methodFilter,
    environmentFilter,
    dateRangeFilter,
  ]);

  const isServerPaginated = Boolean(
    paymentsData?.isLive && paymentsData?.pagination,
  );
  const totalItems = isServerPaginated
    ? Number(paymentsData.pagination.totalItems ?? payments.length)
    : payments.length;
  const totalPages = isServerPaginated
    ? Math.max(1, Number(paymentsData.pagination.totalPages ?? 1))
    : Math.max(1, Math.ceil(payments.length / pageSize));
  const paginatedPayments = useMemo(() => {
    if (isServerPaginated) return payments;
    const start = (currentPage - 1) * pageSize;
    return payments.slice(start, start + pageSize);
  }, [isServerPaginated, payments, currentPage, pageSize]);

  const paymentColumns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "orderNumber",
        header: "Order Details",
        accessorFn: (row) => row.orderNumber || "",
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div data-testid={`payment-row-${p.id}`}>
              <div className="font-semibold text-foreground">
                {p.orderNumber}
              </div>
              <div className="text-xs text-muted-foreground">
                Order ID:{" "}
                <code className="font-mono text-xs">{p.orderId}</code>
              </div>
              {p.cfOrderId && (
                <div className="text-xs text-primary">
                  CF Order:{" "}
                  <code className="font-mono text-xs">{p.cfOrderId}</code>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "customer",
        header: "Customer",
        accessorFn: (row) =>
          row.customer?.fullName || row.recipientName || "Guest Customer",
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div>
              <div className="font-medium text-foreground">
                {p.customer?.fullName || p.recipientName || "Guest Customer"}
              </div>
              {p.customer?.id && (
                <div className="text-xs text-muted-foreground">
                  Cust ID:{" "}
                  <span className="font-mono">{p.customer.id}</span>
                </div>
              )}
              <div className="text-xs text-muted-foreground">
                {p.customer?.email || "—"}
              </div>
              {(p.customer?.phone || p.phone) && (
                <div className="text-xs text-muted-foreground">
                  Tel: {p.customer?.phone || p.phone}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "date",
        header: "Date & Time",
        accessorFn: (row) => row.paymentCompletionTime || row.createdAt || "",
        sortingFn: "datetime",
        cell: (ctx) => {
          const p = ctx.row.original;
          const dt = formatDateTime(p.paymentCompletionTime || p.createdAt);
          return (
            <div className="whitespace-nowrap">
              <div className="font-medium text-foreground">{dt.date}</div>
              <div className="text-xs text-muted-foreground">{dt.time}</div>
            </div>
          );
        },
      },
      {
        id: "gateway",
        header: "Gateway & Env",
        accessorFn: (row) => row.gateway || "Cashfree",
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div className="space-y-1">
              <div className="text-xs font-medium text-foreground">
                {p.gateway || "Cashfree"}
              </div>
              <div>{renderEnvBadge(p)}</div>
            </div>
          );
        },
      },
      {
        id: "method",
        header: "Method",
        accessorFn: (row) =>
          row.paymentMethodType || row.paymentMethod || "UPI",
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div>
              <Badge variant="outline" className="font-normal">
                {p.paymentMethodType || p.paymentMethod || "UPI"}
              </Badge>
              {p.maskedPaymentDetail && (
                <div className="mt-1 font-mono text-xs text-muted-foreground">
                  {p.maskedPaymentDetail}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "reference",
        header: "Transaction Reference",
        enableSorting: false,
        accessorFn: (row) => row.cfPaymentId || row.paymentId || "",
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div>
              {p.cfPaymentId || p.paymentId ? (
                <div>
                  <span className="text-xs text-muted-foreground">CF: </span>
                  <code className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                    {p.cfPaymentId || p.paymentId}
                  </code>
                </div>
              ) : (
                <span className="text-xs text-muted-foreground">
                  — (Pending Reference)
                </span>
              )}
              {(p.bankReference || p.transactionRef) &&
                p.bankReference !== p.cfPaymentId &&
                p.transactionRef !== p.paymentId && (
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Ref/UTR:{" "}
                    <span className="font-mono">
                      {p.bankReference || p.transactionRef}
                    </span>
                  </div>
                )}
            </div>
          );
        },
      },
      {
        id: "amount",
        header: "Amount Paid",
        accessorFn: (row) => Number(row.amount || 0),
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div>
              <div className="font-semibold tabular-nums text-foreground">
                {formatINR(p.amount)}
              </div>
              <div className="text-xs text-muted-foreground tabular-nums">
                (₹{p.subtotal ?? Math.max(0, p.amount - Number(p.shippingFee ?? 0))} + ₹
                {Number(p.shippingFee ?? 0)} delivery)
              </div>
            </div>
          );
        },
      },
      {
        id: "status",
        header: "Payment Status",
        accessorFn: (row) => row.paymentStatus || row.status || "PENDING",
        cell: (ctx) =>
          renderStatusBadge(
            ctx.row.original.paymentStatus || ctx.row.original.status,
          ),
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleOpenPayment(p)}
              data-testid={`inspect-payment-btn-${p.id}`}
            >
              Inspect &amp; Resolve
            </Button>
          );
        },
      },
    ],
    [handleOpenPayment],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments & Transactions"
        description="Track order payment status, transaction references, manual verification, and audit history."
        actions={
          <Button
            type="button"
            variant="outline"
            onClick={() => loadPayments(true)}
            disabled={refreshing}
            data-testid="refresh-payments-btn"
          >
            <RefreshCw
              className={cn("h-4 w-4", refreshing && "animate-spin")}
              aria-hidden="true"
            />
            <span>{refreshing ? "Refreshing..." : "Refresh Ledger"}</span>
          </Button>
        }
      />

      {/* UPI & QR Gateway Configuration Status Card */}
      <Card
        data-testid="upi-config-status-card"
        className="border-primary/40"
      >
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div className="flex items-start gap-3 sm:items-center">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-primary">
              <Zap className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-sm font-semibold text-foreground">
                  Merchant UPI &amp; QR Payment Gateway
                </strong>
                <StatusBadge
                  tone={
                    paymentsData?.upiConfig?.upiEnabled !== false
                      ? "success"
                      : "neutral"
                  }
                  label={
                    paymentsData?.upiConfig?.upiEnabled !== false
                      ? "Active on Storefront"
                      : "Disabled"
                  }
                  testId="upi-enabled-badge"
                />
                <StatusBadge
                  tone="info"
                  label={
                    paymentsData?.upiConfig?.hasStaticQr &&
                    paymentsData?.upiConfig?.qrMode === "STATIC"
                      ? "Static Merchant QR"
                      : "Dynamic Order QR (Auto-Amount)"
                  }
                  testId="upi-mode-badge"
                />
              </div>
              <div className="text-xs text-muted-foreground">
                Merchant VPA:{" "}
                <strong
                  className="font-mono text-foreground"
                  data-testid="status-merchant-vpa"
                >
                  {paymentsData?.upiConfig?.merchantUpiId ||
                    "billing.vertex@icici"}
                </strong>{" "}
                | Recipient:{" "}
                <strong className="text-foreground">
                  {paymentsData?.upiConfig?.merchantName ||
                    "VERTEX Industrial E-Commerce"}
                </strong>
              </div>
            </div>
          </div>

          <Button
            type="button"
            onClick={handleOpenUpiConfig}
            data-testid="open-upi-config-btn"
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            <span>Configure UPI &amp; QR Code</span>
          </Button>
        </CardContent>
      </Card>

      {/* Gateway Boundary Notice Banner */}
      <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4 text-sm">
        <ShieldCheck
          className="mt-0.5 h-5 w-5 shrink-0 text-primary"
          aria-hidden="true"
        />
        <div>
          <strong className="font-semibold text-foreground">
            Payment Ledger &amp; Audit Policy
          </strong>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Live gateway webhooks require external production keys in{" "}
            <code className="font-mono">.env</code>. Records below reflect
            database orders, verified COD / bank transfer settlements, and
            administrative audit logs. Status changes require explicit
            confirmation.
          </p>
        </div>
      </div>

      {/* Unresolved Payments Alert */}
      {unresolved.length > 0 && (
        <div
          role="alert"
          data-testid="unresolved-payments-alert"
          className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm"
        >
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-destructive"
            aria-hidden="true"
          />
          <div className="flex-1 space-y-2">
            <div>
              <strong className="font-semibold text-foreground">
                Action Required: {unresolved.length} Unresolved Payment Issue(s)
              </strong>
              <p className="mt-0.5 text-xs text-muted-foreground">
                These orders have failed attempts or verification mismatches
                requiring manual review:
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {unresolved.map((issue: any) => (
                <Button
                  key={issue.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="border-destructive/50 bg-card text-destructive hover:bg-destructive/10"
                  onClick={() => handleOpenPayment(issue)}
                >
                  Order #{issue.orderNumber} ({formatINR(issue.amount)}) —
                  Resolve
                </Button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Financial KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          testId="kpi-total-payments"
          label="Gross Processed Volume"
          value={formatINR(summary.totalGrossVolume)}
          hint={`${summary.totalCount} total orders recorded`}
          icon={CreditCard}
        />
        <StatCard
          testId="kpi-paid-payments"
          label="Paid / Settled"
          value={formatINR(summary.paidVolume)}
          changeTone="positive"
          hint={`${summary.paidCount} successful payments`}
          icon={CheckCircle2}
        />
        <StatCard
          testId="kpi-pending-payments"
          label="Pending Collection (COD)"
          value={formatINR(summary.pendingVolume)}
          hint={`${summary.pendingCount} pending settlement`}
          icon={Clock}
        />
        <StatCard
          testId="kpi-failed-payments"
          label="Failed / Disputed"
          value={formatINR(summary.failedVolume)}
          changeTone={summary.failedCount > 0 ? "negative" : "neutral"}
          hint={`${summary.failedCount} unresolved errors`}
          icon={AlertTriangle}
        />
      </div>

      {/* Search & Filters */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search by order number (VTX-...), payment ID, or customer..."
        searchLabel="Search payment records"
        searchTestId="search-payments-input"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={handleClearFilters}
        filters={
          <>
            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by payment status"
              data-testid="filter-payment-status"
            >
              <option value="all">All Payment Statuses</option>
              <option value="PAID">Paid ({summary.paidCount})</option>
              <option value="PENDING">Pending ({summary.pendingCount})</option>
              <option value="FAILED">Failed ({summary.failedCount})</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={environmentFilter}
              onChange={(e) => setEnvironmentFilter(e.target.value)}
              aria-label="Filter by environment"
              data-testid="filter-payment-environment"
            >
              <option value="all">All Environments</option>
              <option value="sandbox">Sandbox (TEST)</option>
              <option value="production">Production (LIVE)</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value)}
              aria-label="Filter by payment method"
              data-testid="filter-payment-method"
            >
              <option value="all">All Payment Methods</option>
              <option value="UPI">UPI / Instant QR</option>
              <option value="CARD">Credit / Debit Card</option>
              <option value="NETBANKING">NetBanking</option>
              <option value="COD">Cash on Delivery (COD)</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={dateRangeFilter}
              onChange={(e) => setDateRangeFilter(e.target.value)}
              aria-label="Filter by date range"
              data-testid="filter-payment-date"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="week">Last 7 Days</option>
              <option value="month">Last 30 Days</option>
            </select>

            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClearFilters}
                data-testid="clear-payment-filters-btn"
              >
                Clear Filters
              </Button>
            )}
          </>
        }
      />

      {/* Payments DataTable */}
      <DataTable
        columns={paymentColumns}
        data={paginatedPayments}
        loading={loading}
        skeletonRows={8}
        error={error}
        onRetry={() => loadPayments()}
        stickyHeader
        ariaLabel="Payment Transactions Table"
        emptyTitle="No Payment Transactions Found"
        emptyDescription={
          hasActiveFilters
            ? "No payment records match your active search or filter criteria."
            : "No payment transactions have been recorded in the database yet."
        }
        onClearFilters={hasActiveFilters ? handleClearFilters : undefined}
        pagination={{
          page: currentPage,
          limit: pageSize,
          totalItems,
          totalPages,
        }}
        pageSizeOptions={[10, 25, 50, 100, 200]}
        onPageChange={setCurrentPage}
        onPageSizeChange={(sz) => {
          setPageSize(sz);
          setCurrentPage(1);
        }}
        getRowId={(row) => String(row.id)}
      />

      {/* Payment Inspection & Resolution Right-Side Sheet */}
      <Sheet
        open={Boolean(selectedPayment)}
        onOpenChange={(open) => {
          if (!open) handleCloseModal();
        }}
      >
        <SheetContent
          side="right"
          data-testid="payment-detail-modal"
          className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
          aria-labelledby="payment-modal-title"
        >
          {selectedPayment && (
            <>
              <SheetHeader className="border-b border-border px-6 py-4 pr-12 text-left">
                <SheetTitle id="payment-modal-title" className="text-lg">
                  Payment Details &amp; Reconciliation — Order #
                  {selectedPayment.orderNumber}
                </SheetTitle>
                <SheetDescription className="text-xs">
                  Gateway transaction records, customer breakdown, and manual settlement resolution
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {/* Status and Summary Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-4">
                  <div>
                    <div className="text-xs text-muted-foreground">
                      Payment Status &amp; Environment
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {renderStatusBadge(
                        selectedPayment.paymentStatus || selectedPayment.status,
                      )}
                      {renderEnvBadge(selectedPayment)}
                      <Badge variant="outline" className="font-normal">
                        {selectedPayment.gateway || "Cashfree Gateway"}
                      </Badge>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-muted-foreground">
                      Total Amount Paid
                    </div>
                    <div className="font-display text-xl font-bold tabular-nums text-foreground">
                      {formatINR(selectedPayment.amount)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {Number(selectedPayment.shippingFee ?? 0) === 0
                        ? "Free standard delivery"
                        : `Includes ₹${Number(selectedPayment.shippingFee)} standard delivery charge`}
                    </div>
                  </div>
                </div>

                {/* Gateway & Transaction Details */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <CreditCard
                      className="h-4 w-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Cashfree Gateway &amp; Transaction Details</span>
                  </h3>
                  <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Cashfree Order ID:
                      </span>
                      <div className="break-all font-mono text-xs font-semibold text-foreground">
                        {selectedPayment.cfOrderId || "— (Offline / Demo)"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Cashfree Payment / Transaction ID:
                      </span>
                      <div className="break-all font-mono text-xs font-semibold text-foreground">
                        {selectedPayment.cfPaymentId ||
                          selectedPayment.paymentId ||
                          "—"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Bank Reference / UTR:
                      </span>
                      <div className="font-mono text-xs font-semibold text-foreground">
                        {selectedPayment.bankReference ||
                          selectedPayment.transactionRef ||
                          "—"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Payment Method:
                      </span>
                      <div className="font-semibold text-foreground">
                        {selectedPayment.paymentMethodType ||
                          selectedPayment.paymentMethod ||
                          "UPI"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Sensitive Payment Details (Masked):
                      </span>
                      <div className="font-mono text-xs font-semibold text-primary">
                        {selectedPayment.maskedPaymentDetail ||
                          "Protected / Tokenized"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Payment Date &amp; Time:
                      </span>
                      <div className="font-medium text-foreground">
                        {
                          formatDateTime(
                            selectedPayment.paymentCompletionTime ||
                              selectedPayment.createdAt,
                          ).full
                        }
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Gateway Environment:
                      </span>
                      <div
                        className={cn(
                          "font-semibold",
                          selectedPayment.environment === "production" &&
                            !selectedPayment.isTest
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-amber-600 dark:text-amber-400",
                        )}
                      >
                        {selectedPayment.environment === "production" &&
                        !selectedPayment.isTest
                          ? "Production (LIVE)"
                          : "Sandbox (TEST Mode)"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Gateway Provider:
                      </span>
                      <div className="font-semibold text-foreground">
                        {selectedPayment.gateway || "Cashfree"}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Customer Information */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <User
                      className="h-4 w-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Customer Information</span>
                  </h3>
                  <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Customer ID:
                      </span>
                      <div className="font-mono text-xs font-semibold text-foreground">
                        {selectedPayment.customer?.id || "—"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Customer Name:
                      </span>
                      <div className="font-semibold text-foreground">
                        {selectedPayment.customer?.fullName ||
                          selectedPayment.recipientName ||
                          "Guest Customer"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Customer Email:
                      </span>
                      <div className="font-medium text-foreground">
                        {selectedPayment.customer?.email || "—"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Customer Phone:
                      </span>
                      <div className="font-medium text-foreground">
                        {selectedPayment.customer?.phone ||
                          selectedPayment.phone ||
                          "—"}
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-xs text-muted-foreground">
                        Delivery Address:
                      </span>
                      <div className="font-medium text-foreground">
                        {[
                          selectedPayment.line1,
                          selectedPayment.line2,
                          selectedPayment.city,
                          selectedPayment.state,
                          selectedPayment.postalCode,
                        ]
                          .filter(Boolean)
                          .join(", ") || "—"}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Order & Financial Breakdown */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Package
                      className="h-4 w-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Order Information &amp; Line Items</span>
                  </h3>
                  <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Website Order ID:
                      </span>
                      <div className="font-mono text-xs font-semibold text-foreground">
                        {selectedPayment.orderId}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Website Order Number:
                      </span>
                      <div className="font-semibold text-foreground">
                        {selectedPayment.orderNumber}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Fulfillment Status:
                      </span>
                      <div className="mt-0.5">
                        <StatusBadge
                          status={selectedPayment.orderStatus || "PROCESSING"}
                        />
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">
                        Order Created At:
                      </span>
                      <div className="text-foreground">
                        {
                          formatDateTime(
                            selectedPayment.orderCreatedAt ||
                              selectedPayment.createdAt,
                          ).full
                        }
                      </div>
                    </div>
                  </div>

                  {Array.isArray(selectedPayment.items) &&
                    selectedPayment.items.length > 0 && (
                      <div className="border-t border-border pt-3">
                        <div className="mb-2 text-xs font-semibold text-muted-foreground">
                          Purchased Products:
                        </div>
                        <div className="overflow-x-auto rounded-md border border-border">
                          <table className="w-full border-collapse text-left text-xs">
                            <thead className="border-b border-border bg-muted/60 uppercase text-muted-foreground">
                              <tr>
                                <th scope="col" className="px-2.5 py-2">Product</th>
                                <th scope="col" className="px-2.5 py-2">SKU</th>
                                <th scope="col" className="px-2.5 py-2 text-center">Qty</th>
                                <th scope="col" className="px-2.5 py-2 text-right">
                                  Unit Price
                                </th>
                                <th scope="col" className="px-2.5 py-2 text-right">
                                  Total
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {selectedPayment.items.map(
                                (item: any, idx: number) => (
                                  <tr key={item.id || idx}>
                                    <td className="px-2.5 py-2">
                                      <div className="font-semibold text-foreground">
                                        {item.productName || "Product"}
                                      </div>
                                      {item.variantName && (
                                        <div className="text-muted-foreground">
                                          {item.variantName}
                                        </div>
                                      )}
                                    </td>
                                    <td className="px-2.5 py-2 font-mono">
                                      {item.sku || "—"}
                                    </td>
                                    <td className="px-2.5 py-2 text-center font-semibold tabular-nums">
                                      {item.quantity}
                                    </td>
                                    <td className="px-2.5 py-2 text-right tabular-nums">
                                      {formatINR(item.unitPrice)}
                                    </td>
                                    <td className="px-2.5 py-2 text-right font-semibold tabular-nums">
                                      {formatINR(item.lineTotal)}
                                    </td>
                                  </tr>
                                ),
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                  <div className="space-y-1.5 border-t border-border pt-3 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Product Subtotal:
                      </span>
                      <span className="font-semibold tabular-nums text-foreground">
                        {formatINR(
                          selectedPayment.subtotal ??
                            Math.max(
                              0,
                              selectedPayment.amount -
                                Number(selectedPayment.shippingFee ?? 0),
                            ),
                        )}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Delivery Charge:
                      </span>
                      <span className="font-semibold tabular-nums text-foreground">
                        {Number(selectedPayment.shippingFee ?? 0) === 0
                          ? "FREE"
                          : formatINR(Number(selectedPayment.shippingFee))}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-2 font-semibold text-foreground">
                      <span>Final Amount Paid:</span>
                      <span className="text-base tabular-nums">
                        {formatINR(selectedPayment.amount)}
                      </span>
                    </div>
                  </div>
                </section>

                {/* Linked Audit History */}
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    Payment Audit &amp; Reconciliation History
                  </h3>
                  {selectedPayment.auditHistory &&
                  selectedPayment.auditHistory.length > 0 ? (
                    <div className="max-h-36 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-xs">
                      {selectedPayment.auditHistory.map((log: any) => (
                        <div key={log.id} className="py-2">
                          <div className="flex justify-between gap-2">
                            <span className="font-semibold text-primary">
                              {log.action}
                            </span>
                            <span className="text-muted-foreground">
                              {formatPaymentDate(log.createdAt)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-muted-foreground">
                            Actor: {log.actor}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-border bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
                      No prior reconciliation audit logs recorded for this order.
                    </div>
                  )}
                </section>

                {/* Safe Payment Issue Resolution Form */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    Financial Reconciliation &amp; Status Management
                  </h3>

                  {actionFeedback && (
                    <div
                      role="alert"
                      className={cn(
                        "flex items-center gap-2 rounded-md border px-3 py-2 text-sm",
                        actionFeedback.type === "success"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-foreground"
                          : "border-destructive/40 bg-destructive/10 text-foreground",
                      )}
                    >
                      {actionFeedback.type === "success" ? (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertTriangle
                          className="h-4 w-4 shrink-0 text-destructive"
                          aria-hidden="true"
                        />
                      )}
                      <span>{actionFeedback.message}</span>
                    </div>
                  )}

                  <form onSubmit={handleExecuteReconcile} className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="reconcile-action-select">
                        Select Action
                      </Label>
                      <select
                        id="reconcile-action-select"
                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        value={reconcileAction}
                        onChange={(e) => setReconcileAction(e.target.value)}
                        data-testid="reconcile-action-select"
                      >
                        <option value="VERIFY_OFFLINE_SETTLEMENT">
                          Verify Offline Settlement (Mark PAID for COD / Bank Wire)
                        </option>
                        <option value="FLAG_UNRESOLVED">
                          Flag Payment as Unresolved / Failed (Mark FAILED)
                        </option>
                        <option value="RETRY_RECONCILIATION">
                          Retry Gateway Reconciliation (Provider Check)
                        </option>
                      </select>
                    </div>

                    {reconcileAction === "VERIFY_OFFLINE_SETTLEMENT" && (
                      <div className="space-y-1.5">
                        <Label htmlFor="settlement-ref-input">
                          Bank Settlement / Cash Receipt Reference (Optional)
                        </Label>
                        <Input
                          id="settlement-ref-input"
                          type="text"
                          placeholder="e.g. UTR-98234823 or Cash Voucher #104"
                          value={settlementRefInput}
                          onChange={(e) =>
                            setSettlementRefInput(e.target.value)
                          }
                          data-testid="settlement-ref-input"
                        />
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <Label htmlFor="reconcile-notes-input">
                        Reconciliation Notes &amp; Audit Justification{" "}
                        <span className="text-destructive">*</span>
                      </Label>
                      <Textarea
                        id="reconcile-notes-input"
                        rows={2}
                        placeholder="State the verifiable reason, cashier/bank confirmation, or error details..."
                        value={reconcileNotes}
                        onChange={(e) => setReconcileNotes(e.target.value)}
                        required
                        data-testid="reconcile-notes-input"
                      />
                    </div>

                    <label className="flex cursor-pointer items-start gap-2.5 text-xs text-muted-foreground">
                      <Checkbox
                        checked={confirmedCheckbox}
                        onCheckedChange={(checked) =>
                          setConfirmedCheckbox(checked === true)
                        }
                        data-testid="confirm-reconciliation-checkbox"
                        className="mt-0.5"
                      />
                      <span>
                        I confirm this financial reconciliation action is
                        truthful, verified against the commercial ledger, and
                        authorize writing this entry to the permanent audit log.
                      </span>
                    </label>

                    <div className="flex justify-end gap-2 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleCloseModal}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        disabled={reconciling || !confirmedCheckbox}
                        data-testid="submit-reconciliation-btn"
                      >
                        {reconciling
                          ? "Recording Resolution..."
                          : "Execute Resolution"}
                      </Button>
                    </div>
                  </form>
                </section>
              </div>

              <SheetFooter className="border-t border-border px-6 py-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCloseModal}
                >
                  Close
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Merchant UPI & QR Configuration Dialog */}
      <Dialog
        open={isUpiConfigOpen}
        onOpenChange={(open) => {
          if (!open && !upiConfigSaving) handleCloseUpiConfig();
        }}
      >
        <DialogContent
          data-testid="upi-config-modal"
          className="flex max-h-[90vh] max-w-2xl flex-col gap-0 overflow-hidden p-0"
          aria-labelledby="upi-modal-title"
          aria-describedby="upi-modal-desc"
        >
          <DialogHeader className="border-b border-border px-6 py-4">
            <DialogTitle
              id="upi-modal-title"
              className="flex items-center gap-2"
            >
              <Zap className="h-5 w-5 text-primary" aria-hidden="true" />
              <span>Configure Merchant UPI &amp; QR Code</span>
            </DialogTitle>
            <DialogDescription id="upi-modal-desc">
              Configure merchant VPA, checkout instructions, and dynamic vs
              static QR mode with audit logging.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={handleSaveUpiConfig}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {upiConfigFeedback && (
                <div
                  role="alert"
                  data-testid="upi-config-feedback"
                  className={cn(
                    "flex items-center gap-2 rounded-md border px-3.5 py-2.5 text-sm",
                    upiConfigFeedback.type === "success"
                      ? "border-emerald-500/40 bg-emerald-500/10 text-foreground"
                      : "border-destructive/40 bg-destructive/10 text-foreground",
                  )}
                >
                  <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{upiConfigFeedback.message}</span>
                </div>
              )}

              {upiConfigLoading ? (
                <div className="py-10 text-center text-sm text-muted-foreground">
                  Loading merchant payment settings...
                </div>
              ) : (
                <>
                  {/* Availability Toggle */}
                  <div className="rounded-lg border border-border bg-muted/40 p-3.5">
                    <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-foreground">
                      <Checkbox
                        checked={upiEnabledInput}
                        onCheckedChange={(checked) =>
                          setUpiEnabledInput(checked === true)
                        }
                        data-testid="toggle-upi-enabled"
                      />
                      <span>
                        Enable UPI &amp; QR Code Payment Method on Customer
                        Checkout
                      </span>
                    </label>
                    <p className="mt-1 pl-7 text-xs text-muted-foreground">
                      When enabled, customers can select UPI during checkout,
                      scan the QR code, and submit their transaction reference
                      (UTR).
                    </p>
                  </div>

                  {/* Merchant VPA & Name */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="merchantUpiInput">
                        Merchant UPI ID (VPA) *
                      </Label>
                      <Input
                        id="merchantUpiInput"
                        type="text"
                        placeholder="e.g. billing.vertex@icici"
                        value={merchantUpiInput}
                        onChange={(e) => setMerchantUpiInput(e.target.value)}
                        data-testid="input-merchant-upi"
                        required
                      />
                      <span className="block text-xs text-muted-foreground">
                        Must follow merchant@bank format.
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="merchantNameInput">
                        Merchant Display Name *
                      </Label>
                      <Input
                        id="merchantNameInput"
                        type="text"
                        placeholder="e.g. VERTEX Industrial E-Commerce"
                        value={merchantNameInput}
                        onChange={(e) => setMerchantNameInput(e.target.value)}
                        data-testid="input-merchant-name"
                        required
                      />
                      <span className="block text-xs text-muted-foreground">
                        Displayed on UPI apps during transfer.
                      </span>
                    </div>
                  </div>

                  {/* QR Mode Selection */}
                  <div className="space-y-1.5">
                    <Label htmlFor="qrModeSelect">
                      QR Code Generation Mode
                    </Label>
                    <select
                      id="qrModeSelect"
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={qrModeInput}
                      onChange={(e) => setQrModeInput(e.target.value)}
                      data-testid="select-qr-mode"
                    >
                      <option value="DYNAMIC">
                        Dynamic Order QR (Recommended: embeds cart total &amp;
                        order note)
                      </option>
                      <option value="STATIC">
                        Static Merchant QR (Uses uploaded static QR image)
                      </option>
                    </select>
                  </div>

                  {/* Static QR Code Uploader */}
                  <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-foreground">
                          Static Merchant QR Code Image
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Upload an official merchant QR image (PNG, JPEG, WebP,
                          max 5MB).
                        </p>
                      </div>
                      {staticQrPreview && (
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          onClick={handleRemoveQrCode}
                          disabled={removingQr}
                          data-testid="remove-qr-btn"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {removingQr ? "Removing..." : "Remove Static QR"}
                          </span>
                        </Button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      {staticQrPreview ? (
                        <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md border border-border bg-white p-1.5">
                          <img
                            src={staticQrPreview}
                            alt="Merchant Static QR Preview"
                            className="max-h-full max-w-full object-contain"
                            data-testid="qr-preview-img"
                          />
                        </div>
                      ) : (
                        <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-card p-2 text-center text-xs text-muted-foreground">
                          No static QR uploaded
                        </div>
                      )}

                      <div className="min-w-[200px] flex-1 space-y-1">
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/jpg,image/webp"
                          onChange={handleQrFileSelected}
                          data-testid="input-qr-file"
                          className="text-sm text-foreground file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-foreground hover:file:bg-muted"
                        />
                        <span className="block text-xs text-muted-foreground">
                          Select a PNG, JPEG, or WebP QR code image.
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Customer Checkout Instructions */}
                  <div className="space-y-1.5">
                    <Label htmlFor="instructionsInput">
                      Customer Checkout Instructions
                    </Label>
                    <Textarea
                      id="instructionsInput"
                      rows={3}
                      placeholder="Step-by-step instructions for paying via UPI..."
                      value={instructionsInput}
                      onChange={(e) => setInstructionsInput(e.target.value)}
                      data-testid="input-upi-instructions"
                    />
                  </div>
                </>
              )}
            </div>

            <DialogFooter className="border-t border-border px-6 py-4">
              <Button
                type="button"
                variant="outline"
                onClick={handleCloseUpiConfig}
                disabled={upiConfigSaving}
              >
                Close
              </Button>
              <Button
                type="submit"
                disabled={upiConfigSaving || upiConfigLoading}
                data-testid="save-upi-config-btn"
              >
                {upiConfigSaving
                  ? "Saving Configuration..."
                  : "Save Payment Configuration"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
