import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ClipboardList,
  Package,
  RefreshCw,
  SlidersHorizontal,
  Tag,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";
import {
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  StatCard,
  StatusBadge,
  type AdminColumnDef,
} from "../components/ui";
import { useToast } from "../context/ToastContext";
import {
  getAdminProducts,
  updateVariantStock,
  getLowStockThreshold,
  getAdminStockMovements,
} from "../services/adminApi";
import type { StockMovement } from "../types";
import { formatINR, getStockBadge } from "../utils/formatters";

// Price Display Helper - Renders real price or 'Needs Pricing' status badge
const renderPrice = (price: any) => {
  const num = Number(price);
  if (
    price === null ||
    price === undefined ||
    price === "" ||
    isNaN(num) ||
    num <= 0
  ) {
    return <StatusBadge tone="warning" label="Needs Pricing" />;
  }
  return (
    <span className="font-semibold tabular-nums text-foreground">
      {formatINR(price)}
    </span>
  );
};

export interface AdminInventoryProps {
  initialStatusFilter?: string;
}

export default function AdminInventory({
  initialStatusFilter,
}: AdminInventoryProps = {}) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [variants, setVariants] = useState<any[]>([]);

  // Search, Filter, and Sort States
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState(
    () => initialStatusFilter || "all",
  );
  const [sortOrder, setSortOrder] = useState("sku_asc");

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [movementPage, setMovementPage] = useState(1);
  const [movementPageSize, setMovementPageSize] = useState(10);

  useEffect(() => {
    if (initialStatusFilter) {
      setStatusFilter(initialStatusFilter);
    }
  }, [initialStatusFilter]);

  // Stock Adjustment Dialog
  const [adjustingItem, setAdjustingItem] = useState<any>(null);
  const [adjustQuantity, setAdjustQuantity] = useState("");
  const [adjustReason, setAdjustReason] = useState(
    "Routine warehouse inventory audit",
  );
  const [adjustSubmitting, setAdjustSubmitting] = useState(false);
  const [adjustMessage, setAdjustMessage] = useState<any>(null);

  // Dynamic Low-Stock Threshold
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(() =>
    getLowStockThreshold(),
  );

  // Inventory vs Movement History View Mode
  const [activeTab, setActiveTab] = useState<"inventory" | "movements">(
    "inventory",
  );
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(false);
  const [movementSearch, setMovementSearch] = useState("");
  const [movementTypeFilter, setMovementTypeFilter] = useState("all");
  const [movementDateRange, setMovementDateRange] = useState("all");

  const loadMovements = useCallback(async () => {
    try {
      setMovementsLoading(true);
      const res = await getAdminStockMovements({
        search: movementSearch,
        type: movementTypeFilter,
        dateRange: movementDateRange,
      });
      if (res && res.movements) {
        setMovements(res.movements);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load stock movement history.");
    } finally {
      setMovementsLoading(false);
    }
  }, [movementSearch, movementTypeFilter, movementDateRange]);

  useEffect(() => {
    if (activeTab === "movements") {
      loadMovements();
    }
  }, [activeTab, loadMovements]);

  const loadInventory = useCallback(async () => {
    setLowStockThreshold(getLowStockThreshold());
    try {
      setLoading(true);
      setError(null);
      const res = await getAdminProducts({ limit: 2000, scope: "all" });
      if (res?.products) {
        const activeCatalog = res.products.filter((p: any) => !p.isFixture);
        const flattened = activeCatalog.flatMap((p: any) =>
          (p.variants || []).map((v: any) => ({
            ...v,
            productId: p.id,
            productName: p.name,
            productSlug: p.slug,
            categoryName: p.category?.name || "General",
          })),
        );
        setVariants(flattened);
      }
    } catch (err: any) {
      setError(err.message || "Failed to load inventory variants.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  // Prevent background page from scrolling while modal is open
  useEffect(() => {
    if (adjustingItem) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [adjustingItem]);

  // Resilient multi-criteria filtering and sorting
  const filteredVariants = useMemo(
    () =>
      variants
        .filter((v: any) => {
          // 1. Search Query
          if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase().trim();
            const skuMatch = (v.sku || "").toLowerCase().includes(q);
            const nameMatch = (v.productName || "").toLowerCase().includes(q);
            const partMatch = (v.partNumber || "").toLowerCase().includes(q);
            const catMatch = (v.categoryName || "").toLowerCase().includes(q);
            if (!skuMatch && !nameMatch && !partMatch && !catMatch) return false;
          }

          // 2. Status Filter
          const qty = Number(v.stockQuantity) || 0;
          if (statusFilter === "in_stock" && qty <= 0) return false;
          if (
            statusFilter === "low_stock" &&
            (qty <= 0 || qty > lowStockThreshold)
          )
            return false;
          if (statusFilter === "out_of_stock" && qty > 0) return false;

          return true;
        })
        .sort((a, b) => {
          if (sortOrder === "sku_asc")
            return (a.sku || "").localeCompare(b.sku || "");
          const stockA = Number(a.stockQuantity) || 0;
          const stockB = Number(b.stockQuantity) || 0;
          if (sortOrder === "stock_asc") return stockA - stockB;
          if (sortOrder === "stock_desc") return stockB - stockA;
          const priceA =
            a.price != null && !isNaN(Number(a.price)) && Number(a.price) > 0
              ? Number(a.price)
              : null;
          const priceB =
            b.price != null && !isNaN(Number(b.price)) && Number(b.price) > 0
              ? Number(b.price)
              : null;
          if (sortOrder === "price_desc") {
            if (priceA === null && priceB === null) return 0;
            if (priceA === null) return 1;
            if (priceB === null) return -1;
            return priceB - priceA;
          }
          if (sortOrder === "price_asc") {
            if (priceA === null && priceB === null) return 0;
            if (priceA === null) return 1;
            if (priceB === null) return -1;
            return priceA - priceB;
          }
          return 0;
        }),
    [variants, searchQuery, statusFilter, lowStockThreshold, sortOrder],
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() || statusFilter !== "all" || sortOrder !== "sku_asc",
  );

  const handleClearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setSortOrder("sku_asc");
    setCurrentPage(1);
  };

  // Reset pagination on filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, sortOrder]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredVariants.length / pageSize),
  );
  const paginatedVariants = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredVariants.slice(start, start + pageSize);
  }, [filteredVariants, currentPage, pageSize]);

  const totalMovementPages = Math.max(
    1,
    Math.ceil(movements.length / movementPageSize),
  );
  const paginatedMovements = useMemo(() => {
    const start = (movementPage - 1) * movementPageSize;
    return movements.slice(start, start + movementPageSize);
  }, [movements, movementPage, movementPageSize]);

  const handleOpenAdjust = useCallback((variant: any) => {
    setAdjustingItem(variant);
    setAdjustQuantity(String(variant.stockQuantity));
    setAdjustReason("Routine warehouse inventory audit");
    setAdjustMessage(null);
  }, []);

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdjustMessage(null);

    const newStock = parseInt(adjustQuantity, 10);
    if (isNaN(newStock) || newStock < 0) {
      setAdjustMessage({
        type: "error",
        text: "Stock quantity cannot be negative (enforces database CHECK constraint chk_variant_stock_non_negative).",
      });
      return;
    }

    try {
      setAdjustSubmitting(true);
      const res = await updateVariantStock(adjustingItem.id, {
        stockQuantity: newStock,
        reason: adjustReason,
      });

      setAdjustMessage({
        type: "success",
        text: `Stock for SKU ${adjustingItem.sku} updated to ${newStock} units.`,
      });
      toast.success(
        `Stock for SKU ${adjustingItem.sku} updated to ${newStock} units.`,
      );

      // Update local state with confirmed variant from server
      if (res?.variant) {
        setVariants((prev: any) =>
          prev.map((v: any) =>
            v.id === adjustingItem.id
              ? { ...v, stockQuantity: res.variant.stockQuantity }
              : v,
          ),
        );
      } else {
        setVariants((prev: any) =>
          prev.map((v: any) =>
            v.id === adjustingItem.id ? { ...v, stockQuantity: newStock } : v,
          ),
        );
      }

      setTimeout(() => {
        setAdjustingItem(null);
        setAdjustMessage(null);
        loadInventory();
      }, 1200);
    } catch (err: any) {
      const msg = err?.message || "Failed to update stock quantity.";
      setAdjustMessage({
        type: "error",
        text: msg,
      });
      toast.error(msg);
    } finally {
      setAdjustSubmitting(false);
    }
  };

  // KPI Calculations
  const totalTrackedSkus = variants.length;
  const parentProductCount = new Set(
    variants.map((v: any) => v.productId || v.productSlug || v.productName),
  ).size;
  const totalStockUnits = variants.reduce(
    (sum, v) => sum + (Number(v.stockQuantity) || 0),
    0,
  );
  const inStockCount = variants.filter(
    (v: any) => (Number(v.stockQuantity) || 0) > 0,
  ).length;
  const lowStockCount = variants.filter((v: any) => {
    const q = Number(v.stockQuantity) || 0;
    return q > 0 && q <= lowStockThreshold;
  }).length;
  const outOfStockCount = variants.filter(
    (v: any) => (Number(v.stockQuantity) || 0) <= 0,
  ).length;

  const inventoryColumns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "sku",
        header: "SKU / Part Number",
        accessorFn: (row) => row.sku || "",
        cell: (ctx) => {
          const item = ctx.row.original;
          return (
            <div>
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground">
                {item.sku}
              </code>
              {item.partNumber && (
                <div className="mt-0.5 text-xs text-muted-foreground">
                  PN: {item.partNumber}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "product",
        header: "Product & Category",
        accessorFn: (row) => row.productName || "",
        cell: (ctx) => {
          const item = ctx.row.original;
          return (
            <div>
              <div className="font-medium text-foreground">
                {item.productName}
              </div>
              <Badge variant="outline" className="mt-1 font-normal">
                {item.categoryName}
              </Badge>
            </div>
          );
        },
      },
      {
        id: "specs",
        header: "Pack Size & Specs",
        accessorFn: (row) => row.packSize || row.name || "Standard",
        cell: (ctx) => {
          const item = ctx.row.original;
          return (
            <span className="text-muted-foreground">
              {item.packSize || item.name || "Standard"}
              {item.dimensions && ` (${item.dimensions})`}
            </span>
          );
        },
      },
      {
        id: "price",
        header: "Unit Price",
        accessorFn: (row) => Number(row.price || 0),
        cell: (ctx) => renderPrice(ctx.row.original.price),
      },
      {
        id: "stockQuantity",
        header: "Available Quantity",
        accessorFn: (row) => Number(row.stockQuantity || 0),
        cell: (ctx) => {
          const item = ctx.row.original;
          return (
            <span className="tabular-nums">
              <strong className="text-base font-bold text-foreground">
                {item.stockQuantity}
              </strong>{" "}
              <span className="text-xs text-muted-foreground">units</span>
            </span>
          );
        },
      },
      {
        id: "stockStatus",
        header: "Stock Status",
        accessorFn: (row) => Number(row.stockQuantity || 0),
        cell: (ctx) => {
          const badge = getStockBadge(
            ctx.row.original.stockQuantity,
            lowStockThreshold,
          );
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              {badge.badges.map((b: any, idx: number) => {
                const tone = b.className.includes("danger")
                  ? "danger"
                  : b.className.includes("warning")
                    ? "warning"
                    : "success";
                return <StatusBadge key={idx} tone={tone} label={b.label} />;
              })}
            </div>
          );
        },
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: (ctx) => {
          const item = ctx.row.original;
          return (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleOpenAdjust(item)}
              data-testid={`adjust-stock-${item.sku}`}
            >
              Adjust Stock
            </Button>
          );
        },
      },
    ],
    [lowStockThreshold, handleOpenAdjust],
  );

  const movementColumns = useMemo<AdminColumnDef<StockMovement>[]>(
    () => [
      {
        id: "timestamp",
        header: "Timestamp",
        accessorFn: (row) => row.timestamp,
        sortingFn: "datetime",
        cell: (ctx) => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {new Date(ctx.row.original.timestamp).toLocaleString("en-IN", {
              day: "2-digit",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        ),
      },
      {
        id: "sku",
        header: "SKU",
        accessorFn: (row) => row.sku,
        cell: (ctx) => (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
            {ctx.row.original.sku}
          </code>
        ),
      },
      {
        id: "productName",
        header: "Product Name",
        accessorFn: (row) => row.productName,
        cell: (ctx) => (
          <span className="font-medium text-foreground">
            {ctx.row.original.productName}
          </span>
        ),
      },
      {
        id: "movementType",
        header: "Movement Type",
        accessorFn: (row) => row.movementType,
        cell: (ctx) => {
          const mt = ctx.row.original.movementType;
          const tone =
            mt === "Stock Added"
              ? "success"
              : mt === "Stock Reduced"
                ? "danger"
                : mt === "Stock Adjustment"
                  ? "info"
                  : "neutral";
          return <StatusBadge tone={tone} label={mt} />;
        },
      },
      {
        id: "previousQuantity",
        header: "Previous Qty",
        accessorFn: (row) => row.previousQuantity,
        cell: (ctx) => (
          <span className="tabular-nums text-muted-foreground">
            {ctx.row.original.previousQuantity}
          </span>
        ),
      },
      {
        id: "newQuantity",
        header: "New Qty",
        accessorFn: (row) => row.newQuantity,
        cell: (ctx) => (
          <strong className="tabular-nums text-foreground">
            {ctx.row.original.newQuantity}
          </strong>
        ),
      },
      {
        id: "delta",
        header: "Delta",
        accessorFn: (row) =>
          (row.newQuantity ?? 0) - (row.previousQuantity ?? 0),
        cell: (ctx) => {
          const m = ctx.row.original;
          const delta = (m.newQuantity ?? 0) - (m.previousQuantity ?? 0);
          return (
            <span
              className={cn(
                "font-semibold tabular-nums",
                delta > 0
                  ? "text-emerald-700 dark:text-emerald-400"
                  : delta < 0
                    ? "text-destructive"
                    : "text-muted-foreground",
              )}
            >
              {delta > 0 ? `+${delta}` : delta}
            </span>
          );
        },
      },
      {
        id: "reason",
        header: "Audit Reason / Notes",
        accessorFn: (row) => row.reason || "Manual adjustment",
        cell: (ctx) => (
          <span className="line-clamp-2 max-w-[220px] text-xs text-muted-foreground">
            {ctx.row.original.reason || "Manual adjustment"}
          </span>
        ),
      },
      {
        id: "operator",
        header: "Operator",
        accessorFn: (row) => row.operator || "Admin",
        cell: (ctx) => (
          <span className="text-xs text-foreground">
            {ctx.row.original.operator || "Admin"}
          </span>
        ),
      },
    ],
    [],
  );

  const hasMovementFilters = Boolean(
    movementSearch ||
      movementTypeFilter !== "all" ||
      movementDateRange !== "all",
  );

  const handleClearMovementFilters = () => {
    setMovementSearch("");
    setMovementTypeFilter("all");
    setMovementDateRange("all");
    setMovementPage(1);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory & Stock Control"
        description="Track variant SKUs, part numbers, stock levels, and inventory adjustments."
        actions={
          <Button
            type="button"
            variant="outline"
            onClick={loadInventory}
            disabled={loading}
            title="Refresh inventory"
          >
            <RefreshCw
              className={cn("h-4 w-4", loading && "animate-spin")}
              aria-hidden="true"
            />
            <span>Refresh Inventory</span>
          </Button>
        }
      />

      {error && (
        <ErrorState
          compact
          title="Could not load inventory."
          message={error}
          onRetry={loadInventory}
        />
      )}

      {/* View Mode Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={activeTab === "inventory" ? "default" : "outline"}
            onClick={() => setActiveTab("inventory")}
            data-testid="tab-inventory-stock"
          >
            <Package className="h-4 w-4" aria-hidden="true" />
            <span>Active Variant Inventory ({variants.length} SKUs)</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "movements" ? "default" : "outline"}
            onClick={() => {
              setActiveTab("movements");
              loadMovements();
            }}
            data-testid="tab-stock-movements"
          >
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            <span>
              Stock Movement History{" "}
              {movements.length > 0 ? `(${movements.length})` : ""}
            </span>
          </Button>
        </div>

        <span className="text-xs text-muted-foreground">
          Low-Stock Threshold:{" "}
          <strong className="text-primary">{lowStockThreshold} units</strong>{" "}
          (Configured in Settings)
        </span>
      </div>

      {activeTab === "inventory" && (
        <>
          {/* Summary KPI Grid */}
          {variants.length > 0 && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard
                label="Purchasable Variant SKUs"
                value={totalTrackedSkus.toLocaleString()}
                hint={`Across ${parentProductCount} official products`}
                icon={Tag}
              />
              <StatCard
                label="Total Stock Units"
                value={totalStockUnits.toLocaleString()}
                icon={Boxes}
              />
              <StatCard
                label="Low Stock Alerts"
                value={lowStockCount.toLocaleString()}
                changeTone={lowStockCount > 0 ? "negative" : "neutral"}
                icon={AlertTriangle}
              />
              <StatCard
                label="Out of Stock"
                value={outOfStockCount.toLocaleString()}
                changeTone={outOfStockCount > 0 ? "negative" : "neutral"}
                icon={AlertCircle}
              />
              <StatCard
                label="Reorder Threshold"
                value={lowStockThreshold.toLocaleString()}
                hint="Units ≤ threshold trigger alerts"
                icon={SlidersHorizontal}
              />
            </div>
          )}

          {/* Filter and Search Bar */}
          <FilterBar
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Search by SKU, part number, product name, or category..."
            searchLabel="Search inventory"
            hasActiveFilters={hasActiveFilters}
            onClearFilters={handleClearFilters}
            filters={
              <>
                <select
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter by stock status"
                >
                  <option value="all">
                    All Inventory ({variants.length} SKUs)
                  </option>
                  <option value="in_stock">
                    In Stock (&gt; 0) ({inStockCount})
                  </option>
                  <option value="low_stock">
                    Low Stock (1–{lowStockThreshold}) ({lowStockCount})
                  </option>
                  <option value="out_of_stock">
                    Out of Stock ({outOfStockCount})
                  </option>
                </select>

                <select
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                  aria-label="Sort inventory"
                >
                  <option value="sku_asc">SKU (A–Z)</option>
                  <option value="stock_asc">Stock Level: Lowest First</option>
                  <option value="stock_desc">Stock Level: Highest First</option>
                  <option value="price_desc">Price: High to Low</option>
                  <option value="price_asc">Price: Low to High</option>
                </select>
              </>
            }
          />

          {/* Inventory DataTable */}
          <DataTable
            columns={inventoryColumns}
            data={paginatedVariants}
            loading={loading}
            skeletonRows={8}
            error={error}
            onRetry={loadInventory}
            stickyHeader
            ariaLabel="Inventory variants table"
            toolbarLeft={
              variants.length > 0 ? (
                <div className="text-xs text-muted-foreground">
                  <strong className="text-sm font-semibold text-foreground">
                    Catalog Stock List
                  </strong>{" "}
                  — Displaying {filteredVariants.length} of {totalTrackedSkus}{" "}
                  variant SKUs across {parentProductCount} products
                </div>
              ) : undefined
            }
            toolbarRight={
              variants.length > 0 ? (
                <StatusBadge tone="info" label="Official Catalog Verified" />
              ) : undefined
            }
            emptyTitle={
              hasActiveFilters
                ? "No Matching Inventory Items Found"
                : "No Inventory Items Found"
            }
            emptyDescription={
              hasActiveFilters
                ? "No variants matched your search term or stock status filter. Clear the filters to view all catalog inventory."
                : "No inventory variants are currently registered in the catalog."
            }
            onClearFilters={hasActiveFilters ? handleClearFilters : undefined}
            emptyAction={
              !hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={loadInventory}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Refresh Inventory</span>
                </Button>
              ) : undefined
            }
            pagination={{
              page: currentPage,
              limit: pageSize,
              totalItems: filteredVariants.length,
              totalPages,
            }}
            pageSizeOptions={[10, 25, 50]}
            onPageChange={setCurrentPage}
            onPageSizeChange={(sz) => {
              setPageSize(sz);
              setCurrentPage(1);
            }}
            getRowId={(row) => String(row.id)}
          />
        </>
      )}

      {/* Movements Tab View */}
      {activeTab === "movements" && (
        <div className="space-y-4">
          <FilterBar
            searchValue={movementSearch}
            onSearchChange={(val) => {
              setMovementSearch(val);
              setMovementPage(1);
            }}
            searchPlaceholder="Search movements by SKU, product, reason, operator..."
            searchLabel="Search stock movements"
            hasActiveFilters={hasMovementFilters}
            onClearFilters={handleClearMovementFilters}
            filters={
              <>
                <select
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={movementTypeFilter}
                  onChange={(e) => {
                    setMovementTypeFilter(e.target.value);
                    setMovementPage(1);
                  }}
                  aria-label="Filter movement type"
                >
                  <option value="all">All Movement Types</option>
                  <option value="STOCK_IN">Stock Added</option>
                  <option value="STOCK_OUT">Stock Reduced</option>
                  <option value="ADJUSTMENT">Stock Adjustment</option>
                  <option value="RESERVATION">Order Reservation</option>
                  <option value="RELEASE">Reservation Released</option>
                  <option value="RESTOCK">Restock</option>
                </select>

                <select
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={movementDateRange}
                  onChange={(e) => {
                    setMovementDateRange(e.target.value);
                    setMovementPage(1);
                  }}
                  aria-label="Filter movement date range"
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="7days">Last 7 Days</option>
                  <option value="30days">Last 30 Days</option>
                </select>
              </>
            }
            actions={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={loadMovements}
                disabled={movementsLoading}
                title="Refresh movement history"
              >
                <RefreshCw
                  className={cn(
                    "h-3.5 w-3.5",
                    movementsLoading && "animate-spin",
                  )}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </Button>
            }
          />

          <DataTable
            columns={movementColumns}
            data={paginatedMovements}
            loading={movementsLoading}
            skeletonRows={6}
            stickyHeader
            ariaLabel="Stock movement history table"
            emptyTitle="No Stock Movements Recorded"
            emptyDescription="No inventory movement entries match your current search or date filters."
            onClearFilters={
              hasMovementFilters ? handleClearMovementFilters : undefined
            }
            pagination={{
              page: movementPage,
              limit: movementPageSize,
              totalItems: movements.length,
              totalPages: totalMovementPages,
            }}
            pageSizeOptions={[10, 25, 50]}
            onPageChange={setMovementPage}
            onPageSizeChange={(sz) => {
              setMovementPageSize(sz);
              setMovementPage(1);
            }}
            getRowId={(row) => String(row.id)}
          />
        </div>
      )}

      {/* Adjust Stock Dialog */}
      <Dialog
        open={Boolean(adjustingItem)}
        onOpenChange={(open) => {
          if (!open) setAdjustingItem(null);
        }}
      >
        <DialogContent
          className="max-w-lg"
          aria-labelledby="adjust-stock-title"
        >
          {adjustingItem && (
            <>
              <DialogHeader>
                <DialogTitle id="adjust-stock-title">
                  Adjust Inventory Stock: {adjustingItem.sku}
                </DialogTitle>
                <DialogDescription>
                  Update variant warehouse stock level with an audit reason.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSaveAdjustment} className="space-y-4">
                {adjustMessage && (
                  <div
                    role="alert"
                    className={cn(
                      "flex items-center gap-2 rounded-md border px-3 py-2 text-sm",
                      adjustMessage.type === "success"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-foreground"
                        : "border-amber-500/40 bg-amber-500/10 text-foreground",
                    )}
                  >
                    {adjustMessage.type === "success" ? (
                      <CheckCircle2
                        className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                        aria-hidden="true"
                      />
                    )}
                    <span>{adjustMessage.text}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3.5">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Variant SKU
                    </div>
                    <code className="font-mono text-base font-bold text-foreground">
                      {adjustingItem.sku}
                    </code>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-muted-foreground">
                      Current Level
                    </div>
                    <span className="font-display text-lg font-bold tabular-nums text-primary">
                      {adjustingItem.stockQuantity} units
                    </span>
                  </div>
                </div>

                <div className="text-sm">
                  <div className="text-muted-foreground">
                    Product:{" "}
                    <strong className="text-foreground">
                      {adjustingItem.productName}
                    </strong>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Category: {adjustingItem.categoryName} • Spec:{" "}
                    {adjustingItem.packSize || adjustingItem.name || "Standard"}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="new-stock-qty">
                    New Stock Quantity (Units) *
                  </Label>
                  <Input
                    id="new-stock-qty"
                    type="number"
                    min="0"
                    value={adjustQuantity}
                    onChange={(e) => setAdjustQuantity(e.target.value)}
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    Enforces server-side non-negative quantity constraint.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="adjust-reason">Audit Reason / Notes *</Label>
                  <select
                    id="adjust-reason"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                  >
                    <option value="Routine warehouse inventory audit">
                      Routine warehouse inventory audit
                    </option>
                    <option value="Restock shipment received from manufacturer">
                      Restock shipment received from manufacturer
                    </option>
                    <option value="Damaged/defective inventory write-off">
                      Damaged/defective inventory write-off
                    </option>
                    <option value="Correction of discrepancy">
                      Correction of discrepancy
                    </option>
                  </select>
                </div>

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setAdjustingItem(null)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={adjustSubmitting}>
                    {adjustSubmitting
                      ? "Updating..."
                      : "Commit Stock Adjustment"}
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
