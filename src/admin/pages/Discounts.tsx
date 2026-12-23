import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Tag,
  RefreshCw,
  Plus,
  Eye,
  Pencil,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Clock,
  TrendingUp,
  IndianRupee,
  Truck,
  Zap,
  Building2,
} from "lucide-react";
import { formatINR } from "../utils/formatters";
import {
  getAdminCoupons,
  createAdminCoupon,
  updateAdminCoupon,
  deleteAdminCoupon,
  toggleAdminCouponStatus,
  extendAdminCouponExpiry,
  getAdminCouponMetrics,
  getAdminCouponRedemptions,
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

export interface StoredCouponItem {
  id: string;
  code: string;
  name: string;
  campaignName?: string;
  description?: string;
  category: "college_promotion" | "general_promotion" | "seasonal_sale" | "regular" | string;
  promotionType?: "limited_time_unlimited" | "one_time_per_customer" | "standard" | string;
  durationPreset?: string;
  isUnlimited?: boolean;
  discountType: "percentage" | "fixed" | "free_shipping";
  discountValue: number;
  minOrderAmount: number;
  maxDiscountAmount?: number;
  totalUsageLimit: number;
  totalUsesLimit?: number;
  usageLimitPerCustomer: number;
  perCustomerLimit?: number;
  timesUsed: number;
  startDate: string;
  validFrom?: string;
  expiryDate?: string;
  validUntil?: string;
  remainingValidity?: string;
  eligibleProducts: string[];
  eligibleCategories: string[];
  status: "active" | "inactive" | "expired" | "scheduled" | string;
  createdAt: string;
}

export interface CouponMetrics {
  totalCoupons: number;
  activeCoupons: number;
  expiredCoupons: number;
  inactiveCoupons: number;
  scheduledCoupons?: number;
  collegeCoupons?: number;
  generalPromotions?: number;
  totalRedemptions: number;
  totalDiscountsGiven: number;
}

const DEFAULT_METRICS: CouponMetrics = {
  totalCoupons: 0,
  activeCoupons: 0,
  expiredCoupons: 0,
  inactiveCoupons: 0,
  scheduledCoupons: 0,
  collegeCoupons: 0,
  generalPromotions: 0,
  totalRedemptions: 0,
  totalDiscountsGiven: 0,
};

const DURATION_PRESETS = [
  { id: "1_day", label: "1 Day" },
  { id: "7_days", label: "7 Days" },
  { id: "15_days", label: "15 Days" },
  { id: "30_days", label: "30 Days" },
  { id: "3_months", label: "3 Months" },
  { id: "6_months", label: "6 Months" },
  { id: "custom", label: "Custom Date" },
] as const;

function computeExpiryFromPreset(startDateStr: string, presetId: string): string {
  if (presetId === "custom") return "";
  const base = startDateStr ? new Date(`${startDateStr}T00:00:00`) : new Date();
  const d = new Date(base);
  switch (presetId) {
    case "1_day":
      d.setDate(d.getDate() + 1);
      break;
    case "7_days":
      d.setDate(d.getDate() + 7);
      break;
    case "15_days":
      d.setDate(d.getDate() + 15);
      break;
    case "30_days":
      d.setDate(d.getDate() + 30);
      break;
    case "3_months":
      d.setMonth(d.getMonth() + 3);
      break;
    case "6_months":
      d.setMonth(d.getMonth() + 6);
      break;
    default:
      return "";
  }
  return d.toISOString().slice(0, 10);
}

function getValidityBadge(c: StoredCouponItem): {
  text: string;
  tone: "success" | "warning" | "danger" | "neutral";
} {
  if (c.remainingValidity) {
    const text = c.remainingValidity;
    if (text.includes("Expired")) return { text, tone: "danger" };
    if (text.includes("Scheduled")) return { text, tone: "warning" };
    if (text.includes("remaining")) {
      const isUrgent = text.startsWith("1 ") || text.startsWith("2 ") || text.startsWith("0 ");
      return { text, tone: isUrgent ? "warning" : "success" };
    }
    return { text, tone: "neutral" };
  }

  const now = Date.now();
  const start = c.startDate || c.validFrom ? new Date(c.startDate || c.validFrom!).getTime() : null;
  const expiry =
    c.expiryDate || c.validUntil ? new Date(c.expiryDate || c.validUntil!).getTime() : null;

  if (start && start > now) {
    const days = Math.ceil((start - now) / (1000 * 60 * 60 * 24));
    return { text: `Scheduled (${days}d)`, tone: "warning" };
  }
  if (expiry) {
    if (expiry < now) {
      const days = Math.max(1, Math.floor((now - expiry) / (1000 * 60 * 60 * 24)));
      return { text: `Expired (${days}d ago)`, tone: "danger" };
    }
    const days = Math.ceil((expiry - now) / (1000 * 60 * 60 * 24));
    return { text: `${days} days remaining`, tone: days <= 3 ? "warning" : "success" };
  }
  return { text: "No Expiry", tone: "neutral" };
}

export default function Discounts() {
  const toast = useToast();

  // State
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [coupons, setCoupons] = useState<StoredCouponItem[]>([]);
  const [metrics, setMetrics] = useState<CouponMetrics>(DEFAULT_METRICS);
  const [totalItems, setTotalItems] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [promotionTypeFilter, setPromotionTypeFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");

  // Modals
  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null);
  const [editingCoupon, setEditingCoupon] = useState<StoredCouponItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Form Fields
  const [formCode, setFormCode] = useState("");
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formCategory, setFormCategory] = useState<string>("college_promotion");
  const [formPromotionType, setFormPromotionType] = useState<string>("limited_time_unlimited");
  const [formDurationPreset, setFormDurationPreset] = useState<string>("30_days");
  const [formIsUnlimited, setFormIsUnlimited] = useState<boolean>(true);
  const [formType, setFormType] = useState<"percentage" | "fixed" | "free_shipping">("percentage");
  const [formValue, setFormValue] = useState<string>("10");
  const [formMinOrder, setFormMinOrder] = useState<string>("0");
  const [formMaxDiscount, setFormMaxDiscount] = useState<string>("");
  const [formStartDate, setFormStartDate] = useState<string>("");
  const [formExpiryDate, setFormExpiryDate] = useState<string>("");
  const [formTotalLimit, setFormTotalLimit] = useState<string>("100");
  const [formPerCustomerLimit, setFormPerCustomerLimit] = useState<string>("1");
  const [formEligibleProducts, setFormEligibleProducts] = useState<string>("");
  const [formEligibleCategories, setFormEligibleCategories] = useState<string>("");
  const [formStatus, setFormStatus] = useState<"active" | "inactive">("active");

  // Extend Expiry Modal
  const [extendingCoupon, setExtendingCoupon] = useState<StoredCouponItem | null>(null);
  const [extendPreset, setExtendPreset] = useState<string>("30_days");
  const [extendCustomDate, setExtendCustomDate] = useState<string>("");
  const [submittingExtend, setSubmittingExtend] = useState(false);

  // Redemptions Viewer Drawer
  const [viewingRedemptionsFor, setViewingRedemptionsFor] = useState<StoredCouponItem | null>(null);
  const [redemptions, setRedemptions] = useState<any[]>([]);
  const [loadingRedemptions, setLoadingRedemptions] = useState(false);

  // Delete Confirmation Modal
  const [deletingCoupon, setDeletingCoupon] = useState<StoredCouponItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Fetch Coupons and Metrics
  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const [couponRes, metricsRes] = await Promise.all([
          getAdminCoupons({
            search: searchQuery || undefined,
            status: statusFilter !== "all" ? statusFilter : undefined,
            category: categoryFilter !== "all" ? categoryFilter : undefined,
            promotionType: promotionTypeFilter !== "all" ? promotionTypeFilter : undefined,
            discountType: typeFilter !== "all" ? typeFilter : undefined,
            page,
            limit,
          }),
          getAdminCouponMetrics(),
        ]);

        if (couponRes && couponRes.success) {
          setCoupons(couponRes.coupons || []);
          setTotalItems(couponRes.total || (couponRes.coupons || []).length);
        }

        if (metricsRes && metricsRes.success && metricsRes.metrics) {
          setMetrics({ ...DEFAULT_METRICS, ...metricsRes.metrics });
        }
      } catch (err: any) {
        const msg = err.message || "Failed to load coupons.";
        setError(msg);
        toast.error(msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      searchQuery,
      statusFilter,
      categoryFilter,
      promotionTypeFilter,
      typeFilter,
      page,
      limit,
      toast,
    ],
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Quick Preset Selection Helper
  const handlePresetSelect = (presetId: string, currentStart: string = formStartDate) => {
    setFormDurationPreset(presetId);
    if (presetId !== "custom") {
      const calculatedExpiry = computeExpiryFromPreset(currentStart, presetId);
      setFormExpiryDate(calculatedExpiry);
    }
  };

  // Open Create Modal
  const openCreateModal = (presetCategory: string = "college_promotion") => {
    setModalMode("create");
    setEditingCoupon(null);
    setFormError(null);
    setFormCode("");
    setFormName("");
    setFormDesc("");
    setFormCategory(presetCategory);
    setFormPromotionType(
      presetCategory === "college_promotion" ? "limited_time_unlimited" : "one_time_per_customer",
    );
    setFormIsUnlimited(true);
    setFormType("percentage");
    setFormValue("15");
    setFormMinOrder("0");
    setFormMaxDiscount("");
    const today = new Date().toISOString().slice(0, 10);
    setFormStartDate(today);
    setFormDurationPreset("30_days");
    setFormExpiryDate(computeExpiryFromPreset(today, "30_days"));
    setFormTotalLimit("1000");
    setFormPerCustomerLimit("1");
    setFormEligibleProducts("");
    setFormEligibleCategories("");
    setFormStatus("active");
  };

  // Open Edit Modal
  const openEditModal = useCallback((c: StoredCouponItem) => {
    setModalMode("edit");
    setEditingCoupon(c);
    setFormError(null);
    setFormCode(c.code);
    setFormName(c.name || c.campaignName || c.code);
    setFormDesc(c.description || "");
    setFormCategory(c.category || "college_promotion");
    setFormPromotionType(c.promotionType || "standard");
    setFormIsUnlimited(Boolean(c.isUnlimited));
    setFormDurationPreset(c.durationPreset || "custom");
    setFormType(c.discountType);
    setFormValue(String(c.discountValue || 0));
    setFormMinOrder(String(c.minOrderAmount || 0));
    setFormMaxDiscount(c.maxDiscountAmount ? String(c.maxDiscountAmount) : "");
    setFormStartDate(c.startDate || c.validFrom ? (c.startDate || c.validFrom)!.slice(0, 10) : "");
    setFormExpiryDate(
      c.expiryDate || c.validUntil ? (c.expiryDate || c.validUntil)!.slice(0, 10) : "",
    );
    setFormTotalLimit(String(c.totalUsageLimit ?? c.totalUsesLimit ?? 100));
    setFormPerCustomerLimit(String(c.usageLimitPerCustomer ?? c.perCustomerLimit ?? 1));
    setFormEligibleProducts((c.eligibleProducts || []).join(", "));
    setFormEligibleCategories((c.eligibleCategories || []).join(", "));
    setFormStatus(c.status === "inactive" ? "inactive" : "active");
  }, []);

  // Close Form Modal
  const closeModal = () => {
    setModalMode(null);
    setEditingCoupon(null);
    setFormError(null);
  };

  // Handle Form Submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanCode = formCode.trim().toUpperCase();
    if (!cleanCode) {
      setFormError("Coupon code is required.");
      return;
    }

    const cleanName = formName.trim() || cleanCode;
    const numValue = Number(formValue || 0);

    if (formType !== "free_shipping" && (isNaN(numValue) || numValue <= 0)) {
      setFormError("Discount value must be greater than zero.");
      return;
    }

    if (formType === "percentage" && numValue > 100) {
      setFormError("Percentage discount cannot exceed 100%.");
      return;
    }

    const payload = {
      code: cleanCode,
      name: cleanName,
      campaignName: cleanName,
      description: formDesc.trim() || undefined,
      category: formCategory,
      promotionType: formPromotionType,
      durationPreset: formDurationPreset,
      isUnlimited: formIsUnlimited || formPromotionType === "limited_time_unlimited",
      discountType: formType,
      discountValue: formType === "free_shipping" ? 0 : numValue,
      minOrderAmount: Number(formMinOrder || 0),
      maxDiscountAmount: formMaxDiscount ? Number(formMaxDiscount) : undefined,
      startDate: formStartDate ? new Date(formStartDate).toISOString() : undefined,
      expiryDate: formExpiryDate ? new Date(`${formExpiryDate}T23:59:59`).toISOString() : undefined,
      totalUsageLimit:
        formIsUnlimited || formPromotionType === "limited_time_unlimited"
          ? 9999999
          : Number(formTotalLimit || 100),
      usageLimitPerCustomer: Number(formPerCustomerLimit || 1),
      eligibleProducts: formEligibleProducts
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      eligibleCategories: formEligibleCategories
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
      status: formStatus,
    };

    setSubmitting(true);
    try {
      if (modalMode === "create") {
        const res = await createAdminCoupon(payload);
        if (res && res.success) {
          toast.success(res.message || "Coupon created successfully!");
          closeModal();
          loadData();
        } else {
          setFormError(res?.error || "Failed to create coupon.");
        }
      } else if (modalMode === "edit" && editingCoupon) {
        const res = await updateAdminCoupon(editingCoupon.id, payload);
        if (res && res.success) {
          toast.success(res.message || "Coupon updated successfully!");
          closeModal();
          loadData();
        } else {
          setFormError(res?.error || "Failed to update coupon.");
        }
      }
    } catch (err: any) {
      setFormError(err.message || "Error saving coupon.");
    } finally {
      setSubmitting(false);
    }
  };

  // Open Extend Expiry Modal
  const openExtendModal = useCallback((c: StoredCouponItem) => {
    setExtendingCoupon(c);
    setExtendPreset("30_days");
    setExtendCustomDate("");
  }, []);

  // Handle Extend Expiry Submission
  const handleExtendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendingCoupon) return;
    setSubmittingExtend(true);

    try {
      let payload: any = {};
      if (extendPreset === "custom") {
        if (!extendCustomDate) {
          toast.error("Please select a new expiry date.");
          setSubmittingExtend(false);
          return;
        }
        payload = { newExpiryDate: new Date(`${extendCustomDate}T23:59:59`).toISOString() };
      } else {
        payload = { preset: extendPreset };
      }

      const res = await extendAdminCouponExpiry(extendingCoupon.id, payload);
      if (res && res.success) {
        toast.success(res.message || `Coupon '${extendingCoupon.code}' expiry extended.`);
        setExtendingCoupon(null);
        loadData();
      } else {
        toast.error(res?.error || "Failed to extend expiry.");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to extend coupon expiry.");
    } finally {
      setSubmittingExtend(false);
    }
  };

  // Toggle Active/Inactive Status
  const handleToggleStatus = useCallback(
    async (c: StoredCouponItem) => {
      const nextStatus = c.status === "active" ? "inactive" : "active";
      try {
        const res = await toggleAdminCouponStatus(c.id, nextStatus);
        if (res && res.success) {
          toast.success(`Coupon '${c.code}' is now ${nextStatus}.`);
          loadData();
        } else {
          toast.error(res?.error || "Failed to update status.");
        }
      } catch (err: any) {
        toast.error(err.message || "Failed to toggle coupon status.");
      }
    },
    [loadData, toast],
  );

  // Delete Coupon
  const confirmDelete = async () => {
    if (!deletingCoupon) return;
    setDeleting(true);
    try {
      const res = await deleteAdminCoupon(deletingCoupon.id);
      if (res && res.success) {
        toast.success(`Coupon '${deletingCoupon.code}' deleted.`);
        setDeletingCoupon(null);
        loadData();
      } else {
        toast.error(res?.error || "Failed to delete coupon.");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to delete coupon.");
    } finally {
      setDeleting(false);
    }
  };

  // View Redemptions Drawer
  const handleViewRedemptions = useCallback(
    async (c: StoredCouponItem) => {
      setViewingRedemptionsFor(c);
      setLoadingRedemptions(true);
      try {
        const res = await getAdminCouponRedemptions({ couponId: c.id, limit: 100 });
        if (res && res.success) {
          setRedemptions(res.redemptions || []);
        }
      } catch (err: any) {
        toast.error(err.message || "Failed to load coupon redemptions.");
      } finally {
        setLoadingRedemptions(false);
      }
    },
    [toast],
  );

  // Copy code helper
  const copyCode = useCallback(
    (code: string) => {
      navigator.clipboard?.writeText(code);
      toast.success(`Copied '${code}' to clipboard!`);
    },
    [toast],
  );

  const totalPages = Math.max(1, Math.ceil(totalItems / limit));
  const hasActiveFilters = Boolean(
    searchQuery ||
    statusFilter !== "all" ||
    categoryFilter !== "all" ||
    promotionTypeFilter !== "all" ||
    typeFilter !== "all",
  );

  const clearAllFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setCategoryFilter("all");
    setPromotionTypeFilter("all");
    setTypeFilter("all");
    setPage(1);
  };

  const columns = useMemo<AdminColumnDef<StoredCouponItem>[]>(
    () => [
      {
        id: "code",
        header: "Coupon / Campaign",
        cell: ({ row }) => {
          const c = row.original;
          return (
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5">
                <span className="font-mono font-bold text-primary">{c.code}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                  title="Copy Code"
                  aria-label={`Copy coupon code ${c.code}`}
                  onClick={() => copyCode(c.code)}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
              <div className="text-xs text-muted-foreground">{c.name || c.campaignName}</div>
            </div>
          );
        },
      },
      {
        id: "category",
        header: "Category & Model",
        cell: ({ row }) => {
          const c = row.original;
          return (
            <div className="space-y-1">
              <div>
                {c.category === "college_promotion" ? (
                  <StatusBadge tone="info" label="College Promotion" />
                ) : c.category === "general_promotion" ? (
                  <StatusBadge tone="success" label="General Promotion" />
                ) : c.category === "seasonal_sale" ? (
                  <StatusBadge tone="warning" label="Seasonal Sale" />
                ) : (
                  <StatusBadge tone="neutral" label="Regular" />
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                {c.promotionType === "limited_time_unlimited" ? (
                  <span>Unlimited Redemptions</span>
                ) : c.promotionType === "one_time_per_customer" ? (
                  <span className="font-medium text-primary">1-Time / Customer</span>
                ) : (
                  <span>Standard</span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        id: "discountValue",
        header: "Discount Value",
        cell: ({ row }) => {
          const c = row.original;
          return (
            <div className="space-y-0.5 tabular-nums">
              {c.discountType === "free_shipping" ? (
                <span className="inline-flex items-center gap-1 font-semibold text-primary">
                  <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                  Free Delivery
                </span>
              ) : c.discountType === "percentage" ? (
                <div>
                  <span className="font-semibold text-foreground">{c.discountValue}% Off</span>
                  {c.maxDiscountAmount ? (
                    <span className="ml-1 text-xs text-muted-foreground">
                      (Max {formatINR(c.maxDiscountAmount)})
                    </span>
                  ) : null}
                </div>
              ) : (
                <span className="font-semibold text-foreground">
                  {formatINR(c.discountValue)} Off
                </span>
              )}
              {c.minOrderAmount > 0 && (
                <div className="text-xs text-muted-foreground">
                  Min Order: {formatINR(c.minOrderAmount)}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "usage",
        header: "Redemptions & Limit",
        cell: ({ row }) => {
          const c = row.original;
          const totalLimit = c.totalUsageLimit ?? c.totalUsesLimit ?? 100;
          const perCustLimit = c.usageLimitPerCustomer ?? c.perCustomerLimit ?? 1;
          const isUnlimitedUsage = c.isUnlimited || c.promotionType === "limited_time_unlimited";
          return (
            <div className="space-y-0.5 tabular-nums">
              <div className="text-foreground">
                <strong>{c.timesUsed || 0}</strong> / {isUnlimitedUsage ? "Unlimited" : totalLimit}
              </div>
              <div className="text-xs text-muted-foreground">
                {c.promotionType === "one_time_per_customer" || perCustLimit === 1 ? (
                  <span className="text-primary">1 redemption / customer</span>
                ) : (
                  <span>{perCustLimit} redemptions / customer</span>
                )}
              </div>
            </div>
          );
        },
      },
      {
        id: "expiryDate",
        header: "Expiry Date",
        cell: ({ row }) => {
          const c = row.original;
          if (!(c.expiryDate || c.validUntil)) {
            return <span className="text-xs text-muted-foreground">No Expiry</span>;
          }
          return (
            <div className="space-y-0.5">
              <div className="whitespace-nowrap text-foreground">
                {new Date(c.expiryDate || c.validUntil!).toLocaleDateString("en-IN", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
              </div>
              {c.durationPreset && c.durationPreset !== "custom" && (
                <div className="text-xs text-muted-foreground">
                  Preset: {c.durationPreset.replace("_", " ")}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "validity",
        header: "Remaining Validity",
        cell: ({ row }) => {
          const validity = getValidityBadge(row.original);
          return <StatusBadge tone={validity.tone} label={validity.text} />;
        },
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const c = row.original;
          const validity = getValidityBadge(c);
          const isExpired = validity.text.includes("Expired") || c.status === "expired";
          const isScheduled = validity.text.includes("Scheduled") || c.status === "scheduled";
          const isActive = c.status === "active" && !isExpired && !isScheduled;

          if (isActive) return <StatusBadge tone="success" label="Active" />;
          if (isScheduled) return <StatusBadge tone="warning" label="Scheduled" />;
          if (isExpired) return <StatusBadge tone="danger" label="Expired" />;
          return <StatusBadge tone="neutral" label="Inactive" />;
        },
      },
      {
        id: "actions",
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const c = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                title="View Redemptions"
                aria-label={`View redemptions for ${c.code}`}
                onClick={() => handleViewRedemptions(c)}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                title="Extend Expiry Date"
                aria-label={`Extend expiry date for ${c.code}`}
                onClick={() => openExtendModal(c)}
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                title="Edit Coupon"
                aria-label={`Edit coupon ${c.code}`}
                onClick={() => openEditModal(c)}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant={c.status === "active" ? "outline" : "default"}
                size="sm"
                title={c.status === "active" ? "Deactivate Coupon" : "Activate Coupon"}
                onClick={() => handleToggleStatus(c)}
              >
                {c.status === "active" ? "Deactivate" : "Activate"}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="icon"
                className="h-8 w-8"
                title="Delete Coupon"
                aria-label={`Delete coupon ${c.code}`}
                onClick={() => setDeletingCoupon(c)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          );
        },
      },
    ],
    [copyCode, handleToggleStatus, handleViewRedemptions, openEditModal, openExtendModal],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Discounts & Grants"
        description="Manage college promotions, general campaigns, one-time discounts, and validity windows."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => loadData(true)}
              disabled={refreshing || loading}
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => openCreateModal("college_promotion")}
            >
              <Building2 className="mr-1.5 h-4 w-4" aria-hidden="true" />+ College Promotion
            </Button>
            <Button type="button" size="sm" onClick={() => openCreateModal("general_promotion")}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Create Coupon
            </Button>
          </div>
        }
      />

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label="Total Coupons"
          value={Number(metrics.totalCoupons ?? 0).toLocaleString("en-IN")}
          hint="All saved coupons"
          icon={Tag}
          loading={loading && !coupons.length}
        />
        <StatCard
          label="Active Coupons"
          value={Number(metrics.activeCoupons ?? 0).toLocaleString("en-IN")}
          hint="Redeemable at checkout"
          icon={CheckCircle2}
          changeTone="positive"
          loading={loading && !coupons.length}
        />
        <StatCard
          label="College & Promos"
          value={(
            (metrics.collegeCoupons || 0) + (metrics.generalPromotions || 0) ||
            coupons.filter(
              (c) => c.category === "college_promotion" || c.category === "general_promotion",
            ).length
          ).toLocaleString("en-IN")}
          hint="College & general campaigns"
          icon={Building2}
          loading={loading && !coupons.length}
        />
        <StatCard
          label="Expired Coupons"
          value={Number(metrics.expiredCoupons ?? 0).toLocaleString("en-IN")}
          hint="Extendable via quick actions"
          icon={Clock}
          loading={loading && !coupons.length}
        />
        <StatCard
          label="Total Redemptions"
          value={Number(metrics.totalRedemptions ?? 0).toLocaleString("en-IN")}
          hint="Paid completed orders"
          icon={TrendingUp}
          loading={loading && !coupons.length}
        />
        <StatCard
          label="Total Discounts Given"
          value={formatINR(Number(metrics.totalDiscountsGiven ?? 0))}
          hint="Cumulative savings"
          icon={IndianRupee}
          loading={loading && !coupons.length}
        />
      </div>

      {/* Filters */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setPage(1);
        }}
        searchPlaceholder="Search code, campaign name, or description..."
        searchLabel="Search coupons"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={clearAllFilters}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by Category"
            >
              <option value="all">All Categories</option>
              <option value="college_promotion">College Promotion</option>
              <option value="general_promotion">General Promotion</option>
              <option value="seasonal_sale">Seasonal Sale</option>
              <option value="regular">Regular</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={promotionTypeFilter}
              onChange={(e) => {
                setPromotionTypeFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by Promotion Model"
            >
              <option value="all">All Promotion Models</option>
              <option value="limited_time_unlimited">Limited Time – Unlimited Usage</option>
              <option value="one_time_per_customer">One-Time Per Customer</option>
              <option value="standard">Standard Limited</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by Status"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="scheduled">Scheduled (Future)</option>
              <option value="expired">Expired Only</option>
              <option value="inactive">Inactive / Disabled</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by Discount Type"
            >
              <option value="all">All Discount Types</option>
              <option value="percentage">Percentage (%)</option>
              <option value="fixed">Fixed Amount (₹)</option>
              <option value="free_shipping">Free Shipping</option>
            </select>
          </div>
        }
      />

      {error && (
        <ErrorState title="Could not load coupons" message={error} onRetry={() => loadData(true)} />
      )}

      {/* Coupons Table */}
      <DataTable
        columns={columns}
        data={coupons}
        loading={loading}
        skeletonRows={5}
        ariaLabel="Discount coupons table"
        emptyTitle="No Coupons Found"
        emptyDescription="Create your first promotional discount coupon or adjust your filters."
        emptyAction={
          <Button type="button" size="sm" onClick={() => openCreateModal("college_promotion")}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Create Coupon
          </Button>
        }
        onClearFilters={hasActiveFilters ? clearAllFilters : undefined}
        getRowId={(row) => row.id}
        pagination={{
          page,
          limit,
          totalItems,
          totalPages,
        }}
        pageSizeOptions={[10, 25, 50]}
        onPageChange={setPage}
        onPageSizeChange={(l) => {
          setLimit(l);
          setPage(1);
        }}
      />

      {/* Create / Edit Coupon Dialog */}
      <Dialog open={Boolean(modalMode)} onOpenChange={(open) => !open && closeModal()}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader className="border-b border-border pb-4">
            <DialogTitle>
              {modalMode === "create" ? "Create Promotional Coupon" : `Edit Coupon: ${formCode}`}
            </DialogTitle>
            <DialogDescription>
              Configure discount rules, eligibility, and campaign duration.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            {formError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-code-input">Coupon Code *</Label>
                <Input
                  id="coupon-code-input"
                  className="font-mono font-bold"
                  placeholder="e.g. CAMPUS2026, FESTIVE10"
                  value={formCode}
                  onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-name-input">Campaign / Coupon Name *</Label>
                <Input
                  id="coupon-name-input"
                  placeholder="e.g. College Techfest Promotional 15%"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-category-select">Coupon Category *</Label>
                <select
                  id="coupon-category-select"
                  className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                  value={formCategory}
                  onChange={(e) => {
                    const cat = e.target.value;
                    setFormCategory(cat);
                    if (cat === "college_promotion") {
                      setFormPromotionType("limited_time_unlimited");
                      setFormIsUnlimited(true);
                    } else {
                      setFormIsUnlimited(false);
                    }
                  }}
                >
                  <option value="college_promotion">
                    College Promotion (Institutional / Students)
                  </option>
                  <option value="general_promotion">General Promotion</option>
                  <option value="seasonal_sale">Seasonal Sale / Festive</option>
                  <option value="regular">Regular Storefront Coupon</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-model-select">Promotion Model *</Label>
                <select
                  id="coupon-model-select"
                  className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                  value={formPromotionType}
                  onChange={(e) => {
                    const pType = e.target.value;
                    setFormPromotionType(pType);
                    if (pType === "limited_time_unlimited") {
                      setFormIsUnlimited(true);
                    } else {
                      setFormIsUnlimited(false);
                      if (pType === "one_time_per_customer") {
                        setFormPerCustomerLimit("1");
                      }
                    }
                  }}
                >
                  <option value="limited_time_unlimited">
                    Option A: Limited Time – Unlimited Usage
                  </option>
                  <option value="one_time_per_customer">
                    Option B: One-Time Use Within Duration (1/Customer)
                  </option>
                  <option value="standard">Standard (Capped Global Usage Limit)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="coupon-desc-input">Description / Terms</Label>
              <Textarea
                id="coupon-desc-input"
                rows={2}
                placeholder="Brief description or terms of the campaign (e.g. Exclusively for college student robotics projects)..."
                value={formDesc}
                onChange={(e) => setFormDesc(e.target.value)}
              />
            </div>

            <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  Flexible Duration Presets
                </span>
                <span className="text-xs text-muted-foreground">
                  Automatically calculates expiry date
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DURATION_PRESETS.map((p) => (
                  <Button
                    key={p.id}
                    type="button"
                    size="sm"
                    variant={formDurationPreset === p.id ? "default" : "outline"}
                    onClick={() => handlePresetSelect(p.id)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-start-date">Start Date *</Label>
                <Input
                  id="coupon-start-date"
                  type="date"
                  value={formStartDate}
                  onChange={(e) => {
                    const newStart = e.target.value;
                    setFormStartDate(newStart);
                    if (formDurationPreset !== "custom") {
                      setFormExpiryDate(computeExpiryFromPreset(newStart, formDurationPreset));
                    }
                  }}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-expiry-date">Expiry Date *</Label>
                <Input
                  id="coupon-expiry-date"
                  type="date"
                  value={formExpiryDate}
                  onChange={(e) => {
                    setFormExpiryDate(e.target.value);
                    setFormDurationPreset("custom");
                  }}
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-type-select">Discount Type *</Label>
                <select
                  id="coupon-type-select"
                  className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                  value={formType}
                  onChange={(e) => setFormType(e.target.value as any)}
                >
                  <option value="percentage">Percentage Discount (%)</option>
                  <option value="fixed">Fixed Amount Discount (₹)</option>
                  <option value="free_shipping">Free Shipping (₹49 Waived)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-value-input">
                  {formType === "percentage"
                    ? "Discount Percentage (%) *"
                    : formType === "fixed"
                      ? "Discount Amount (₹) *"
                      : "Discount Value"}
                </Label>
                <Input
                  id="coupon-value-input"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder={formType === "free_shipping" ? "Waived (₹0)" : "e.g. 10"}
                  disabled={formType === "free_shipping"}
                  value={formType === "free_shipping" ? "0" : formValue}
                  onChange={(e) => setFormValue(e.target.value)}
                  required={formType !== "free_shipping"}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-min-order">Minimum Order Amount (₹)</Label>
                <Input
                  id="coupon-min-order"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0 for no minimum"
                  value={formMinOrder}
                  onChange={(e) => setFormMinOrder(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-max-discount">Maximum Discount Cap (₹)</Label>
                <Input
                  id="coupon-max-discount"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Optional cap (e.g. 500)"
                  disabled={formType !== "percentage"}
                  value={formMaxDiscount}
                  onChange={(e) => setFormMaxDiscount(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="coupon-total-limit">Total Global Usage Limit</Label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                    <Checkbox
                      checked={formIsUnlimited || formPromotionType === "limited_time_unlimited"}
                      onCheckedChange={(checked) => setFormIsUnlimited(Boolean(checked))}
                      disabled={formPromotionType === "limited_time_unlimited"}
                    />
                    <span>Unlimited</span>
                  </label>
                </div>
                <Input
                  id="coupon-total-limit"
                  type="number"
                  min="1"
                  placeholder={
                    formIsUnlimited || formPromotionType === "limited_time_unlimited"
                      ? "Unlimited (No Cap)"
                      : "e.g. 100"
                  }
                  disabled={formIsUnlimited || formPromotionType === "limited_time_unlimited"}
                  value={
                    formIsUnlimited || formPromotionType === "limited_time_unlimited"
                      ? ""
                      : formTotalLimit
                  }
                  onChange={(e) => setFormTotalLimit(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-per-customer">Usage Limit Per Customer</Label>
                <Input
                  id="coupon-per-customer"
                  type="number"
                  min="1"
                  placeholder="1"
                  value={formPerCustomerLimit}
                  onChange={(e) => setFormPerCustomerLimit(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {formPromotionType === "one_time_per_customer"
                    ? "Enforces 1 redemption per customer account across all checkouts."
                    : "Redemptions allowed per customer account."}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="coupon-status-select">Coupon Status</Label>
              <select
                id="coupon-status-select"
                className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                value={formStatus}
                onChange={(e) => setFormStatus(e.target.value as any)}
              >
                <option value="active">
                  Active (Redeemable according to start date &amp; expiry)
                </option>
                <option value="inactive">Inactive / Disabled (Temporarily paused)</option>
              </select>
            </div>

            <DialogFooter className="gap-2 border-t border-border pt-4">
              <Button type="button" variant="outline" onClick={closeModal} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting
                  ? "Saving..."
                  : modalMode === "create"
                    ? "Create Coupon"
                    : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Quick Extend Expiry Dialog */}
      <Dialog
        open={Boolean(extendingCoupon)}
        onOpenChange={(open) => !open && setExtendingCoupon(null)}
      >
        <DialogContent className="max-w-md">
          {extendingCoupon && (
            <>
              <DialogHeader>
                <DialogTitle>Extend Expiry: {extendingCoupon.code}</DialogTitle>
                <DialogDescription>
                  Current Expiry:{" "}
                  {extendingCoupon.expiryDate || extendingCoupon.validUntil
                    ? new Date(
                        extendingCoupon.expiryDate || extendingCoupon.validUntil!,
                      ).toLocaleDateString("en-IN")
                    : "No Expiry"}
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleExtendSubmit} className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Extend validity for this coupon. Expired coupons are automatically reactivated.
                </p>

                <div className="space-y-2">
                  <Label>Select Extension Duration</Label>
                  <div className="grid grid-cols-3 gap-2">
                    {DURATION_PRESETS.map((p) => (
                      <Button
                        key={p.id}
                        type="button"
                        size="sm"
                        variant={extendPreset === p.id ? "default" : "outline"}
                        onClick={() => setExtendPreset(p.id)}
                      >
                        {p.label}
                      </Button>
                    ))}
                  </div>
                </div>

                {extendPreset === "custom" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="extend-custom-date">New Custom Expiry Date *</Label>
                    <Input
                      id="extend-custom-date"
                      type="date"
                      value={extendCustomDate}
                      onChange={(e) => setExtendCustomDate(e.target.value)}
                      required
                    />
                  </div>
                )}

                <DialogFooter className="gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setExtendingCoupon(null)}
                    disabled={submittingExtend}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submittingExtend}>
                    {submittingExtend ? "Extending..." : "Confirm Extension"}
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Redemptions History Sheet */}
      <Sheet
        open={Boolean(viewingRedemptionsFor)}
        onOpenChange={(open) => !open && setViewingRedemptionsFor(null)}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
          {viewingRedemptionsFor && (
            <>
              <SheetHeader className="border-b border-border pb-4">
                <SheetTitle>Redemption History: {viewingRedemptionsFor.code}</SheetTitle>
                <SheetDescription>
                  {viewingRedemptionsFor.name} — {viewingRedemptionsFor.timesUsed || 0} total
                  redemptions
                </SheetDescription>
              </SheetHeader>

              <div className="py-4">
                {loadingRedemptions ? (
                  <div className="space-y-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Skeleton key={i} className="h-10 w-full" />
                    ))}
                  </div>
                ) : redemptions.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <Tag className="mb-3 h-9 w-9 text-muted-foreground/40" aria-hidden="true" />
                    <h4 className="text-sm font-semibold text-foreground">No Redemptions Yet</h4>
                    <p className="mt-1 text-xs text-muted-foreground">
                      This coupon has not been used in any completed orders.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                      <thead className="border-b border-border bg-muted/50 text-xs uppercase text-muted-foreground">
                        <tr>
                          <th scope="col" className="px-3 py-2.5 text-left font-semibold">
                            Order ID
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-left font-semibold">
                            Customer Email
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-left font-semibold">
                            Discount
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-left font-semibold">
                            Date
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-left font-semibold">
                            Status
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {redemptions.map((r: any) => (
                          <tr key={r.id}>
                            <td className="px-3 py-2.5 font-mono font-semibold text-foreground">
                              {r.orderId || "—"}
                            </td>
                            <td className="px-3 py-2.5 text-foreground">{r.customerEmail}</td>
                            <td className="px-3 py-2.5 font-semibold tabular-nums text-primary">
                              {formatINR(r.discountAmount)}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-muted-foreground">
                              {new Date(r.redemptionDate || r.createdAt).toLocaleString("en-IN")}
                            </td>
                            <td className="px-3 py-2.5">
                              <StatusBadge
                                tone="success"
                                label={r.redemptionStatus || "COMPLETED"}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <SheetFooter className="border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setViewingRedemptionsFor(null)}
                >
                  Close
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingCoupon)}
        onOpenChange={(open) => !open && setDeletingCoupon(null)}
      >
        <DialogContent className="max-w-md">
          {deletingCoupon && (
            <>
              <DialogHeader>
                <DialogTitle>Delete Coupon</DialogTitle>
                <DialogDescription>
                  Are you sure you want to permanently delete coupon{" "}
                  <strong className="font-mono text-foreground">{deletingCoupon.code}</strong>?
                </DialogDescription>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">
                This action cannot be undone. Existing orders that used this coupon will preserve
                their discount records.
              </p>
              <DialogFooter className="gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDeletingCoupon(null)}
                  disabled={deleting}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={confirmDelete}
                  disabled={deleting}
                >
                  {deleting ? "Deleting..." : "Delete Permanently"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
