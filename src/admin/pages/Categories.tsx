import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  FolderTree,
  Folder,
  CheckCircle2,
  Package,
  Tags,
  RefreshCw,
  Plus,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  AlertTriangle,
} from "lucide-react";
import { formatINR } from "../utils/formatters";
import {
  getAdminCategories,
  getAdminCategoryDetails,
  createAdminCategory,
  updateAdminCategory,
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

export default function AdminCategories() {
  const toast = useToast();
  const [categories, setCategories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortOrder, setSortOrder] = useState("default");

  // Expanded subcategories per parent category
  const [expandedCategories, setExpandedCategories] = useState(
    () => new Set(["cat-fasteners", "cat-electronics", "fasteners", "electronics"])
  );

  // Category inspection drawer
  const [selectedCategorySlug, setSelectedCategorySlug] = useState<string | null>(null);
  const [inspectData, setInspectData] = useState<any>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Add Category modal
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalMessage, setModalMessage] = useState<any>(null);

  // Edit Category modal
  const [editingCategory, setEditingCategory] = useState<any>(null);
  const [editCategoryForm, setEditCategoryForm] = useState({
    name: "",
    slug: "",
    description: "",
    icon: "folder",
    tint: "tint-blue",
    parentId: "",
    isActive: true,
  });
  const [editModalSubmitting, setEditModalSubmitting] = useState(false);
  const [editModalMessage, setEditModalMessage] = useState<any>(null);

  const [newCategory, setNewCategory] = useState({
    name: "",
    slug: "",
    description: "",
    icon: "layers",
    tint: "tint-blue",
    parentId: "",
  });

  const loadCategories = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await getAdminCategories();
      if (res?.categories) {
        setCategories(res.categories);
      }
    } catch (err: any) {
      setError(err.message || "Failed to load categories from API.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  const toggleExpandCategory = useCallback((cat: any) => {
    const idKey = typeof cat === "object" ? cat.id : cat;
    const slugKey = typeof cat === "object" ? cat.slug : cat;
    setExpandedCategories((prev: Set<string>) => {
      const next = new Set<string>(prev);
      const isAlreadyExpanded = next.has(idKey) || next.has(slugKey);
      if (isAlreadyExpanded) {
        if (idKey) next.delete(idKey);
        if (slugKey) next.delete(slugKey);
      } else {
        if (idKey) next.add(idKey);
        if (slugKey) next.add(slugKey);
      }
      return next;
    });
  }, []);

  const handleOpenEditCategory = useCallback((cat: any, defaultParentId: string = "") => {
    setEditingCategory(cat);
    setEditCategoryForm({
      name: cat.name || "",
      slug: cat.slug || "",
      description: cat.description || "",
      icon: cat.icon || "folder",
      tint: cat.tint || "tint-blue",
      parentId: cat.parentId || defaultParentId || "",
      isActive: cat.isActive !== false,
    });
    setEditModalMessage(null);
  }, []);

  const handleUpdateCategory = async (e: any) => {
    e.preventDefault();
    if (!editingCategory) return;
    setEditModalMessage(null);

    if (!editCategoryForm.name.trim() || !editCategoryForm.slug.trim()) {
      setEditModalMessage({
        type: "error",
        text: "Please provide both category name and URL slug.",
      });
      return;
    }

    try {
      setEditModalSubmitting(true);
      await updateAdminCategory(editingCategory.id, editCategoryForm);
      setEditModalMessage({
        type: "success",
        text: `Category '${editCategoryForm.name}' updated successfully!`,
      });
      toast.success(`Category '${editCategoryForm.name}' updated successfully!`);

      await loadCategories();

      setTimeout(() => {
        setEditingCategory(null);
        setEditModalMessage(null);
      }, 1000);
    } catch (err: any) {
      setEditModalMessage({
        type: "error",
        text: err.message || "Failed to update category.",
      });
      toast.error(err.message || "Failed to update category.");
    } finally {
      setEditModalSubmitting(false);
    }
  };

  const handleToggleCategoryStatus = useCallback(
    async (cat: any) => {
      const nextStatus = cat.isActive === false ? true : false;
      try {
        await updateAdminCategory(cat.id, { isActive: nextStatus });
        toast.success(`Category '${cat.name}' is now ${nextStatus ? "Active" : "Inactive"}.`);
        await loadCategories();
      } catch (err: any) {
        setError(err.message || "Failed to update category status.");
        toast.error(err.message || "Failed to update category status.");
      }
    },
    [loadCategories, toast]
  );

  const handleInspectCategory = useCallback(async (slug: any) => {
    try {
      setSelectedCategorySlug(slug);
      setInspectLoading(true);
      const res = await getAdminCategoryDetails(slug);
      setInspectData(res);
    } catch (err: any) {
      setInspectData({ error: err.message });
    } finally {
      setInspectLoading(false);
    }
  }, []);

  const handleCreateCategory = async (e: any) => {
    e.preventDefault();
    setModalMessage(null);

    if (!newCategory.name.trim() || !newCategory.slug.trim()) {
      setModalMessage({
        type: "error",
        text: "Please provide both category name and URL slug.",
      });
      return;
    }

    try {
      setModalSubmitting(true);
      const res = await createAdminCategory(newCategory);
      setModalMessage({
        type: "success",
        text: `Category '${res?.category?.name || newCategory.name}' created successfully!`,
      });
      toast.success(`Category '${res?.category?.name || newCategory.name}' created successfully!`);

      await loadCategories();

      setTimeout(() => {
        setIsAddModalOpen(false);
        setNewCategory({
          name: "",
          slug: "",
          description: "",
          icon: "layers",
          tint: "tint-blue",
          parentId: "",
        });
        setModalMessage(null);
      }, 1200);
    } catch (err: any) {
      const msg = err?.message || "Failed to create category.";
      setModalMessage({
        type: "error",
        text: msg,
      });
      toast.error(msg);
    } finally {
      setModalSubmitting(false);
    }
  };

  const categoryPriority: Record<string, number> = {
    fasteners: 1,
    "cat-fasteners": 1,
    electronics: 2,
    "cat-electronics": 2,
  };

  const filteredCategories = useMemo(() => {
    return categories
      .filter((c: any) => {
        if (c.isOfficial === false) return false;
        const legacyFixtureCategoryIds = new Set(["cat-nuts", "cat-automation", "cat-tools"]);
        if (categories.some((cat) => cat.id === "cat-fasteners" || cat.id === "cat-electronics")) {
          if (legacyFixtureCategoryIds.has(c.id)) return false;
        }

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const nameMatch = (c.name || "").toLowerCase().includes(q);
          const slugMatch = (c.slug || "").toLowerCase().includes(q);
          const descMatch = (c.description || "").toLowerCase().includes(q);
          const subcatMatch = c.children?.some(
            (sub: any) =>
              (sub.name || "").toLowerCase().includes(q) ||
              (sub.slug || "").toLowerCase().includes(q)
          );
          if (!nameMatch && !slugMatch && !descMatch && !subcatMatch) return false;
        }

        const count = Number(c.productsCount || c._count?.products || 0);
        if (statusFilter === "with_products" && count === 0) return false;
        if (statusFilter === "empty" && count > 0) return false;
        if (statusFilter === "active" && c.isActive === false) return false;
        if (statusFilter === "inactive" && c.isActive !== false) return false;

        return true;
      })
      .sort((a, b) => {
        if (sortOrder === "default" || sortOrder === "name_asc") {
          const pA = categoryPriority[a.slug?.toLowerCase()] || categoryPriority[a.id] || 99;
          const pB = categoryPriority[b.slug?.toLowerCase()] || categoryPriority[b.id] || 99;
          if (pA !== pB) return pA - pB;
          return (a.name || "").localeCompare(b.name || "");
        }
        if (sortOrder === "name_desc") return (b.name || "").localeCompare(a.name || "");
        const countA = Number(a.productsCount || a._count?.products || 0);
        const countB = Number(b.productsCount || b._count?.products || 0);
        if (sortOrder === "products_desc") return countB - countA;
        if (sortOrder === "products_asc") return countA - countB;
        return 0;
      });
  }, [categories, searchQuery, statusFilter, sortOrder]);

  const flattenedRows = useMemo(() => {
    const rows: any[] = [];
    for (const cat of filteredCategories) {
      rows.push({ ...cat, _isSubcategory: false });
      const hasChildren = Boolean(cat.children && cat.children.length > 0);
      const isExpanded = expandedCategories.has(cat.id) || expandedCategories.has(cat.slug);
      if (hasChildren && isExpanded) {
        for (const sub of cat.children) {
          rows.push({
            ...sub,
            _isSubcategory: true,
            _parentId: cat.id,
            _parentName: cat.name,
          });
        }
      }
    }
    return rows;
  }, [filteredCategories, expandedCategories]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      statusFilter !== "all" ||
      (sortOrder !== "default" && sortOrder !== "name_asc")
  );

  const handleClearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setSortOrder("default");
  };

  // Base official category set for summary metrics
  const displayedCategories = categories.filter((c: any) => {
    if (c.isOfficial === false) return false;
    const legacyFixtureCategoryIds = new Set(["cat-nuts", "cat-automation", "cat-tools"]);
    if (categories.some((cat) => cat.id === "cat-fasteners" || cat.id === "cat-electronics")) {
      if (legacyFixtureCategoryIds.has(c.id)) return false;
    }
    return true;
  });

  const totalCategoriesCount = displayedCategories.length;
  const activeClassificationsCount = displayedCategories.filter((c: any) => c.isActive !== false).length;
  const totalAssociatedProducts = displayedCategories.reduce(
    (acc, c) => acc + (Number(c.productsCount || c._count?.products) || 0),
    0
  );
  const topLevelTaxonomiesCount =
    displayedCategories.filter((c: any) => !c.parentId).length || displayedCategories.length;

  const columns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "category",
        header: "Category",
        cell: ({ row }) => {
          const item = row.original;
          if (item._isSubcategory) {
            return (
              <div
                className="flex items-center gap-2.5 pl-6"
                data-testid={`subcat-row-${item.slug}`}
              >
                <CornerDownRight
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                <div>
                  <div className="font-medium text-foreground">{item.name}</div>
                  {item.id && (
                    <div className="font-mono text-[11px] text-muted-foreground">
                      ID: {String(item.id).slice(0, 8)}...
                    </div>
                  )}
                </div>
              </div>
            );
          }

          const hasChildren = Boolean(item.children && item.children.length > 0);
          const isExpanded =
            expandedCategories.has(item.id) || expandedCategories.has(item.slug);

          return (
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Folder className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-foreground">{item.name}</span>
                  {hasChildren && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => toggleExpandCategory(item)}
                      data-testid={`toggle-subcategories-${item.slug}`}
                      title={isExpanded ? "Collapse subcategories" : "Expand subcategories"}
                    >
                      {isExpanded ? (
                        <ChevronUp className="mr-1 h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="mr-1 h-3 w-3" aria-hidden="true" />
                      )}
                      {item.children.length} Subcategories
                    </Button>
                  )}
                </div>
                {item.id && (
                  <div className="font-mono text-[11px] text-muted-foreground">
                    ID: {String(item.id).slice(0, 8)}...
                  </div>
                )}
              </div>
            </div>
          );
        },
      },
      {
        id: "slug",
        header: "URL Slug",
        cell: ({ row }) => (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
            /{row.original.slug}
          </code>
        ),
      },
      {
        id: "description",
        header: "Description",
        cell: ({ row }) => {
          const item = row.original;
          if (item._isSubcategory) {
            return (
              <span className="text-xs text-muted-foreground">
                Subcategory under {item._parentName}
              </span>
            );
          }
          return (
            <span
              className="line-clamp-2 max-w-[260px] text-xs text-muted-foreground"
              title={item.description || "No description"}
            >
              {item.description || "No extended category description provided."}
            </span>
          );
        },
      },
      {
        id: "productsCount",
        header: "Assigned Products",
        cell: ({ row }) => {
          const count = Number(row.original.productsCount || row.original._count?.products || 0);
          return (
            <StatusBadge
              tone="info"
              label={`${count} Product${count !== 1 ? "s" : ""}`}
            />
          );
        },
      },
      {
        id: "level",
        header: "Taxonomy Level",
        cell: ({ row }) => {
          const item = row.original;
          const isSub = item._isSubcategory || Boolean(item.parentId);
          return (
            <Badge variant="secondary" className="text-xs font-medium">
              {isSub ? "Sub-Category" : "Top-Level"}
            </Badge>
          );
        },
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <StatusBadge
            tone={row.original.isActive !== false ? "success" : "neutral"}
            label={row.original.isActive !== false ? "Active" : "Inactive"}
          />
        ),
      },
      {
        id: "actions",
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleInspectCategory(item.slug)}
                data-testid={`inspect-category-${item.slug}`}
                title={`Inspect products for ${item.name}`}
              >
                {item._isSubcategory ? "Inspect" : "Inspect Products"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  handleOpenEditCategory(item, item._isSubcategory ? item._parentId : "")
                }
                data-testid={`edit-category-${item.slug || item.id}`}
                title={`Edit ${item.name}`}
              >
                Edit
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleToggleCategoryStatus(item)}
                data-testid={`toggle-status-${item.slug || item.id}`}
                title={
                  item.isActive !== false
                    ? item._isSubcategory
                      ? "Deactivate subcategory"
                      : "Deactivate category"
                    : item._isSubcategory
                    ? "Activate subcategory"
                    : "Activate category"
                }
              >
                {item.isActive !== false ? "Deactivate" : "Activate"}
              </Button>
            </div>
          );
        },
      },
    ],
    [
      expandedCategories,
      handleInspectCategory,
      handleOpenEditCategory,
      handleToggleCategoryStatus,
      toggleExpandCategory,
    ]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Category Hierarchy"
        description="Configure product classifications, parent-child hierarchies, and catalog organization."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => loadCategories()}
              disabled={loading}
              title="Refresh categories"
              data-testid="refresh-categories-btn"
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh Categories
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setIsAddModalOpen(true)}
              data-testid="add-category-btn"
            >
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Add Category
            </Button>
          </div>
        }
      />

      {error && (
        <ErrorState
          title="Category Error"
          message={error}
          onRetry={loadCategories}
        />
      )}

      {/* Category Summary KPI Grid */}
      {categories.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Total Categories"
            value={totalCategoriesCount.toLocaleString("en-IN")}
            icon={FolderTree}
          />
          <StatCard
            label="Active Classifications"
            value={activeClassificationsCount.toLocaleString("en-IN")}
            icon={CheckCircle2}
            changeTone="positive"
          />
          <StatCard
            label="Associated Products"
            value={totalAssociatedProducts.toLocaleString("en-IN")}
            icon={Package}
          />
          <StatCard
            label="Top-Level Categories"
            value={topLevelTaxonomiesCount.toLocaleString("en-IN")}
            icon={Tags}
          />
        </div>
      )}

      {/* Search and Filters */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search by category name, slug, or description..."
        searchLabel="Search categories"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={handleClearFilters}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by product association"
            >
              <option value="all">All Categories ({totalCategoriesCount})</option>
              <option value="with_products">With Assigned Products</option>
              <option value="empty">Empty Categories (0 Products)</option>
              <option value="active">Active Categories Only</option>
              <option value="inactive">Inactive Categories Only</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              aria-label="Sort categories"
            >
              <option value="default">Default (Fasteners 1st, Electronics 2nd)</option>
              <option value="name_asc">Name (A–Z)</option>
              <option value="name_desc">Name (Z–A)</option>
              <option value="products_desc">Products Count: High to Low</option>
              <option value="products_asc">Products Count: Low to High</option>
            </select>
          </div>
        }
      />

      {/* Categories Table */}
      <DataTable
        columns={columns}
        data={flattenedRows}
        loading={loading}
        skeletonRows={6}
        ariaLabel="Product categories directory"
        emptyTitle={hasActiveFilters ? "No Matching Categories Found" : "No Categories Found"}
        emptyDescription={
          hasActiveFilters
            ? "No product categories matched your search term or filter parameters. Reset your filters to view all catalog categories."
            : "No product categories are currently registered in the catalog."
        }
        onClearFilters={hasActiveFilters ? handleClearFilters : undefined}
        emptyAction={
          !hasActiveFilters ? (
            <Button type="button" size="sm" onClick={() => setIsAddModalOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Add First Category
            </Button>
          ) : undefined
        }
        getRowId={(row) => String(row.id || row.slug)}
      />

      {/* Inspect Category Products Sheet */}
      <Sheet
        open={Boolean(selectedCategorySlug)}
        onOpenChange={(open) => !open && setSelectedCategorySlug(null)}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader className="border-b border-border pb-4">
            <SheetTitle>
              Category: {inspectData?.category?.name || selectedCategorySlug}
            </SheetTitle>
            <SheetDescription>
              Assigned catalog products and hierarchy metadata.
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-4 py-4">
            {inspectLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-32 w-full" />
              </div>
            ) : inspectData?.error ? (
              <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{inspectData.error}</span>
              </div>
            ) : (
              <>
                <div className="flex items-start gap-3.5 rounded-lg border border-border bg-muted/40 p-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Folder className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-base font-semibold text-foreground">
                      {inspectData?.category?.name || selectedCategorySlug}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">
                      /{inspectData?.category?.slug || selectedCategorySlug}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      <StatusBadge
                        tone={inspectData?.category?.isActive === false ? "neutral" : "success"}
                        label={inspectData?.category?.isActive === false ? "Inactive" : "Active"}
                      />
                      <StatusBadge
                        tone="info"
                        label={`${inspectData?.products?.length || 0} Products`}
                      />
                      {inspectData?.category?.id && (
                        <Badge variant="outline" className="font-mono text-[11px]">
                          ID: {inspectData.category.id.slice(0, 8)}...
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>

                {inspectData?.category?.description && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      Category Description
                    </span>
                    <p className="text-sm leading-relaxed text-foreground">
                      {inspectData.category.description}
                    </p>
                  </div>
                )}

                <div className="space-y-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Active Catalog Products ({inspectData?.products?.length || 0})
                  </span>

                  {(inspectData?.products || []).length === 0 ? (
                    <div className="rounded-lg border border-border bg-muted/40 p-6 text-center text-sm text-muted-foreground">
                      No products are currently assigned to this category classification.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-sm">
                        <thead className="border-b border-border bg-muted/50 text-xs uppercase text-muted-foreground">
                          <tr>
                            <th scope="col" className="px-3 py-2.5 text-left font-semibold">Product Name</th>
                            <th scope="col" className="px-3 py-2.5 text-left font-semibold">Slug</th>
                            <th scope="col" className="px-3 py-2.5 text-left font-semibold">Brand</th>
                            <th scope="col" className="px-3 py-2.5 text-left font-semibold">Variants</th>
                            <th scope="col" className="px-3 py-2.5 text-right font-semibold">Price</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {(inspectData?.products || []).map((p: any) => (
                            <tr key={p.id}>
                              <td className="px-3 py-2.5 font-medium text-foreground">{p.name}</td>
                              <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">
                                {p.slug}
                              </td>
                              <td className="px-3 py-2.5 text-foreground">
                                {p.brand || "VERTEX"}
                              </td>
                              <td className="px-3 py-2.5 text-xs text-muted-foreground">
                                {p.variants?.length || 1} SKU(s)
                              </td>
                              <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-primary">
                                {formatINR(p.price || 0)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <SheetFooter className="border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedCategorySlug(null)}
            >
              Close
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Edit Category Dialog */}
      <Dialog
        open={Boolean(editingCategory)}
        onOpenChange={(open) => !open && setEditingCategory(null)}
      >
        <DialogContent className="max-w-lg">
          {editingCategory && (
            <>
              <DialogHeader>
                <DialogTitle>Edit Category: {editingCategory.name}</DialogTitle>
                <DialogDescription>
                  Update display name, slug, visibility, and catalog description.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleUpdateCategory} className="space-y-4">
                {editModalMessage && (
                  <div
                    role="alert"
                    className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
                      editModalMessage.type === "success"
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                    }`}
                  >
                    {editModalMessage.type === "success" ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{editModalMessage.text}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="edit-cat-name">Category Name *</Label>
                  <Input
                    id="edit-cat-name"
                    value={editCategoryForm.name}
                    onChange={(e) =>
                      setEditCategoryForm({ ...editCategoryForm, name: e.target.value })
                    }
                    data-testid="edit-category-name-input"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="edit-cat-slug">URL Slug *</Label>
                  <Input
                    id="edit-cat-slug"
                    className="font-mono"
                    value={editCategoryForm.slug}
                    onChange={(e) =>
                      setEditCategoryForm({ ...editCategoryForm, slug: e.target.value })
                    }
                    required
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-cat-icon">Icon Key</Label>
                    <Input
                      id="edit-cat-icon"
                      value={editCategoryForm.icon}
                      onChange={(e) =>
                        setEditCategoryForm({ ...editCategoryForm, icon: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-cat-status">Catalog Visibility</Label>
                    <select
                      id="edit-cat-status"
                      className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                      value={editCategoryForm.isActive ? "true" : "false"}
                      onChange={(e) =>
                        setEditCategoryForm({
                          ...editCategoryForm,
                          isActive: e.target.value === "true",
                        })
                      }
                    >
                      <option value="true">Active (Visible to Customers)</option>
                      <option value="false">Inactive (Hidden from Storefront)</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="edit-cat-desc">Description</Label>
                  <Textarea
                    id="edit-cat-desc"
                    rows={2}
                    placeholder="Brief description of products in this category..."
                    value={editCategoryForm.description}
                    onChange={(e) =>
                      setEditCategoryForm({ ...editCategoryForm, description: e.target.value })
                    }
                  />
                </div>

                <DialogFooter className="gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditingCategory(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={editModalSubmitting}
                    data-testid="save-category-btn"
                  >
                    {editModalSubmitting ? "Saving..." : "Save Category Changes"}
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Add Category Dialog */}
      <Dialog open={isAddModalOpen} onOpenChange={setIsAddModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add New Category</DialogTitle>
            <DialogDescription>
              Create a new top-level or nested catalog classification.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateCategory} className="space-y-4">
            {modalMessage && (
              <div
                role="alert"
                className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
                  modalMessage.type === "success"
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                }`}
              >
                {modalMessage.type === "success" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{modalMessage.text}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="cat-name">Category Name *</Label>
              <Input
                id="cat-name"
                placeholder="e.g. Sensors & Modules"
                value={newCategory.name}
                onChange={(e) => {
                  const name = e.target.value;
                  const slug = name
                    .toLowerCase()
                    .trim()
                    .replace(/[^\w\s-]/g, "")
                    .replace(/[\s_-]+/g, "-");
                  setNewCategory({ ...newCategory, name, slug });
                }}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cat-slug">URL Slug *</Label>
              <Input
                id="cat-slug"
                className="font-mono"
                value={newCategory.slug}
                onChange={(e) => setNewCategory({ ...newCategory, slug: e.target.value })}
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cat-icon">Icon Key</Label>
                <Input
                  id="cat-icon"
                  value={newCategory.icon}
                  onChange={(e) => setNewCategory({ ...newCategory, icon: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cat-tint">Color Tint Class</Label>
                <select
                  id="cat-tint"
                  className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                  value={newCategory.tint}
                  onChange={(e) => setNewCategory({ ...newCategory, tint: e.target.value })}
                >
                  <option value="tint-blue">Blue Tint (Electronics)</option>
                  <option value="tint-orange">Orange Tint (Fasteners)</option>
                  <option value="tint-green">Green Tint (Hardware)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cat-desc">Description</Label>
              <Textarea
                id="cat-desc"
                rows={2}
                placeholder="Brief description of products in this category..."
                value={newCategory.description}
                onChange={(e) => setNewCategory({ ...newCategory, description: e.target.value })}
              />
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsAddModalOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={modalSubmitting}>
                {modalSubmitting ? "Creating..." : "Create Category"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
