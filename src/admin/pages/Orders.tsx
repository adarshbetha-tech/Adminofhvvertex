import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  IndianRupee,
  Info,
  Lock,
  Package,
  Plane,
  Printer,
  ReceiptText,
  RefreshCw,
  Truck,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";
import {
  DataTable,
  EmptyState,
  ErrorState,
  FilterBar,
  PageHeader,
  StatCard,
  StatusBadge,
  type AdminColumnDef,
} from "../components/ui";
import { useToast } from "../context/ToastContext";
import {
  getAdminOrders,
  getAdminOrderById,
  updateAdminOrderStatus,
  generateCourierManifest,
  getConsignorSettings,
} from "../services/adminApi";
import type {
  CourierManifest,
  CourierProvider,
  Order,
} from "../types";
import { formatINR } from "../utils/formatters";

const ALLOWED_STATUS_TRANSITIONS: Record<string, string[]> = {
  PENDING: ["CONFIRMED", "PROCESSING", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "CANCELLED"],
  PROCESSING: ["SHIPPED", "OUT_FOR_DELIVERY", "CANCELLED"],
  SHIPPED: ["OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
  OUT_FOR_DELIVERY: ["DELIVERED", "CANCELLED"],
  DELIVERED: ["REFUNDED"],
  CANCELLED: ["REFUNDED"],
  REFUNDED: [],
};

export interface AdminOrdersProps {
  initialFilter?: string;
  initialDateFilter?: string;
}

export default function AdminOrders({
  initialFilter = "all",
  initialDateFilter = "all",
}: AdminOrdersProps) {
  const isTodayRequested =
    String(initialFilter).toLowerCase() === "today" ||
    String(initialDateFilter).toLowerCase() === "today";
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ordersResponse, setOrdersResponse] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState(
    isTodayRequested ? "all" : initialFilter,
  );
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState(
    isTodayRequested ? "today" : initialDateFilter,
  );
  const toast = useToast();
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [inspectingOrder, setInspectingOrder] = useState<any>(null);

  // Order Selection & Courier Manifest State
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [isManifestModalOpen, setIsManifestModalOpen] = useState(false);
  const [selectedCourier, setSelectedCourier] =
    useState<CourierProvider>("Delhivery");
  const [manifestData, setManifestData] = useState<{
    manifest: CourierManifest;
    csvContent: string;
  } | null>(null);
  const [manifestGenerating, setManifestGenerating] = useState(false);
  const [manifestNotice, setManifestNotice] = useState<string | null>(null);

  // Commercial invoice viewing state
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [invoiceOrder, setInvoiceOrder] = useState<any>(null);

  // Fulfillment status and payment update state
  const [targetStatus, setTargetStatus] = useState("");
  const [carrierInput, setCarrierInput] = useState("");
  const [trackingNumberInput, setTrackingNumberInput] = useState("");
  const [notesInput, setNotesInput] = useState("");
  const [paymentStatusInput, setPaymentStatusInput] = useState("PENDING");
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{
    type: string;
    text: string;
  } | null>(null);

  const loadOrders = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);
        const res = await getAdminOrders({
          page: currentPage,
          limit: pageSize,
          search: searchQuery.trim() || undefined,
          status: statusFilter,
          paymentStatus: paymentFilter,
          dateRange: dateFilter,
        });
        setOrdersResponse(res);
      } catch (err) {
        setError((err as any)?.message || "Failed to query orders from server.");
        setOrdersResponse({
          isImplemented: false,
          message: (err as any)?.message,
          orders: [],
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      currentPage,
      pageSize,
      searchQuery,
      statusFilter,
      paymentFilter,
      dateFilter,
    ],
  );

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const rawOrders: Order[] = ordersResponse?.orders || [];

  // Helper getters for robust data access across flat and nested schemas
  const getRecipient = (o: any) =>
    o.shippingRecipient ||
    o.shippingAddress?.recipientName ||
    "Valued Customer";
  const getPhone = (o: any) =>
    o.shippingPhone || o.shippingAddress?.phone || "—";
  const getCity = (o: any) => o.shippingCity || o.shippingAddress?.city || "";
  const getState = (o: any) =>
    o.shippingState || o.shippingAddress?.state || "";
  const getPostalCode = (o: any) =>
    o.shippingPostalCode || o.shippingAddress?.postalCode || "";
  const getCountry = (o: any) =>
    o.shippingCountry || o.shippingAddress?.country || "India";
  const getLine1 = (o: any) =>
    o.shippingLine1 || o.shippingAddress?.line1 || "";
  const getLine2 = (o: any) =>
    o.shippingLine2 || o.shippingAddress?.line2 || "";

  const getOrderStatus = (o: any) => o.orderStatus || o.status || "PENDING";
  const getPaymentStatus = (o: any) => o.paymentStatus || "PENDING";
  const getPaymentMethod = (o: any) => o.paymentMethod || "COD";
  const getItemCount = (o: any) =>
    (o.items || []).reduce(
      (acc: number, it: any) => acc + (Number(it.quantity) || 1),
      0,
    );
  const getItemName = (it: any) =>
    it.productName || it.product?.name || "VERTEX Component";
  const getItemSku = (it: any) => it.sku || it.variant?.sku || "SKU-GEN";
  const getItemPack = (it: any) =>
    it.packSize || it.variant?.packSize || "";

  const formatOrderDate = (isoString: any) => {
    if (!isoString) return "Recent";
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return "Recent";
    return date.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  // Filter computation
  const filteredOrders = useMemo(() => {
    return rawOrders.filter((o: any) => {
      const term = searchQuery.trim().toLowerCase();
      const orderNum = (o.orderNumber || "").toLowerCase();
      const recipient = getRecipient(o).toLowerCase();
      const city = getCity(o).toLowerCase();
      const state = getState(o).toLowerCase();
      const itemMatches = (o.items || []).some(
        (it: any) =>
          getItemName(it).toLowerCase().includes(term) ||
          getItemSku(it).toLowerCase().includes(term),
      );

      const matchesSearch =
        !term ||
        orderNum.includes(term) ||
        recipient.includes(term) ||
        city.includes(term) ||
        state.includes(term) ||
        itemMatches;

      const currentStatus = getOrderStatus(o);
      const currentPayment = getPaymentStatus(o);

      const matchesStatus =
        statusFilter === "all" || currentStatus === statusFilter;
      const matchesPayment =
        paymentFilter === "all" || currentPayment === paymentFilter;

      const matchesDate = (() => {
        if (dateFilter === "all") return true;
        if (!o.createdAt) return false;
        const orderDate = new Date(o.createdAt);
        if (isNaN(orderDate.getTime())) return true;
        const now = new Date();
        if (dateFilter === "today") {
          const todayStart = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
          );
          return orderDate >= todayStart;
        }
        if (dateFilter === "week") {
          const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          return orderDate >= weekStart;
        }
        if (dateFilter === "month") {
          const monthStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          return orderDate >= monthStart;
        }
        return true;
      })();

      return matchesSearch && matchesStatus && matchesPayment && matchesDate;
    });
  }, [rawOrders, searchQuery, statusFilter, paymentFilter, dateFilter]);

  // Selection Handlers
  const handleToggleSelectOrder = useCallback((orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId)
        ? prev.filter((id) => id !== orderId)
        : [...prev, orderId],
    );
  }, []);

  const handleSelectAllVisible = useCallback(() => {
    if (selectedOrderIds.length === filteredOrders.length) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(
        filteredOrders.map((o: any) => o.id || o.orderNumber),
      );
    }
  }, [selectedOrderIds.length, filteredOrders]);

  const handleOpenManifestModal = useCallback(
    async (courier: CourierProvider = selectedCourier) => {
      setSelectedCourier(courier);
      setIsManifestModalOpen(true);
      setManifestNotice(null);

      const targetIds =
        selectedOrderIds.length > 0
          ? selectedOrderIds
          : filteredOrders
              .filter((o: any) => o.orderStatus !== "CANCELLED")
              .map((o: any) => o.id || o.orderNumber);

      if (targetIds.length === 0) {
        setManifestData(null);
        return;
      }

      try {
        setManifestGenerating(true);
        const res = await generateCourierManifest(
          targetIds,
          courier,
          "Chief Administrator",
        );
        if (res && res.manifest) {
          setManifestData({
            manifest: res.manifest,
            csvContent: res.csvContent,
          });
          toast.success(
            `Generated ${courier} manifest for ${res.manifest.totalPackages} parcel(s).`,
          );
        }
      } catch (err: any) {
        setManifestNotice(
          `Manifest preparation error: ${err.message || "Failed to generate manifest."}`,
        );
        toast.error(err.message || "Failed to generate courier manifest.");
      } finally {
        setManifestGenerating(false);
      }
    },
    [selectedCourier, selectedOrderIds, filteredOrders, toast],
  );

  const handleDownloadManifestCsv = () => {
    if (!manifestData || !manifestData.csvContent) return;

    const blob = new Blob([manifestData.csvContent], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    link.download = `${selectedCourier.toLowerCase().replace(/\s+/g, "_")}_manifest_${dateStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    const hasMissingWeight =
      selectedCourier === "Blue Dart" &&
      manifestData.manifest.items.some(
        (it: any) => !it.weightKg || it.weightKg <= 0,
      );
    if (hasMissingWeight) {
      setManifestNotice(
        `${selectedCourier} manifest CSV exported with missing package weights flagged. Order statuses remain unchanged.`,
      );
      toast.warning(
        `${selectedCourier} manifest downloaded with missing weights flagged.`,
      );
    } else {
      setManifestNotice(
        `${selectedCourier} manifest CSV downloaded successfully. Order statuses remain unchanged.`,
      );
      toast.success(`${selectedCourier} manifest CSV downloaded.`);
    }
  };

  const handlePrintManifest = () => {
    window.print();
  };

  const handleOpenOrder = useCallback(async (order: any) => {
    setInspectingOrder(order);
    setStatusFeedback(null);
    const curr = order.orderStatus || order.status || "PENDING";
    const allowed = ALLOWED_STATUS_TRANSITIONS[curr] || [];
    setTargetStatus(allowed.length > 0 && allowed[0] ? allowed[0] : "");
    setCarrierInput(order.carrier || "");
    setTrackingNumberInput(order.trackingNumber || "");
    setNotesInput(order.notes || "");
    setPaymentStatusInput(order.paymentStatus || "PENDING");

    const orderIdentifier = order.id || order.orderNumber;
    if (orderIdentifier) {
      try {
        const res = await getAdminOrderById(orderIdentifier);
        if (res && res.order) {
          setInspectingOrder((prev: any) => {
            if (!prev) return null;
            const prevId = prev.id || prev.orderNumber;
            if (prevId === orderIdentifier) {
              return { ...prev, ...res.order };
            }
            return prev;
          });
        }
      } catch {
        // Non-blocking fallback to row summary data
      }
    }
  }, []);

  const handleCloseOrder = () => {
    setInspectingOrder(null);
    setStatusFeedback(null);
  };

  const handleUpdateStatus = async (e: any) => {
    if (e && typeof e.preventDefault === "function") {
      e.preventDefault();
    }
    if (!inspectingOrder || !targetStatus || statusUpdating) return;

    try {
      setStatusUpdating(true);
      setStatusFeedback(null);

      const orderIdentifier = inspectingOrder.id || inspectingOrder.orderNumber;
      const updatePayload: Record<string, any> = {
        orderStatus: targetStatus,
        carrier: carrierInput.trim() || null,
        trackingNumber: trackingNumberInput.trim() || null,
        notes: notesInput.trim() || null,
      };

      if (
        paymentStatusInput &&
        paymentStatusInput !== (inspectingOrder.paymentStatus || "PENDING")
      ) {
        updatePayload["paymentStatus"] = paymentStatusInput;
      }

      const res = await updateAdminOrderStatus(orderIdentifier, updatePayload);
      const updated = res.order;
      setInspectingOrder(updated);

      const nextAllowed = ALLOWED_STATUS_TRANSITIONS[updated.orderStatus] || [];
      setTargetStatus(
        nextAllowed.length > 0 && nextAllowed[0] ? nextAllowed[0] : "",
      );

      setOrdersResponse((prev: any) => {
        if (!prev || !prev.orders) return prev;
        return {
          ...prev,
          orders: prev.orders.map((o: any) =>
            o.id === updated.id || o.orderNumber === updated.orderNumber
              ? updated
              : o,
          ),
        };
      });

      setStatusFeedback({
        type: "success",
        text: `Order ${updated.orderNumber} fulfillment status updated to ${updated.orderStatus} successfully.`,
      });
      toast.success(
        `Order ${updated.orderNumber} status updated to ${updated.orderStatus}.`,
      );

      loadOrders(true);
    } catch (err) {
      setStatusFeedback({
        type: "error",
        text:
          (err as any)?.message || "Failed to update order fulfillment status.",
      });
      toast.error(
        (err as any)?.message || "Failed to update order fulfillment status.",
      );
    } finally {
      setStatusUpdating(false);
    }
  };

  // Reset pagination on filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, paymentFilter, dateFilter]);

  const isServerPaginated = Boolean(
    ordersResponse?.isLive && ordersResponse?.pagination,
  );
  const totalItems = isServerPaginated
    ? Number(ordersResponse.pagination.totalItems ?? filteredOrders.length)
    : filteredOrders.length;
  const totalPages = isServerPaginated
    ? Math.max(1, Number(ordersResponse.pagination.totalPages ?? 1))
    : Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const paginatedOrders = useMemo(() => {
    if (isServerPaginated) return filteredOrders;
    const start = (currentPage - 1) * pageSize;
    return filteredOrders.slice(start, start + pageSize);
  }, [isServerPaginated, filteredOrders, currentPage, pageSize]);

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    statusFilter !== "all" ||
    paymentFilter !== "all" ||
    dateFilter !== "all";

  const handleClearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setPaymentFilter("all");
    setDateFilter("all");
    setCurrentPage(1);
  };

  // Summary KPI Calculations
  const totalOrdersCount = isServerPaginated ? totalItems : rawOrders.length;
  const pendingCount = rawOrders.filter((o: any) =>
    ["PENDING", "PROCESSING", "CONFIRMED"].includes(getOrderStatus(o)),
  ).length;
  const fulfilledCount = rawOrders.filter((o: any) =>
    ["SHIPPED", "DELIVERED"].includes(getOrderStatus(o)),
  ).length;
  const totalRevenue = rawOrders.reduce(
    (sum: number, o: any) => sum + Number(o.totalAmount || 0),
    0,
  );

  const orderColumns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "select",
        enableSorting: false,
        enableHiding: false,
        header: () => (
          <div className="flex items-center justify-center">
            <Checkbox
              checked={
                filteredOrders.length > 0 &&
                selectedOrderIds.length === filteredOrders.length
              }
              onCheckedChange={() => handleSelectAllVisible()}
              aria-label="Select all orders"
            />
          </div>
        ),
        cell: (ctx) => {
          const order = ctx.row.original;
          const id = order.id || order.orderNumber;
          return (
            <div className="flex items-center justify-center">
              <Checkbox
                checked={selectedOrderIds.includes(id)}
                onCheckedChange={() => handleToggleSelectOrder(id)}
                aria-label={`Select order ${order.orderNumber}`}
              />
            </div>
          );
        },
      },
      {
        id: "orderNumber",
        header: "Order Number",
        accessorFn: (row) => row.orderNumber || "",
        cell: (ctx) => (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground">
            {ctx.row.original.orderNumber}
          </code>
        ),
      },
      {
        id: "date",
        header: "Date",
        accessorFn: (row) => row.createdAt || "",
        sortingFn: "datetime",
        cell: (ctx) => (
          <span className="whitespace-nowrap text-muted-foreground">
            {formatOrderDate(ctx.row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "customer",
        header: "Customer / Recipient",
        accessorFn: (row) => getRecipient(row),
        cell: (ctx) => {
          const order = ctx.row.original;
          const city = getCity(order);
          const state = getState(order);
          return (
            <div>
              <div className="font-medium text-foreground">
                {getRecipient(order)}
              </div>
              <div className="text-xs text-muted-foreground">
                {city && state ? `${city}, ${state}` : city || state || "India"}
              </div>
            </div>
          );
        },
      },
      {
        id: "items",
        header: "Items",
        accessorFn: (row) => getItemCount(row),
        cell: (ctx) => {
          const itemCount = getItemCount(ctx.row.original);
          return (
            <span className="tabular-nums text-muted-foreground">
              {itemCount} unit{itemCount !== 1 ? "s" : ""}
            </span>
          );
        },
      },
      {
        id: "subtotal",
        header: "Subtotal",
        accessorFn: (row) => Number(row.subtotal || 0),
        cell: (ctx) => (
          <span className="tabular-nums text-muted-foreground">
            {formatINR(ctx.row.original.subtotal)}
          </span>
        ),
      },
      {
        id: "total",
        header: "Total Amount",
        accessorFn: (row) => Number(row.totalAmount || 0),
        cell: (ctx) => (
          <span className="font-semibold tabular-nums text-foreground">
            {formatINR(ctx.row.original.totalAmount)}
          </span>
        ),
      },
      {
        id: "orderStatus",
        header: "Order Status",
        accessorFn: (row) => getOrderStatus(row),
        cell: (ctx) => (
          <StatusBadge status={getOrderStatus(ctx.row.original)} />
        ),
      },
      {
        id: "paymentStatus",
        header: "Payment Status",
        accessorFn: (row) => getPaymentStatus(row),
        cell: (ctx) => (
          <StatusBadge status={getPaymentStatus(ctx.row.original)} />
        ),
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: (ctx) => {
          const order = ctx.row.original;
          return (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleOpenOrder(order)}
                data-testid={`inspect-order-${order.orderNumber}`}
              >
                Details
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => {
                  setInvoiceOrder(order);
                  setShowInvoiceModal(true);
                }}
                title="View Commercial Invoice"
                aria-label={`View Commercial Invoice for ${order.orderNumber}`}
                data-testid={`invoice-order-${order.orderNumber}`}
              >
                <ReceiptText className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          );
        },
      },
    ],
    [
      filteredOrders.length,
      selectedOrderIds,
      handleSelectAllVisible,
      handleToggleSelectOrder,
      handleOpenOrder,
    ],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Orders & Fulfillment"
        description="Track customer orders, inspect itemized pricing, and manage fulfillment status."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenManifestModal("Delhivery")}
              data-testid="open-dispatch-manifest-btn"
              title="Generate courier dispatch manifest for Delhivery or Blue Dart"
            >
              <Truck className="h-4 w-4" aria-hidden="true" />
              <span>
                Courier Dispatch Manifest{" "}
                {selectedOrderIds.length > 0
                  ? `(${selectedOrderIds.length})`
                  : ""}
              </span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => loadOrders(true)}
              disabled={loading || refreshing}
              data-testid="refresh-orders-btn"
              title="Refresh orders"
            >
              <RefreshCw
                className={cn("h-4 w-4", refreshing && "animate-spin")}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
          </>
        }
      />

      {error && (
        <ErrorState
          compact
          title="Could not load orders."
          message={error}
          onRetry={() => loadOrders(true)}
        />
      )}

      {/* Summary KPI Grid */}
      {rawOrders.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Total Orders"
            value={totalOrdersCount.toLocaleString()}
            icon={Package}
          />
          <StatCard
            label="Pending Fulfillment"
            value={pendingCount.toLocaleString()}
            changeTone={pendingCount > 0 ? "neutral" : "positive"}
            icon={Clock}
          />
          <StatCard
            label="Dispatched / Delivered"
            value={fulfilledCount.toLocaleString()}
            changeTone="positive"
            icon={Truck}
          />
          <StatCard
            label="Gross Value"
            value={formatINR(totalRevenue)}
            icon={IndianRupee}
          />
        </div>
      )}

      {/* Bulk Selection Bar */}
      {selectedOrderIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
          <div className="flex items-center gap-3">
            <CheckCircle2
              className="h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="font-medium text-foreground">
              {selectedOrderIds.length} orders selected
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedOrderIds([])}
            >
              Clear Selection
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => handleOpenManifestModal("Delhivery")}
              data-testid="generate-delhivery-manifest-btn"
            >
              <Truck className="h-4 w-4" aria-hidden="true" />
              <span>Delhivery Manifest ({selectedOrderIds.length})</span>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => handleOpenManifestModal("Blue Dart")}
              data-testid="generate-bluedart-manifest-btn"
            >
              <Plane className="h-4 w-4" aria-hidden="true" />
              <span>Blue Dart Manifest ({selectedOrderIds.length})</span>
            </Button>
          </div>
        </div>
      )}

      {/* Search and Filters */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search by order number (e.g. VTX-...) or recipient..."
        searchLabel="Search orders"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={handleClearFilters}
        filters={
          <>
            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by order status"
            >
              <option value="all">All Order Statuses ({rawOrders.length})</option>
              <option value="PENDING">PENDING</option>
              <option value="CONFIRMED">CONFIRMED</option>
              <option value="PROCESSING">PROCESSING</option>
              <option value="SHIPPED">SHIPPED</option>
              <option value="OUT_FOR_DELIVERY">OUT FOR DELIVERY</option>
              <option value="DELIVERED">DELIVERED</option>
              <option value="CANCELLED">CANCELLED</option>
              <option value="REFUNDED">REFUNDED</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              aria-label="Filter by payment status"
            >
              <option value="all">All Payment Statuses</option>
              <option value="PENDING">Pending (COD)</option>
              <option value="PAID">Paid</option>
              <option value="FAILED">Failed</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              aria-label="Filter by order date"
              data-testid="filter-order-date"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="week">Last 7 Days</option>
              <option value="month">Last 30 Days</option>
            </select>
          </>
        }
      />

      {/* Orders DataTable */}
      <DataTable
        columns={orderColumns}
        data={paginatedOrders}
        loading={loading}
        skeletonRows={8}
        error={error}
        onRetry={() => loadOrders(true)}
        stickyHeader
        ariaLabel="Orders list"
        emptyTitle={
          rawOrders.length === 0
            ? "No Orders Placed Yet"
            : "No Matching Orders Found"
        }
        emptyDescription={
          rawOrders.length === 0
            ? "Customer checkout and procurement orders will appear here for fulfillment tracking."
            : `No orders match your active filters or search "${searchQuery}". Clear filters to view all orders.`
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
        getRowId={(row) => String(row.id || row.orderNumber)}
      />

      {/* Right-Side Sheet for Order Inspection & Status Update */}
      <Sheet
        open={Boolean(inspectingOrder)}
        onOpenChange={(open) => {
          if (!open) handleCloseOrder();
        }}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
          aria-labelledby="order-details-title"
        >
          {inspectingOrder && (
            <>
              <SheetHeader className="border-b border-border px-6 py-4 pr-12 text-left">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <SheetTitle id="order-details-title" className="text-lg">
                      Order Details: {inspectingOrder.orderNumber}
                    </SheetTitle>
                    <StatusBadge status={getOrderStatus(inspectingOrder)} />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="view-tax-invoice-btn"
                    onClick={() => {
                      setInvoiceOrder(inspectingOrder);
                      setShowInvoiceModal(true);
                    }}
                  >
                    <ReceiptText className="h-4 w-4" aria-hidden="true" />
                    <span>View Tax Invoice</span>
                  </Button>
                </div>
                <SheetDescription className="text-xs">
                  Order breakdown, fulfillment status updates, and billing audit
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {/* Section A: Order Summary */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    A. Order Summary &amp; Fulfillment Tracking
                  </h3>
                  <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">
                        Order Number
                      </div>
                      <code className="mt-0.5 inline-block rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                        {inspectingOrder.orderNumber}
                      </code>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">
                        Order Date
                      </div>
                      <div className="mt-0.5 text-foreground">
                        {new Date(inspectingOrder.createdAt).toLocaleString(
                          "en-IN",
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">
                        Payment Method &amp; Status
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <strong className="text-foreground">
                          {getPaymentMethod(inspectingOrder)}
                        </strong>
                        <StatusBadge
                          status={getPaymentStatus(inspectingOrder)}
                        />
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        Transaction Ref:{" "}
                        <code className="font-mono">
                          {inspectingOrder.paymentId ||
                            "COD / Direct Settlement"}
                        </code>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">
                        Carrier &amp; Tracking
                      </div>
                      <div className="mt-0.5 text-foreground">
                        {inspectingOrder.carrier || "Standard Dispatch"}{" "}
                        {inspectingOrder.trackingNumber
                          ? `(${inspectingOrder.trackingNumber})`
                          : "(Pending dispatch)"}
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-border pt-3 text-sm">
                    <div className="text-xs font-medium text-muted-foreground">
                      Shipping Recipient &amp; Delivery Destination
                    </div>
                    <div className="mt-1 font-semibold text-foreground">
                      {getRecipient(inspectingOrder)}
                    </div>
                    <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      Phone: {getPhone(inspectingOrder)}
                      <br />
                      {getLine1(inspectingOrder)}
                      {getLine2(inspectingOrder) &&
                        `, ${getLine2(inspectingOrder)}`}
                      <br />
                      {getCity(inspectingOrder)}, {getState(inspectingOrder)} -{" "}
                      {getPostalCode(inspectingOrder)},{" "}
                      {getCountry(inspectingOrder)}
                    </div>
                  </div>
                </section>

                {/* Section B: Order Items */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    B. Order Items Snapshot
                  </h3>
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead className="border-b border-border bg-muted/60 text-xs uppercase text-muted-foreground">
                        <tr>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Product &amp; SKU
                          </th>
                          <th scope="col" className="px-3 py-2 font-semibold">Qty</th>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Unit Price
                          </th>
                          <th scope="col" className="px-3 py-2 text-right font-semibold">
                            Item Total
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(inspectingOrder.items || []).map(
                          (item: any, idx: number) => (
                            <tr key={item.id || idx}>
                              <td className="px-3 py-2.5">
                                <div className="font-medium text-foreground">
                                  {getItemName(item)}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  <code className="font-mono">
                                    {getItemSku(item)}
                                  </code>{" "}
                                  {getItemPack(item) &&
                                    `• ${getItemPack(item)}`}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 tabular-nums">
                                {item.quantity}
                              </td>
                              <td className="px-3 py-2.5 tabular-nums">
                                {formatINR(item.unitPrice)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-foreground">
                                {formatINR(item.lineTotal || 0)}
                              </td>
                            </tr>
                          ),
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Section C: Price and Discount Breakdown */}
                <section className="space-y-2 rounded-lg border border-border bg-card p-4 text-sm">
                  <h3 className="mb-2 text-sm font-semibold text-foreground">
                    C. Authoritative Price &amp; Discount Breakdown
                  </h3>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">
                      Subtotal (before discounts)
                    </span>
                    <span className="tabular-nums text-foreground">
                      {formatINR(inspectingOrder.subtotal || 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">
                      Item-level Discounts
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {inspectingOrder.itemDiscount
                        ? `₹${Number(inspectingOrder.itemDiscount).toFixed(2)}`
                        : "₹0.00"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">
                      Order-level Discount
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {inspectingOrder.orderDiscount
                        ? `₹${Number(inspectingOrder.orderDiscount).toFixed(2)}`
                        : "₹0.00"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">
                      Coupon / Promotion Code
                    </span>
                    <span className="text-muted-foreground">
                      {inspectingOrder.couponCode || "None Applied"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">
                      Shipping Charge
                    </span>
                    <span
                      className={cn(
                        "tabular-nums",
                        Number(inspectingOrder.shippingFee || 0) === 0
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-foreground",
                      )}
                    >
                      {formatINR(inspectingOrder.shippingFee || 0)}
                      {Number(inspectingOrder.shippingFee || 0) === 0
                        ? " (Free Shipping)"
                        : ""}
                    </span>
                  </div>
                  {Number(inspectingOrder.taxAmount || 0) > 0 && (
                    <div className="flex justify-between text-muted-foreground">
                      <span>Legacy Tax (Historical Record)</span>
                      <span className="tabular-nums">
                        {formatINR(inspectingOrder.taxAmount || 0)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-border pt-2 font-semibold text-foreground">
                    <span>Authoritative Order Total</span>
                    <span className="tabular-nums">
                      {formatINR(inspectingOrder.totalAmount || 0)}
                    </span>
                  </div>
                </section>

                {/* Section D: Fulfillment Lifecycle & Status Transition */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      D. Fulfillment Lifecycle &amp; Status Transition
                    </h3>
                    <StatusBadge
                      status={getOrderStatus(inspectingOrder)}
                      label={`Current: ${getOrderStatus(inspectingOrder)}`}
                    />
                  </div>

                  {statusFeedback && (
                    <div
                      role="alert"
                      data-testid="order-status-feedback"
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-md border px-3 py-2.5 text-sm",
                        statusFeedback.type === "success"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-foreground"
                          : "border-destructive/40 bg-destructive/10 text-foreground",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        {statusFeedback.type === "success" ? (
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
                        <span>{statusFeedback.text}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStatusFeedback(null)}
                        aria-label="Dismiss feedback"
                        className="rounded p-1 text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {(() => {
                    const currentSt = getOrderStatus(inspectingOrder);
                    const allowedOptions =
                      ALLOWED_STATUS_TRANSITIONS[currentSt] || [];
                    const isTerminal = allowedOptions.length === 0;

                    if (isTerminal) {
                      return (
                        <div className="flex items-start gap-2 rounded-md border border-border bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
                          <Info
                            className="mt-0.5 h-4 w-4 shrink-0"
                            aria-hidden="true"
                          />
                          <div>
                            <strong className="text-foreground">
                              Terminal State Reached:
                            </strong>{" "}
                            This order is marked as{" "}
                            <code className="font-mono">{currentSt}</code>. No
                            further fulfillment transitions are permitted.
                          </div>
                        </div>
                      );
                    }

                    return (
                      <form onSubmit={handleUpdateStatus} className="space-y-4">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <Label htmlFor="target-order-status">
                              Target Fulfillment Status *
                            </Label>
                            <select
                              id="target-order-status"
                              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              data-testid="target-status-select"
                              value={targetStatus}
                              onChange={(e) => setTargetStatus(e.target.value)}
                              disabled={statusUpdating}
                              required
                            >
                              {allowedOptions.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1.5">
                            <Label htmlFor="order-carrier">
                              Logistics Carrier
                            </Label>
                            <Input
                              id="order-carrier"
                              type="text"
                              data-testid="carrier-input"
                              placeholder="e.g. Blue Dart, Delhivery, DTDC"
                              value={carrierInput}
                              onChange={(e) => setCarrierInput(e.target.value)}
                              disabled={statusUpdating}
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label htmlFor="order-tracking-num">
                              Waybill / Tracking Number
                            </Label>
                            <Input
                              id="order-tracking-num"
                              type="text"
                              data-testid="tracking-input"
                              placeholder="e.g. BLD-9876543210"
                              value={trackingNumberInput}
                              onChange={(e) =>
                                setTrackingNumberInput(e.target.value)
                              }
                              disabled={statusUpdating}
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label htmlFor="order-payment-status">
                              Payment Settlement Status
                            </Label>
                            <select
                              id="order-payment-status"
                              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              data-testid="order-payment-status-select"
                              value={paymentStatusInput}
                              onChange={(e) =>
                                setPaymentStatusInput(e.target.value)
                              }
                              disabled={statusUpdating}
                            >
                              <option value="PENDING">
                                PENDING (Awaiting Settlement)
                              </option>
                              <option value="PAID">
                                PAID (Settled via COD/Gateway)
                              </option>
                              <option value="FAILED">
                                FAILED (Transaction Aborted)
                              </option>
                            </select>
                          </div>

                          <div className="space-y-1.5 sm:col-span-2">
                            <Label htmlFor="order-fulfillment-notes">
                              Fulfillment Notes / Remarks
                            </Label>
                            <Input
                              id="order-fulfillment-notes"
                              type="text"
                              data-testid="notes-input"
                              placeholder="e.g. Dispatched from Bengaluru Central Hub"
                              value={notesInput}
                              onChange={(e) => setNotesInput(e.target.value)}
                              disabled={statusUpdating}
                            />
                          </div>
                        </div>

                        <div className="flex justify-end">
                          <Button
                            type="submit"
                            data-testid="update-order-status-btn"
                            disabled={statusUpdating || !targetStatus}
                          >
                            {statusUpdating
                              ? "Updating Status..."
                              : `Update Status to ${targetStatus || "..."}`}
                          </Button>
                        </div>
                      </form>
                    );
                  })()}
                </section>

                {/* Section E: Discount Adjustment (Read-Only Guardrail) */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h3 className="text-sm font-semibold text-foreground">
                    E. Order Adjustment &amp; Discount Management
                  </h3>
                  <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-muted-foreground">
                    <Lock
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                      aria-hidden="true"
                    />
                    <div>
                      <strong className="text-foreground">
                        Order Ledger Policy:
                      </strong>{" "}
                      Recorded order line items and pricing are preserved
                      immutably for ledger integrity.
                    </div>
                  </div>
                </section>
              </div>

              <SheetFooter className="border-t border-border px-6 py-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCloseOrder}
                >
                  Close Order Details
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Courier Dispatch Manifest Dialog */}
      <Dialog
        open={isManifestModalOpen}
        onOpenChange={(open) => setIsManifestModalOpen(open)}
      >
        <DialogContent className="flex max-h-[90vh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b border-border px-6 py-4">
            <DialogTitle
              id="courier-manifest-title"
              className="flex items-center gap-2"
            >
              <Truck className="h-5 w-5 text-primary" aria-hidden="true" />
              <span>Courier Dispatch Manifest: {selectedCourier}</span>
            </DialogTitle>
            <DialogDescription>
              Generate carrier handover documentation and bulk CSV dispatch sheets.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/50 px-3.5 py-3 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <strong className="text-foreground">
                  Carrier Logistics Export &amp; Handover Manifest:
                </strong>
                <div className="mt-1">
                  Generates standardized dispatch documentation and CSV sheets
                  for <strong>{selectedCourier}</strong>. Order statuses remain
                  unchanged until fulfillment is updated.
                </div>
              </div>
            </div>

            {manifestNotice && (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-foreground">
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <span>{manifestNotice}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Select Logistics Carrier:
              </span>
              <Button
                type="button"
                size="sm"
                variant={selectedCourier === "Delhivery" ? "default" : "outline"}
                onClick={() => handleOpenManifestModal("Delhivery")}
                data-testid="select-carrier-delhivery"
              >
                <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delhivery Logistics</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant={selectedCourier === "Blue Dart" ? "default" : "outline"}
                onClick={() => handleOpenManifestModal("Blue Dart")}
                data-testid="select-carrier-bluedart"
              >
                <Plane className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Blue Dart Express</span>
              </Button>
            </div>

            {manifestGenerating ? (
              <div className="py-10 text-center text-sm text-muted-foreground" role="status">
                Validating consignee postal codes and generating manifest data...
              </div>
            ) : !manifestData ? (
              <EmptyState
                icon={<Truck className="h-5 w-5" />}
                title="No eligible orders available"
                description="Select non-cancelled orders or broaden your current filter to build a manifest."
              />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <StatCard
                    label="Manifest Number"
                    value={
                      <code className="font-mono text-sm">
                        {manifestData.manifest.manifestId}
                      </code>
                    }
                  />
                  <StatCard
                    label="Total Consignments"
                    value={manifestData.manifest.totalOrders}
                  />
                  <StatCard
                    label="Total Packages"
                    value={`${manifestData.manifest.totalPackages} Units`}
                  />
                  <StatCard
                    label="Declared Value"
                    value={formatINR(manifestData.manifest.totalValue)}
                  />
                </div>

                {selectedCourier === "Blue Dart" &&
                  manifestData.manifest.items.some(
                    (it) => !it.weightKg || it.weightKg <= 0,
                  ) && (
                    <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-foreground">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                        aria-hidden="true"
                      />
                      <div>
                        <strong>Blue Dart Weight Requirement:</strong> One or
                        more consignments are missing parcel weight (KG).
                        Configure a Default Package Weight in Settings or
                        specify order item weights before export.
                      </div>
                    </div>
                  )}

                <div className="max-h-[300px] overflow-auto rounded-lg border border-border">
                  <table
                    className="w-full border-collapse text-left text-sm"
                    aria-label="Manifest consignments preview"
                  >
                    <thead className="sticky top-0 border-b border-border bg-muted/90 text-xs uppercase text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-semibold">Order #</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Consignee</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Destination</th>
                        <th scope="col" className="px-3 py-2 font-semibold">PIN Code</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Items</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Payment</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Value</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Weight</th>
                        <th scope="col" className="px-3 py-2 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-card">
                      {manifestData.manifest.items.map((item) => (
                        <tr key={item.orderId}>
                          <td className="px-3 py-2">
                            <code className="font-mono text-xs">
                              {item.orderNumber}
                            </code>
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-medium">
                              {item.customerName || "—"}
                            </div>
                            <div
                              className={cn(
                                "text-xs",
                                item.missingFields.includes(
                                  "Valid 10-digit Phone",
                                )
                                  ? "text-destructive"
                                  : "text-muted-foreground",
                              )}
                            >
                              {item.phone || "Missing Phone"}
                              {item.missingFields.includes(
                                "Valid 10-digit Phone",
                              ) && " (Invalid 10-digit)"}
                            </div>
                          </td>
                          <td className="max-w-[200px] px-3 py-2 text-xs text-muted-foreground">
                            {item.shippingAddress}, {item.city}, {item.state}
                          </td>
                          <td className="px-3 py-2">
                            <code className="font-mono text-xs">
                              {item.postalCode || "—"}
                            </code>
                          </td>
                          <td className="max-w-[200px] px-3 py-2 text-xs text-muted-foreground">
                            {item.productSummary}
                          </td>
                          <td className="px-3 py-2">
                            <StatusBadge
                              tone={item.isPrepaid ? "success" : "warning"}
                              label={item.paymentMethod}
                            />
                          </td>
                          <td className="px-3 py-2 font-semibold tabular-nums">
                            {formatINR(item.orderValue)}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {item.weightKg && item.weightKg > 0 ? (
                              <span>{Number(item.weightKg).toFixed(2)} kg</span>
                            ) : (
                              <StatusBadge tone="danger" label="Missing" />
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {item.isValid ? (
                              <StatusBadge tone="success" label="Ready" />
                            ) : (
                              <StatusBadge
                                tone="danger"
                                label={`Missing: ${item.missingFields.join(", ")}`}
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Handover Verification Block */}
                <div className="rounded-lg border border-dashed border-border bg-muted/30 p-4 text-sm">
                  <div className="flex flex-wrap justify-between gap-4">
                    {(() => {
                      const consignorInfo =
                        manifestData?.manifest?.consignor ||
                        getConsignorSettings();
                      return (
                        <div>
                          <div className="font-semibold text-foreground">
                            Consignor (Shipper):
                          </div>
                          <div className="font-medium text-foreground">
                            {consignorInfo.companyName}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {consignorInfo.warehouseAddress}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            Phone: {consignorInfo.phone}
                          </div>
                        </div>
                      );
                    })()}
                    <div className="text-right">
                      <div className="font-semibold text-foreground">
                        Handover Verification:
                      </div>
                      <div className="mt-5 text-xs text-muted-foreground">
                        _________________________________ &nbsp;&nbsp;
                        _________________________________
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        Warehouse Dispatcher Signature &nbsp;&nbsp;&nbsp;&nbsp;{" "}
                        {selectedCourier} Pickup Associate
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-6 py-4 sm:justify-between">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsManifestModalOpen(false)}
            >
              Close
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={handlePrintManifest}
                disabled={!manifestData || manifestGenerating}
                data-testid="print-manifest-btn"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Print Dispatch Manifest</span>
              </Button>

              <Button
                type="button"
                onClick={handleDownloadManifestCsv}
                disabled={!manifestData || manifestGenerating}
                data-testid="download-manifest-csv-btn"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download {selectedCourier} CSV Manifest</span>
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Commercial Invoice Dialog */}
      <Dialog
        open={Boolean(showInvoiceModal && invoiceOrder)}
        onOpenChange={(open) => {
          if (!open) {
            setShowInvoiceModal(false);
            setInvoiceOrder(null);
          }
        }}
      >
        <DialogContent className="adm-invoice-modal-content flex max-h-[90vh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
          {invoiceOrder && (
            <>
              <DialogHeader className="adm-no-print border-b border-border px-6 py-4 pr-12">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <DialogTitle
                    id="invoice-modal-title"
                    className="flex items-center gap-2"
                  >
                    <ReceiptText
                      className="h-5 w-5 text-primary"
                      aria-hidden="true"
                    />
                    <span>
                      Commercial Invoice: INV-{invoiceOrder.orderNumber}
                    </span>
                  </DialogTitle>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => window.print()}
                    data-testid="print-invoice-btn"
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>Print / Download PDF</span>
                  </Button>
                </div>
                <DialogDescription className="sr-only">
                  Printable commercial invoice for {invoiceOrder.orderNumber}
                </DialogDescription>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto p-6">
                <div className="adm-invoice-sheet rounded-lg border border-border bg-card p-6 text-foreground">
                  <div className="adm-invoice-header-row">
                    <div className="adm-invoice-brand">
                      <h2>VERTEX E-COMMERCE</h2>
                      <div className="adm-invoice-tagline">
                        Industrial Fasteners &amp; Electronic Components
                      </div>
                      <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Plot 42, Electronic City Phase 1, Hosur Road
                        <br />
                        Bengaluru, Karnataka - 560100, India
                        <br />
                        <strong>CIN:</strong> U31909KA2024PTC189012 &nbsp;|&nbsp;{" "}
                        <strong>PAN:</strong> AABCV1234F &nbsp;|&nbsp;{" "}
                        <strong>Support:</strong> billing@vertex.local
                      </div>
                    </div>

                    <div className="adm-invoice-meta-top">
                      <Badge variant="outline">COMMERCIAL INVOICE</Badge>
                      <div className="mt-1 text-sm">
                        <strong>Invoice No:</strong>{" "}
                        <code>INV-{invoiceOrder.orderNumber}</code>
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        <strong>Invoice Date:</strong>{" "}
                        {new Date(invoiceOrder.createdAt).toLocaleDateString(
                          "en-IN",
                          { day: "numeric", month: "short", year: "numeric" },
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        <strong>Order ID:</strong> {invoiceOrder.orderNumber}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        <strong>Delivery Destination:</strong>{" "}
                        {invoiceOrder.shippingState || "Karnataka"}
                      </div>
                    </div>
                  </div>

                  <div className="adm-invoice-entity-grid">
                    <div className="adm-invoice-entity-block">
                      <h4>Bill To / Buyer</h4>
                      <strong className="text-sm">
                        {invoiceOrder.customer?.fullName ||
                          invoiceOrder.shippingRecipient ||
                          "Valued Customer"}
                      </strong>
                      {invoiceOrder.customer?.companyName && (
                        <div className="text-xs text-muted-foreground">
                          {invoiceOrder.customer.companyName}
                        </div>
                      )}
                      {invoiceOrder.customer?.gstin ? (
                        <div className="mt-1 text-xs">
                          <strong>Business Ref / Tax ID (Legacy):</strong>{" "}
                          {invoiceOrder.customer.gstin}
                        </div>
                      ) : null}
                      <div className="mt-0.5 text-xs">
                        <strong>Email:</strong>{" "}
                        {invoiceOrder.customer?.email ||
                          invoiceOrder.user?.email ||
                          "—"}
                      </div>
                      <div className="mt-0.5 text-xs">
                        <strong>Contact:</strong>{" "}
                        {invoiceOrder.shippingPhone || "—"}
                      </div>
                    </div>

                    <div className="adm-invoice-entity-block">
                      <h4>Ship To / Delivery Destination</h4>
                      <strong className="text-sm">
                        {invoiceOrder.shippingRecipient || "Valued Customer"}
                      </strong>
                      <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {invoiceOrder.shippingLine1}
                        {invoiceOrder.shippingLine2 &&
                          `, ${invoiceOrder.shippingLine2}`}
                        <br />
                        {invoiceOrder.shippingCity},{" "}
                        {invoiceOrder.shippingState} -{" "}
                        {invoiceOrder.shippingPostalCode}
                        <br />
                        {invoiceOrder.shippingCountry || "India"}
                      </div>
                      <div className="mt-1 text-xs">
                        <strong>Carrier:</strong>{" "}
                        {invoiceOrder.carrier || "Standard Dispatch"}{" "}
                        {invoiceOrder.trackingNumber &&
                          `(${invoiceOrder.trackingNumber})`}
                      </div>
                    </div>
                  </div>

                  <div className="adm-invoice-table-wrap">
                    <table
                      className="adm-invoice-table"
                      aria-label="Commercial invoice items"
                    >
                      <thead>
                        <tr>
                          <th scope="col" style={{ width: 40 }}>#</th>
                          <th scope="col">Description of Goods</th>
                          <th scope="col">HSN/SAC</th>
                          <th scope="col" style={{ textAlign: "center" }}>Qty</th>
                          <th scope="col" style={{ textAlign: "right" }}>Unit Price</th>
                          <th scope="col" style={{ textAlign: "right" }}>Total (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(invoiceOrder.items || []).map(
                          (item: any, idx: number) => (
                            <tr key={item.id || idx}>
                              <td>{idx + 1}</td>
                              <td>
                                <strong>
                                  {item.productName || "Component"}
                                </strong>
                                <div className="text-xs text-muted-foreground">
                                  SKU: <code>{item.sku || "SKU-GEN"}</code>{" "}
                                  {item.packSize && `• ${item.packSize}`}
                                </div>
                              </td>
                              <td>
                                <code>{item.hsnCode || "8482"}</code>
                              </td>
                              <td style={{ textAlign: "center" }}>
                                {item.quantity}
                              </td>
                              <td style={{ textAlign: "right" }}>
                                ₹{Number(item.unitPrice).toFixed(2)}
                              </td>
                              <td style={{ textAlign: "right" }}>
                                <strong>
                                  ₹{Number(item.lineTotal || 0).toFixed(2)}
                                </strong>
                              </td>
                            </tr>
                          ),
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="adm-invoice-summary-grid">
                    <div className="adm-invoice-summary-box">
                      <div className="adm-invoice-summary-row">
                        <span>Items Subtotal:</span>
                        <strong>
                          ₹{Number(invoiceOrder.subtotal || 0).toFixed(2)}
                        </strong>
                      </div>

                      {Number(invoiceOrder.taxAmount || 0) > 0 && (
                        <div className="adm-invoice-summary-row text-xs text-muted-foreground">
                          <span>Legacy Tax (Historical Record):</span>
                          <span>
                            ₹{Number(invoiceOrder.taxAmount).toFixed(2)}
                          </span>
                        </div>
                      )}

                      <div className="adm-invoice-summary-row">
                        <span>Shipping &amp; Logistics:</span>
                        <span>
                          {Number(invoiceOrder.shippingFee || 0) === 0
                            ? "FREE"
                            : `₹${Number(invoiceOrder.shippingFee).toFixed(2)}`}
                        </span>
                      </div>

                      {Number(invoiceOrder.discountAmount || 0) > 0 && (
                        <div className="adm-invoice-summary-row text-emerald-700 dark:text-emerald-400">
                          <span>
                            Discount{invoiceOrder.couponCode ? ` (${invoiceOrder.couponCode})` : ""}:
                          </span>
                          <span>
                            -₹{Number(invoiceOrder.discountAmount).toFixed(2)}
                          </span>
                        </div>
                      )}

                      <div className="adm-invoice-summary-row adm-invoice-summary-total">
                        <span>Total Invoice Value:</span>
                        <span>
                          ₹{Number(invoiceOrder.totalAmount || 0).toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="adm-invoice-footer-notes">
                    <strong>Declaration &amp; Terms:</strong>
                    <br />
                    1. We declare that this invoice shows the actual price of
                    the goods described and that all particulars are true and
                    correct.
                    <br />
                    2. Goods once sold are subject to VERTEX return policies for
                    defective hardware within 14 days of receipt.
                    <br />
                    3. This is an authorized computer-generated commercial
                    invoice. No physical signature is required.
                  </div>
                </div>
              </div>

              <DialogFooter className="adm-no-print border-t border-border px-6 py-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowInvoiceModal(false);
                    setInvoiceOrder(null);
                  }}
                >
                  Close Invoice
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
