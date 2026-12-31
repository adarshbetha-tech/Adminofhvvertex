import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Image as ImageIcon,
  Info,
  MoreHorizontal,
  Package,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  Tag,
  Trash2,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { singleImgFor } from "@/lib/catalog";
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
import {
  getAdminProducts,
  getAdminCategories,
  createAdminProduct,
  updateAdminProduct,
  updateProductPrice,
  deleteAdminProduct,
  getLowStockThreshold,
  exportAdminProductsToCsv,
  importAdminProductsFromCsv,
  getSampleProductCsvTemplate,
} from "../services/adminApi";
import type { ProductCsvRow, CsvImportRowResult, CsvImportSummary } from "../types";
import {
  saveSpecificationFile,
  getSpecificationFile,
  deleteSpecificationFile,
  openOrDownloadSpecFile,
} from "../services/specFileStorage";
import { formatINR, getStockBadge } from "../utils/formatters";
import type {
  Product,
  ProductCategory,
  ProductVariant,
  CatalogCounts,
  PaginationInfo,
} from "../types";
import { useToast } from "../context/ToastContext";

// Helper: Format file size in B, KB, or MB
const formatFileSize = (bytes: number | string) => {
  const num = Number(bytes);
  if (!num || isNaN(num) || num <= 0) return "0 KB";
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
};

// Helper: Detect potential metric fastener dimensions from file name
const extractFastenerDimensions = (fileName: string = "") => {
  if (!fileName) return null;
  const metricMatch = fileName.match(
    /(?:^|[^a-zA-Z0-9])(M\d+(?:\.\d+)?)\s*[-xX_]\s*(\d+(?:\.\d+)?)(?:\s*mm)?/i,
  );
  if (metricMatch && metricMatch[1] && metricMatch[2]) {
    return `${metricMatch[1].toUpperCase()} × ${metricMatch[2]}mm`;
  }
  const threadOnly = fileName.match(/(?:^|[^a-zA-Z0-9])(M\d+(?:\.\d+)?)(?:$|[^a-zA-Z0-9])/i);
  if (threadOnly && threadOnly[1]) {
    return `${threadOnly[1].toUpperCase()} Standard Metric`;
  }
  return null;
};

const ALLOWED_SPEC_EXTENSIONS = [".pdf", ".xlsx", ".xls", ".csv"];
const MAX_SPEC_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

const ALLOWED_IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
const ALLOWED_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

export interface ProductGalleryItem {
  id: string;
  url: string;
  name: string;
  size?: number;
  file?: File;
  isPrimary?: boolean;
}

// Helper: Calculate total stock quantity across all variants of a product
const getProductTotalStock = (p: any) => {
  if (p?.variants && p.variants.length > 0) {
    return p.variants.reduce((sum: any, v: any) => sum + (Number(v.stockQuantity) || 0), 0);
  }
  return Number(p?.stockQuantity) || 0;
};

// Helper: Calculate minimum price across variants
const getProductMinPrice = (p: any) => {
  if (p?.variants && p.variants.length > 0) {
    const validPrices = p.variants
      .map((v: any) => v.price)
      .filter((pr: any) => pr !== null && pr !== undefined && !isNaN(Number(pr)) && Number(pr) > 0);
    if (validPrices.length > 0) {
      return Math.min(...validPrices.map(Number));
    }
  }
  if (
    p?.price !== null &&
    p?.price !== undefined &&
    !isNaN(Number(p.price)) &&
    Number(p.price) > 0
  ) {
    return Number(p.price);
  }
  return null;
};

// Storefront-consistent thumbnail resolver for product rows and inspection drawer
const resolveProductThumbnail = (p: any): string => {
  return p?.imageUrl || (p?.slug ? singleImgFor(p.slug) : undefined) || "";
};

export default function AdminProducts() {
  const toast = useToast();
  const [products, setProducts] = useState<any[]>([]);
  const [pageSize, setPageSize] = useState<number>(10);
  const [pagination, setPagination] = useState<PaginationInfo>({
    page: 1,
    limit: 10,
    totalItems: 0,
    totalPages: 1,
  });
  const [categories, setCategories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Bulk Selection State
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());

  // Interactive Column Sorting State
  const [columnSortField, setColumnSortField] = useState<
    "name" | "price" | "stock" | "category" | null
  >(null);
  const [columnSortDir, setColumnSortDir] = useState<"asc" | "desc">("asc");

  // Filters, Search & Scope
  const [catalogScope, setCatalogScope] = useState("all"); // "official" | "all" | "fixtures" | "custom"
  const [catalogCounts, setCatalogCounts] = useState({
    official: 0,
    fixtures: 0,
    custom: 0,
    total: 0,
    officialVariants: 0,
    totalVariants: 0,
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [stockFilter, setStockFilter] = useState("all");
  const [selectedSort, setSelectedSort] = useState("newest");
  const [currentPage, setCurrentPage] = useState(1);

  // Dynamic Low-Stock Threshold
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(() => getLowStockThreshold());

  // CSV Export Modal / Progress State
  const [isExporting, setIsExporting] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  // CSV Import Modal State
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importFileName, setImportFileName] = useState<string>("");
  const [importRawText, setImportRawText] = useState<string>("");
  const [importValidation, setImportValidation] = useState<CsvImportSummary | null>(null);
  const [importHeaderErrors, setImportHeaderErrors] = useState<string[]>([]);
  const [importStrategy, setImportStrategy] = useState<"skip" | "update">("skip");
  const [importActiveTab, setImportActiveTab] = useState<"valid" | "invalid">("valid");
  const [isSubmittingImport, setIsSubmittingImport] = useState(false);
  const [importResult, setImportResult] = useState<{
    success: boolean;
    message: string;
    importedCount: number;
    updatedCount: number;
    skippedCount: number;
    errors: string[];
  } | null>(null);

  // Modals & Inspection
  const [inspectingProduct, setInspectingProduct] = useState<any>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalMessage, setModalMessage] = useState<any>(null);

  // Edit Product & Category Modal State
  const [editingProduct, setEditingProduct] = useState<any>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    slug: "",
    categoryId: "",
    brand: "VERTEX",
    hsnCode: "",
    tag: "",
    imageUrl: "",
    description: "",
    price: "",
    stockQuantity: "",
    specificationFileName: "",
    isActive: true,
  });
  const [editModalSubmitting, setEditModalSubmitting] = useState(false);
  const [editModalMessage, setEditModalMessage] = useState<any>(null);

  // Dedicated Price Editing State
  const [pricingProduct, setPricingProduct] = useState<any>(null);
  const [newPriceValue, setNewPriceValue] = useState("");
  const [priceModalSubmitting, setPriceModalSubmitting] = useState(false);
  const [priceModalMessage, setPriceModalMessage] = useState<any>(null);

  // Specification File Upload State
  const [specFile, setSpecFile] = useState<any>(null);
  const [specFileError, setSpecFileError] = useState("");
  const [extractedDimensions, setExtractedDimensions] = useState<any>(null);
  const fileInputRef = useRef<any>(null);
  const editFileInputRef = useRef<any>(null);

  // Product Multi-Image Upload State (Add Product Form)
  const [newProductImages, setNewProductImages] = useState<ProductGalleryItem[]>([]);
  const [newProductImageError, setNewProductImageError] = useState<string>("");
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);

  // Product Multi-Image Upload State (Edit Product Form)
  const [editProductImages, setEditProductImages] = useState<ProductGalleryItem[]>([]);
  const [editImageError, setEditImageError] = useState<string>("");
  const editImageFileInputRef = useRef<HTMLInputElement | null>(null);
  const [editVariants, setEditVariants] = useState<any[]>([]);
  const [removedVariantIds, setRemovedVariantIds] = useState<string[]>([]);

  // Dedicated Replace Image File Input Reference

  const replaceTargetRef = useRef<{ index: number; isEdit: boolean } | null>(null);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);

  // New Product Form State
  const [newProduct, setNewProduct] = useState({
    name: "",
    slug: "",
    categoryId: "",
    brand: "VERTEX",
    hsnCode: "",
    tag: "",
    imageUrl: "",
    description: "",
    sku: "",
    partNumber: "",
    price: "",
    stockQuantity: "50",
  });

  // CSV Text Parser (RFC 4180 Compliant)
  const parseCsvContent = (text: string): { headers: string[]; rows: Record<string, string>[] } => {
    const lines: string[] = [];
    let currentLine = "";
    let insideQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const nextChar = text[i + 1];

      if (char === '"') {
        if (insideQuotes && nextChar === '"') {
          currentLine += '"';
          i++;
        } else {
          insideQuotes = !insideQuotes;
        }
      } else if ((char === "\r" || char === "\n") && !insideQuotes) {
        if (char === "\r" && nextChar === "\n") {
          i++;
        }
        if (currentLine.trim()) {
          lines.push(currentLine);
        }
        currentLine = "";
      } else {
        currentLine += char;
      }
    }
    if (currentLine.trim()) {
      lines.push(currentLine);
    }

    if (lines.length === 0) return { headers: [], rows: [] };

    const parseLine = (line: string): string[] => {
      const cells: string[] = [];
      let currentCell = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        const next = line[i + 1];
        if (c === '"') {
          if (inQuotes && next === '"') {
            currentCell += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (c === "," && !inQuotes) {
          cells.push(currentCell.trim());
          currentCell = "";
        } else {
          currentCell += c;
        }
      }
      cells.push(currentCell.trim());
      return cells;
    };

    const firstLine = lines[0] || "";
    const rawHeaders = parseLine(firstLine).map((h) =>
      h.replace(/^"|"$/g, "").trim().toLowerCase(),
    );
    const parsedRows: Record<string, string>[] = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.trim()) continue;
      const cells = parseLine(line);
      const rowObj: Record<string, string> = {};
      rawHeaders.forEach((h, hIdx) => {
        rowObj[h] = (cells[hIdx] || "").replace(/^"|"$/g, "").trim();
      });
      parsedRows.push(rowObj);
    }

    return { headers: rawHeaders, rows: parsedRows };
  };

  // CSV Validation Engine
  const validateUploadedCsv = (csvText: string) => {
    setImportHeaderErrors([]);
    setImportValidation(null);
    setImportResult(null);

    const { headers, rows } = parseCsvContent(csvText);

    if (headers.length === 0 || rows.length === 0) {
      setImportHeaderErrors(["The uploaded CSV file is empty or contains no data rows."]);
      return;
    }

    // Required column mappings
    const findHeader = (aliases: string[]) => headers.find((h) => aliases.includes(h));
    const nameCol = findHeader(["name", "product_name", "productname", "product"]);
    const skuCol = findHeader(["sku", "part_number", "partnumber", "item_sku"]);
    const catCol = findHeader(["category", "category_name", "categoryname", "cat"]);
    const priceCol = findHeader(["price", "unit_price", "selling_price", "rate"]);
    const stockCol = findHeader(["stock", "quantity", "stock_quantity", "qty", "units"]);

    const missingRequired: string[] = [];
    if (!nameCol) missingRequired.push("Product Name (e.g. 'name' or 'product_name')");
    if (!skuCol) missingRequired.push("SKU (e.g. 'sku')");
    if (!priceCol) missingRequired.push("Price (e.g. 'price')");
    if (!stockCol) missingRequired.push("Stock (e.g. 'stock')");

    if (missingRequired.length > 0) {
      setImportHeaderErrors([
        `Missing required columns: ${missingRequired.join(", ")}.`,
        `Detected columns in file: ${headers.join(", ") || "(none)"}`,
      ]);
      return;
    }

    // Index existing SKUs from active catalog
    const existingMap = new Map<string, Product>();
    products.forEach((p) => {
      if (p.variants) {
        p.variants.forEach((v: any) => {
          if (v.sku) existingMap.set(v.sku.toLowerCase().trim(), p);
        });
      }
      if (p.sku) existingMap.set(p.sku.toLowerCase().trim(), p);
    });

    const fileSeenSkus = new Set<string>();
    const validRows: CsvImportRowResult[] = [];
    const invalidRows: CsvImportRowResult[] = [];
    const duplicateSkuRows: CsvImportRowResult[] = [];

    rows.forEach((r, idx) => {
      const rowNum = idx + 2; // header is row 1
      const rawName = r[nameCol!];
      const rawSku = r[skuCol!];
      const rawCat = catCol ? r[catCol] : "Fasteners";
      const rawSub = r["subcategory"] || r["sub_category"] || "";
      const rawPrice = r[priceCol!];
      const rawMrp = r["mrp"] || r["list_price"] || "";
      const rawStock = r[stockCol!];
      const rawDesc = r["description"] || r["desc"] || "";
      const rawHsn = String(r["hsncode"] || r["hsn_code"] || r["hsn"] || "").trim();
      const rawBrand = r["brand"] || "HV Vertex";
      const rawUnit = r["unit"] || r["packsize"] || r["pack_size"] || "Unit";

      const errors: string[] = [];

      if (!rawName || !rawName.trim()) {
        errors.push("Missing product name");
      }
      if (!rawSku || !rawSku.trim()) {
        errors.push("Missing SKU code");
      }
      if (!rawHsn) {
        errors.push("Missing HSN code (explicit verified classification required)");
      } else if (!/^\d{4,8}$/.test(rawHsn)) {
        errors.push(`Invalid HSN code '${rawHsn}' (expected 4 to 8 numeric digits)`);
      }

      const cleanSku = (rawSku || "").trim();
      const skuLower = cleanSku.toLowerCase();

      if (cleanSku && fileSeenSkus.has(skuLower)) {
        errors.push(`Duplicate SKU '${cleanSku}' repeated within CSV file`);
      } else if (cleanSku) {
        fileSeenSkus.add(skuLower);
      }

      const numPrice = Number(rawPrice);
      if (!Number.isFinite(numPrice) || numPrice <= 0) {
        errors.push(`Invalid price value '${rawPrice}' (must be a positive number)`);
      } else if (numPrice === 1) {
        errors.push(
          "Price INR 1.00 is blocked in catalog imports (Finding H-17/C-03). Provide verified product pricing.",
        );
      }

      const numStock = Number(rawStock);
      if (isNaN(numStock) || numStock < 0 || !Number.isInteger(numStock)) {
        errors.push(`Invalid stock quantity '${rawStock}' (must be a non-negative integer)`);
      }

      const isDuplicateInCatalog = cleanSku ? existingMap.has(skuLower) : false;
      const existingProd = isDuplicateInCatalog ? existingMap.get(skuLower) : undefined;

      const parsedRowData: Partial<ProductCsvRow> = {
        name: rawName || "",
        sku: cleanSku,
        category: rawCat || "General",
        subcategory: rawSub,
        price: !isNaN(numPrice) ? numPrice : 0,
        mrp: !isNaN(Number(rawMrp)) ? Number(rawMrp) : undefined,
        stock: !isNaN(numStock) ? numStock : 0,
        description: rawDesc,
        hsnCode: rawHsn,
        brand: rawBrand,
        unit: rawUnit,
      };

      const resultRow: CsvImportRowResult = {
        rowNumber: rowNum,
        data: parsedRowData,
        isValid: errors.length === 0,
        errors,
        isDuplicateSku: isDuplicateInCatalog,
        existingProduct: existingProd,
      };

      if (errors.length > 0) {
        invalidRows.push(resultRow);
      } else {
        validRows.push(resultRow);
        if (isDuplicateInCatalog) {
          duplicateSkuRows.push(resultRow);
        }
      }
    });

    setImportValidation({
      totalRows: rows.length,
      validRows,
      invalidRows,
      duplicateSkuRows,
    });
    setImportActiveTab(validRows.length > 0 ? "valid" : "invalid");
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      setImportRawText(text);
      validateUploadedCsv(text);
    };
    reader.readAsText(file);
  };

  const handleDownloadSampleTemplate = () => {
    const templateContent = getSampleProductCsvTemplate();
    const blob = new Blob([templateContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "vertex_product_import_template.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExecuteImport = async () => {
    if (!importValidation || importValidation.validRows.length === 0) return;

    try {
      setIsSubmittingImport(true);
      const rowsToImport = importValidation.validRows.map((r) => r.data as ProductCsvRow);
      const res = await importAdminProductsFromCsv(rowsToImport, {
        updateDuplicates: importStrategy === "update",
        operator: "Chief Administrator",
      });

      setImportResult({
        success: true,
        message: `Successfully imported ${res.importedCount} new products and updated ${res.updatedCount} existing catalog items (${res.skippedCount} duplicates skipped).`,
        importedCount: res.importedCount,
        updatedCount: res.updatedCount,
        skippedCount: res.skippedCount,
        errors: res.errors,
      });

      await loadProducts();
    } catch (err: any) {
      setImportResult({
        success: false,
        message: err.message || "Failed to import CSV products.",
        importedCount: 0,
        updatedCount: 0,
        skippedCount: 0,
        errors: [err.message || "Unknown error during import execution."],
      });
    } finally {
      setIsSubmittingImport(false);
    }
  };

  const handleDownloadCatalogCsv = async (scope: "all" | "filtered" = "all") => {
    try {
      setIsExporting(true);
      setExportFeedback("Generating RFC-4180 catalog CSV export from store database...");

      const csvContent = await exportAdminProductsToCsv({
        search: scope === "filtered" ? searchQuery : undefined,
        category: scope === "filtered" ? selectedCategory : undefined,
        stockStatus: scope === "filtered" ? stockFilter : undefined,
        scope: "all",
      });

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const dateStr = new Date().toISOString().slice(0, 10);
      link.download =
        scope === "filtered"
          ? `vertex_catalog_filtered_${dateStr}.csv`
          : `vertex_catalog_full_39_products_${dateStr}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setExportFeedback("Catalog CSV exported successfully!");
      setTimeout(() => setExportFeedback(null), 3000);
    } catch (err: any) {
      setExportFeedback(`Export error: ${err.message || "Failed to generate CSV."}`);
    } finally {
      setIsExporting(false);
    }
  };

  const loadProducts = useCallback(async () => {
    setLowStockThreshold(getLowStockThreshold());
    try {
      setLoading(true);
      setError(null);
      const res = await getAdminProducts({
        q: searchQuery,
        category: selectedCategory,
        stockStatus: stockFilter,
        sort: selectedSort,
        page: currentPage,
        limit: pageSize,
        scope: catalogScope,
      });

      if (res?.products) {
        setProducts(res.products);
        if (res.counts) {
          setCatalogCounts(res.counts);
        }
        if (res.pagination) {
          setPagination(res.pagination);
          if (res.pagination.totalPages > 0 && currentPage > res.pagination.totalPages) {
            setCurrentPage(res.pagination.totalPages);
          }
        }
      }
    } catch (err: any) {
      setError(err.message || "Failed to load products from catalog API.");
    } finally {
      setLoading(false);
    }
  }, [
    searchQuery,
    selectedCategory,
    stockFilter,
    selectedSort,
    currentPage,
    catalogScope,
    pageSize,
  ]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    async function loadCats() {
      try {
        const catRes = await getAdminCategories();
        if (catRes?.categories) {
          // Keep only official categories (Fasteners and Electronic Products)
          const legacyFixtureCategoryIds = new Set(["cat-nuts", "cat-automation", "cat-tools"]);
          const officialCats = catRes.categories.filter((c: any) => {
            if (c.isOfficial === false) return false;
            if (
              catRes.categories.some(
                (cat: any) => cat.id === "cat-fasteners" || cat.id === "cat-electronics",
              )
            ) {
              if (legacyFixtureCategoryIds.has(c.id)) return false;
            }
            return true;
          });
          setCategories(officialCats);
          if (officialCats.length > 0 && !newProduct.categoryId) {
            setNewProduct((prev: any) => ({ ...prev, categoryId: officialCats[0].id }));
          }
        }
      } catch (e: any) {
        console.error("[Products] Failed to load categories:", e);
        toast.error(e?.message || "Failed to load categories from database.");
      }
    }
    loadCats();
  }, []);

  // Prevent background page from scrolling while dialog modal is open
  useEffect(() => {
    if (isAddModalOpen || editingProduct || pricingProduct) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isAddModalOpen, editingProduct, pricingProduct]);

  const handleNameChange = (e: any) => {
    const name = e.target.value;
    const slug = name
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, "")
      .replace(/[\s_-]+/g, "-")
      .replace(/^-+|-+$/g, "");

    setNewProduct((prev: any) => ({
      ...prev,
      name,
      slug:
        prev.slug === "" || prev.slug === prev.name.toLowerCase().replace(/\s+/g, "-")
          ? slug
          : prev.slug,
      sku: prev.sku === "" ? `VTX-${slug.slice(0, 8).toUpperCase()}` : prev.sku,
    }));
  };

  // File selection and validation handler
  const handleFileSelect = (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSpecFileError("");

    const name = file.name || "";
    const ext = name.slice(name.lastIndexOf(".")).toLowerCase();

    if (!ALLOWED_SPEC_EXTENSIONS.includes(ext)) {
      setSpecFile(null);
      setExtractedDimensions(null);
      setSpecFileError(
        `Unsupported file format (${ext || "unknown"}). Allowed formats: PDF (.pdf), Excel (.xlsx, .xls), and CSV (.csv).`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    if (file.size > MAX_SPEC_FILE_SIZE) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1);
      setSpecFile(null);
      setExtractedDimensions(null);
      setSpecFileError(
        `File size exceeds 10 MB limit (${sizeMB} MB). Please attach a compressed technical datasheet.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setSpecFile(file);
    setSpecFileError("");

    const extracted = extractFastenerDimensions(file.name);
    if (extracted) {
      setExtractedDimensions(extracted);
    } else {
      setExtractedDimensions(null);
    }
  };

  const handleRemoveSpecFile = () => {
    setSpecFile(null);
    setSpecFileError("");
    setExtractedDimensions(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleApplyExtractedDimensions = () => {
    if (extractedDimensions) {
      setNewProduct((prev: any) => ({
        ...prev,
        partNumber: prev.partNumber
          ? `${prev.partNumber} (${extractedDimensions})`
          : extractedDimensions,
        description: prev.description
          ? `${prev.description}\nDimensions: ${extractedDimensions}`
          : `Dimensions: ${extractedDimensions}`,
      }));
      setExtractedDimensions(null);
    }
  };

  // Helper: Validate individual product image format and size
  const validateImageFile = (file: File): { valid: boolean; error?: string } => {
    const name = file.name || "";
    const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
    const isValidExt = ALLOWED_IMAGE_EXTENSIONS.includes(ext);
    const isValidMime = ALLOWED_IMAGE_MIME_TYPES.includes(file.type);

    if (!isValidExt && !isValidMime) {
      return {
        valid: false,
        error: `Unsupported format for '${file.name}' (${ext || file.type || "unknown"}). Allowed formats: JPG, JPEG, PNG, and WEBP.`,
      };
    }

    if (file.size > MAX_IMAGE_FILE_SIZE) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
      return {
        valid: false,
        error: `File '${file.name}' (${sizeMB} MB) exceeds the 5 MB maximum limit. Please upload a smaller image.`,
      };
    }

    return { valid: true };
  };

  // Multiple Product Images Selection and Validation Handler
  const handleSelectProductImages = async (
    e: React.ChangeEvent<HTMLInputElement>,
    isEdit = false,
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    if (isEdit) {
      setEditImageError("");
    } else {
      setNewProductImageError("");
    }

    const errors: string[] = [];
    const validFiles: File[] = [];

    Array.from(files).forEach((file) => {
      const check = validateImageFile(file);
      if (!check.valid) {
        errors.push(check.error || `Invalid file: ${file.name}`);
      } else {
        validFiles.push(file);
      }
    });

    if (errors.length > 0) {
      const errorMsg = errors.join(" ");
      if (isEdit) {
        setEditImageError(errorMsg);
      } else {
        setNewProductImageError(errorMsg);
      }
      toast.error(errors[0] || "Image validation failed.");
    }

    if (validFiles.length > 0) {
      const readPromises = validFiles.map((file) => {
        return new Promise<ProductGalleryItem>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (event) => {
            const result = (event.target?.result as string) || "";
            resolve({
              id: `img-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
              url: result,
              name: file.name,
              size: file.size,
              file,
              isPrimary: false,
            });
          };
          reader.onerror = () => reject(new Error(`Failed to read file ${file.name}`));
          reader.readAsDataURL(file);
        });
      });

      try {
        const newItems = await Promise.all(readPromises);
        if (isEdit) {
          setEditProductImages((prev) => {
            const combined = [...prev, ...newItems];
            if (combined.length > 0 && !combined.some((item) => item.isPrimary)) {
              combined[0]!.isPrimary = true;
            }
            if (combined[0]) {
              setEditForm((f: any) => ({ ...f, imageUrl: combined[0]!.url }));
            }
            return combined;
          });
          toast.success(
            newItems.length === 1
              ? `Added '${newItems[0]?.name}' to product gallery.`
              : `Added ${newItems.length} images to product gallery.`,
          );
        } else {
          setNewProductImages((prev) => {
            const combined = [...prev, ...newItems];
            if (combined.length > 0 && !combined.some((item) => item.isPrimary)) {
              combined[0]!.isPrimary = true;
            }
            if (combined[0]) {
              setNewProduct((p: any) => ({ ...p, imageUrl: combined[0]!.url }));
            }
            return combined;
          });
          toast.success(
            newItems.length === 1
              ? `Added '${newItems[0]?.name}' to product gallery.`
              : `Added ${newItems.length} images to product gallery.`,
          );
        }
      } catch {
        const msg = "Failed to read some uploaded images. Please try again.";
        if (isEdit) setEditImageError(msg);
        else setNewProductImageError(msg);
        toast.error(msg);
      }
    }

    // Reset input so identical or subsequent files can be selected
    e.target.value = "";
  };

  // Remove individual image from gallery
  const handleRemoveGalleryImage = (index: number, isEdit = false) => {
    if (isEdit) {
      setEditProductImages((prev) => {
        const next = prev.filter((_, idx) => idx !== index);
        if (next.length > 0) {
          if (!next.some((item) => item.isPrimary)) {
            next[0]!.isPrimary = true;
          }
          setEditForm((f: any) => ({ ...f, imageUrl: next[0]!.url }));
        } else {
          setEditForm((f: any) => ({ ...f, imageUrl: "" }));
        }
        return next;
      });
      toast.success("Image removed from gallery.");
    } else {
      setNewProductImages((prev) => {
        const next = prev.filter((_, idx) => idx !== index);
        if (next.length > 0) {
          if (!next.some((item) => item.isPrimary)) {
            next[0]!.isPrimary = true;
          }
          setNewProduct((p: any) => ({ ...p, imageUrl: next[0]!.url }));
        } else {
          setNewProduct((p: any) => ({ ...p, imageUrl: "" }));
        }
        return next;
      });
      toast.success("Image removed from gallery.");
    }
  };

  // Set selected gallery image as primary
  const handleSetPrimaryGalleryImage = (index: number, isEdit = false) => {
    if (isEdit) {
      setEditProductImages((prev) => {
        if (index < 0 || index >= prev.length) return prev;
        const target = prev[index]!;
        const remaining = prev.filter((_, idx) => idx !== index);
        const reordered = [
          { ...target, isPrimary: true },
          ...remaining.map((item) => ({ ...item, isPrimary: false })),
        ];
        setEditForm((f: any) => ({ ...f, imageUrl: reordered[0]!.url }));
        return reordered;
      });
      toast.success("Primary product image updated.");
    } else {
      setNewProductImages((prev) => {
        if (index < 0 || index >= prev.length) return prev;
        const target = prev[index]!;
        const remaining = prev.filter((_, idx) => idx !== index);
        const reordered = [
          { ...target, isPrimary: true },
          ...remaining.map((item) => ({ ...item, isPrimary: false })),
        ];
        setNewProduct((p: any) => ({ ...p, imageUrl: reordered[0]!.url }));
        return reordered;
      });
      toast.success("Primary product image updated.");
    }
  };

  // Reorder gallery images (move left/right or up/down)
  const handleReorderGalleryImage = (index: number, direction: "up" | "down", isEdit = false) => {
    const swap = (list: ProductGalleryItem[]) => {
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= list.length) return list;
      const copy = [...list];
      const temp = copy[index]!;
      copy[index] = copy[targetIndex]!;
      copy[targetIndex] = temp;
      return copy.map((item, idx) => ({
        ...item,
        isPrimary: idx === 0,
      }));
    };

    if (isEdit) {
      setEditProductImages((prev) => {
        const next = swap(prev);
        if (next[0]) {
          setEditForm((f: any) => ({ ...f, imageUrl: next[0]!.url }));
        }
        return next;
      });
    } else {
      setNewProductImages((prev) => {
        const next = swap(prev);
        if (next[0]) {
          setNewProduct((p: any) => ({ ...p, imageUrl: next[0]!.url }));
        }
        return next;
      });
    }
  };

  // Trigger replacement of individual image
  const handleTriggerReplaceGalleryImage = (index: number, isEdit = false) => {
    replaceTargetRef.current = { index, isEdit };
    if (replaceFileInputRef.current) {
      replaceFileInputRef.current.value = "";
      replaceFileInputRef.current.click();
    }
  };

  // Execute replacement of individual image
  const handleExecuteReplaceImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = replaceTargetRef.current;
    if (!file || !target) return;

    const check = validateImageFile(file);
    if (!check.valid) {
      if (target.isEdit) setEditImageError(check.error || "Invalid file");
      else setNewProductImageError(check.error || "Invalid file");
      toast.error(check.error || "Invalid file");
      e.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const result = (event.target?.result as string) || "";
      const updatedItem: ProductGalleryItem = {
        id: `img-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        url: result,
        name: file.name,
        size: file.size,
        file,
        isPrimary: target.index === 0,
      };

      if (target.isEdit) {
        setEditProductImages((prev) => {
          const next = [...prev];
          if (target.index >= 0 && target.index < next.length) {
            next[target.index] = { ...updatedItem, isPrimary: target.index === 0 };
            if (target.index === 0) {
              setEditForm((f: any) => ({ ...f, imageUrl: result }));
            }
          }
          return next;
        });
        toast.success(`Replaced image with '${file.name}'.`);
      } else {
        setNewProductImages((prev) => {
          const next = [...prev];
          if (target.index >= 0 && target.index < next.length) {
            next[target.index] = { ...updatedItem, isPrimary: target.index === 0 };
            if (target.index === 0) {
              setNewProduct((p: any) => ({ ...p, imageUrl: result }));
            }
          }
          return next;
        });
        toast.success(`Replaced image with '${file.name}'.`);
      }
    };
    reader.onerror = () => {
      const msg = `Failed to read replacement image file '${file.name}'.`;
      if (target.isEdit) setEditImageError(msg);
      else setNewProductImageError(msg);
      toast.error(msg);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  // Backward compatibility alias for single image removal
  const handleRemoveProductImage = (isEdit = false) => {
    if (isEdit) {
      setEditProductImages([]);
      setEditImageError("");
      setEditForm((prev) => ({ ...prev, imageUrl: "" }));
      if (editImageFileInputRef.current) editImageFileInputRef.current.value = "";
    } else {
      setNewProductImages([]);
      setNewProductImageError("");
      setNewProduct((prev: any) => ({ ...prev, imageUrl: "" }));
      if (imageFileInputRef.current) imageFileInputRef.current.value = "";
    }
  };

  const handleCreateProduct = async (e: any) => {
    e.preventDefault();
    setModalMessage(null);

    if (!newProduct.name.trim() || !newProduct.sku.trim() || !newProduct.price) {
      setModalMessage({
        type: "error",
        text: "Please provide a product name, variant SKU, and unit price.",
      });
      return;
    }

    try {
      setModalSubmitting(true);
      const primaryUrl = newProductImages[0]?.url || newProduct.imageUrl || null;
      const galleryUrls = newProductImages.map((img) => img.url);

      const res = await createAdminProduct({
        ...newProduct,
        imageUrl: primaryUrl,
        imageGallery: galleryUrls.length > 0 ? galleryUrls : primaryUrl ? [primaryUrl] : [],
        price: parseFloat(newProduct.price),
        stockQuantity: parseInt(newProduct.stockQuantity, 10) || 0,
        specificationFileName: specFile ? specFile.name : null,
        specificationFileSize: specFile ? specFile.size : null,
        specificationFileType: specFile ? specFile.type : null,
        hasSpecificationFile: Boolean(specFile),
      });

      if (specFile && (res?.product?.id || res?.product?.slug || newProduct.slug)) {
        try {
          await saveSpecificationFile(
            res?.product?.id || res?.product?.slug || newProduct.slug,
            specFile,
          );
        } catch {
          // Fallback handled gracefully
        }
      }

      const createdName = res?.product?.name || newProduct.name;
      setModalMessage({
        type: "success",
        text: `Product '${createdName}' registered successfully!`,
      });
      toast.success(`Product '${createdName}' registered successfully!`);

      await loadProducts();

      setTimeout(() => {
        setIsAddModalOpen(false);
        setNewProduct({
          name: "",
          slug: "",
          categoryId: categories[0]?.id || "",
          brand: "VERTEX",
          hsnCode: "",
          tag: "",
          imageUrl: "",
          description: "",
          sku: "",
          partNumber: "",
          price: "",
          stockQuantity: "50",
        });
        handleRemoveSpecFile();
        setNewProductImages([]);
        setNewProductImageError("");
        setModalMessage(null);
      }, 1200);
    } catch (err: any) {
      const msg = err?.message || "Failed to create product in database.";
      setModalMessage({
        type: "error",
        text: msg,
      });
      toast.error(msg);
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleStartEditProduct = (product: any) => {
    setEditingProduct(product);
    const initialCatId =
      product.subcategory?.id ||
      product.categoryId ||
      product.category?.id ||
      categories[0]?.id ||
      "";
    const firstVariant = product.variants?.[0] || {};
    const effectivePrice =
      firstVariant.price !== undefined && firstVariant.price !== null
        ? String(firstVariant.price)
        : product.price !== undefined && product.price !== null
          ? String(product.price)
          : "";
    const effectiveStock =
      firstVariant.stockQuantity !== undefined && firstVariant.stockQuantity !== null
        ? String(firstVariant.stockQuantity)
        : product.stockQuantity !== undefined && product.stockQuantity !== null
          ? String(product.stockQuantity)
          : "50";

    setEditForm({
      name: product.name || "",
      slug: product.slug || "",
      categoryId: initialCatId,
      brand: product.brand || "VERTEX",
      hsnCode: product.hsnCode || "",
      tag: product.tag || "",
      imageUrl: product.imageUrl || "",
      description: product.description || "",
      price: effectivePrice,
      stockQuantity: effectiveStock,
      specificationFileName: product.specificationFileName || "",
      isActive: product.isActive !== false,
    });
    let initialGallery: ProductGalleryItem[] = [];
    if (
      product.imageGallery &&
      Array.isArray(product.imageGallery) &&
      product.imageGallery.length > 0
    ) {
      initialGallery = product.imageGallery.map((url: string, idx: number) => ({
        id: `img-edit-${idx}-${Date.now()}`,
        url,
        name:
          idx === 0
            ? product.name
              ? `${product.name} (Primary)`
              : "Primary Image"
            : `Gallery Image ${idx + 1}`,
        isPrimary: idx === 0,
      }));
    } else if (product.imageUrl) {
      initialGallery = [
        {
          id: `img-edit-0-${Date.now()}`,
          url: product.imageUrl,
          name: product.name ? `${product.name} Image` : "Primary Image",
          isPrimary: true,
        },
      ];
    }
    setEditProductImages(initialGallery);
    setEditImageError("");
    if (editImageFileInputRef.current) editImageFileInputRef.current.value = "";
    const initialVariants = (product.variants || []).map((v: any, idx: number) => ({
      id: v.id || `var-${product.id}-${idx}`,
      sku: v.sku || `SKU-${idx + 1}`,
      name: v.name || `Variant ${idx + 1}`,
      dimensions: v.dimensions || "",
      packSize: v.packSize || "",
      price: v.price !== null && v.price !== undefined ? String(v.price) : "",
      stockQuantity:
        v.stockQuantity !== null && v.stockQuantity !== undefined ? String(v.stockQuantity) : "50",
      inStock: v.inStock !== false,
    }));
    setEditVariants(initialVariants);
    setRemovedVariantIds([]);
    setEditModalMessage(null);
  };

  const handleEditSpecFileSelect = async (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const name = file.name || "";
    const ext = name.slice(name.lastIndexOf(".")).toLowerCase();

    if (!ALLOWED_SPEC_EXTENSIONS.includes(ext)) {
      setEditModalMessage({
        type: "error",
        text: `Unsupported file format (${ext || "unknown"}). Allowed formats: PDF (.pdf), Excel (.xlsx, .xls), and CSV (.csv).`,
      });
      if (editFileInputRef.current) editFileInputRef.current.value = "";
      return;
    }

    if (file.size > MAX_SPEC_FILE_SIZE) {
      setEditModalMessage({
        type: "error",
        text: `File size exceeds 10 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`,
      });
      if (editFileInputRef.current) editFileInputRef.current.value = "";
      return;
    }

    try {
      await saveSpecificationFile(editingProduct.id, file);
      setEditForm((prev: any) => ({
        ...prev,
        specificationFileName: file.name,
      }));
      setEditModalMessage({
        type: "success",
        text: `Specification file "${file.name}" uploaded and attached to product.`,
      });
    } catch {
      setEditModalMessage({
        type: "error",
        text: "Failed to store specification file.",
      });
    }
  };

  const handleDeleteEditSpecFile = () => {
    if (editingProduct?.id) {
      deleteSpecificationFile(editingProduct.id);
    }
    setEditForm((prev: any) => ({
      ...prev,
      specificationFileName: "",
    }));
    if (editFileInputRef.current) editFileInputRef.current.value = "";
    setEditModalMessage({
      type: "success",
      text: "Specification attachment removed.",
    });
  };

  const handleViewEditSpecFile = () => {
    const record =
      getSpecificationFile(editingProduct?.id) ||
      getSpecificationFile(editForm.specificationFileName);
    openOrDownloadSpecFile(editForm.specificationFileName, record?.dataUrl);
  };

  const handleSaveEditProduct = async (e: any) => {
    e.preventDefault();
    setEditModalMessage(null);

    if (!editForm.name.trim()) {
      setEditModalMessage({
        type: "error",
        text: "Product name is required.",
      });
      return;
    }

    if (!editForm.categoryId) {
      setEditModalMessage({
        type: "error",
        text: "Please select a valid category for this product.",
      });
      return;
    }

    if (editForm.price !== "" && (isNaN(Number(editForm.price)) || Number(editForm.price) <= 0)) {
      setEditModalMessage({
        type: "error",
        text: "Selling price must be a positive number.",
      });
      return;
    }

    if (
      editForm.stockQuantity !== "" &&
      (isNaN(Number(editForm.stockQuantity)) ||
        Number(editForm.stockQuantity) < 0 ||
        !Number.isInteger(Number(editForm.stockQuantity)))
    ) {
      setEditModalMessage({
        type: "error",
        text: "Stock quantity must be a non-negative integer.",
      });
      return;
    }

    // Verify the chosen category is active (search top-level categories and subcategories)
    let selectedCatObj = categories.find((c) => c.id === editForm.categoryId);
    let selectedSubObj = null;

    if (!selectedCatObj) {
      for (const parent of categories) {
        const found = (parent.children || []).find((sub: any) => sub.id === editForm.categoryId);
        if (found) {
          selectedCatObj = parent;
          selectedSubObj = found;
          break;
        }
      }
    }

    if (!selectedCatObj) {
      setEditModalMessage({
        type: "error",
        text: "The selected category is not active or could not be found. Please choose an active category.",
      });
      return;
    }

    try {
      setEditModalSubmitting(true);
      const primaryEditImage = editProductImages[0]?.url || editForm.imageUrl.trim() || null;
      const editGalleryUrls = editProductImages.map((img) => img.url);

      const updatePayload: any = {
        name: editForm.name.trim(),
        categoryId: editForm.categoryId,
        brand: editForm.brand.trim() || null,
        tag: editForm.tag.trim() || null,
        description: editForm.description.trim() || null,
        imageUrl: primaryEditImage,
        imageGallery:
          editGalleryUrls.length > 0 ? editGalleryUrls : primaryEditImage ? [primaryEditImage] : [],
        hsnCode: editForm.hsnCode.trim() || null,
        specificationFileName: editForm.specificationFileName.trim() || null,
        isActive: editForm.isActive,
      };

      if (editForm.price !== "") {
        updatePayload.price = parseFloat(editForm.price);
      }
      if (editForm.stockQuantity !== "") {
        updatePayload.stockQuantity = parseInt(editForm.stockQuantity, 10);
      }

      let mappedVariants: any[] | undefined = undefined;
      if (editVariants.length > 0) {
        mappedVariants = editVariants.map((v: any, idx: number) => ({
          id: v.id || `var-${editingProduct.id}-${idx}`,
          sku: v.sku?.trim() || `${editingProduct.slug || "SKU"}-${idx + 1}`,
          name: v.name?.trim() || v.sku?.trim() || `Variant ${idx + 1}`,
          dimensions: v.dimensions?.trim() || undefined,
          packSize: v.packSize?.trim() || undefined,
          price:
            v.price !== "" && v.price !== null && !isNaN(Number(v.price))
              ? parseFloat(v.price)
              : null,
          stockQuantity:
            v.stockQuantity !== "" && v.stockQuantity !== null && !isNaN(Number(v.stockQuantity))
              ? parseInt(v.stockQuantity, 10)
              : 0,
          inStock: Number(v.stockQuantity) > 0,
        }));
        updatePayload.variants = mappedVariants;
      }
      if (removedVariantIds.length > 0) {
        updatePayload.removedVariantIds = removedVariantIds;
      }

      const res = await updateAdminProduct(editingProduct.id, updatePayload);
      const updated = res?.product || {
        ...editingProduct,
        ...editForm,
        ...updatePayload,
        categoryId: selectedCatObj.id,
        category: { id: selectedCatObj.id, name: selectedCatObj.name, slug: selectedCatObj.slug },
        subcategory: selectedSubObj
          ? { id: selectedSubObj.id, name: selectedSubObj.name, slug: selectedSubObj.slug }
          : null,
      };

      setProducts((prev: any) =>
        prev.map((p: any) => {
          if (p.id !== editingProduct.id) return p;
          // Protect and update variant records atomically without losing variant array
          const updatedVariants = (p.variants || []).map((v: any, idx: number) => {
            if (idx === 0) {
              return {
                ...v,
                ...(editForm.price !== "" ? { price: parseFloat(editForm.price) } : {}),
                ...(editForm.stockQuantity !== ""
                  ? { stockQuantity: parseInt(editForm.stockQuantity, 10) }
                  : {}),
              };
            }
            return v;
          });
          return {
            ...p,
            ...updated,
            ...updatePayload,
            imageUrl: primaryEditImage,
            imageGallery:
              editGalleryUrls.length > 0
                ? editGalleryUrls
                : primaryEditImage
                  ? [primaryEditImage]
                  : [],
            price: editForm.price !== "" ? parseFloat(editForm.price) : p.price,
            stockQuantity:
              editForm.stockQuantity !== ""
                ? parseInt(editForm.stockQuantity, 10)
                : p.stockQuantity,
            variants:
              mappedVariants && mappedVariants.length > 0
                ? mappedVariants
                : updatedVariants.length > 0
                  ? updatedVariants
                  : p.variants,
          };
        }),
      );

      if (inspectingProduct?.id === editingProduct.id) {
        setInspectingProduct((prev: any) => ({
          ...prev,
          ...updated,
          ...updatePayload,
          price: editForm.price !== "" ? parseFloat(editForm.price) : prev.price,
          stockQuantity:
            editForm.stockQuantity !== ""
              ? parseInt(editForm.stockQuantity, 10)
              : prev.stockQuantity,
        }));
      }

      setEditModalMessage({
        type: "success",
        text: `Product "${updated.name}" updated successfully across catalog.`,
      });
      toast.success(`Product "${updated.name}" updated successfully across catalog.`);

      setTimeout(() => {
        setEditingProduct(null);
        setEditModalMessage(null);
        loadProducts();
      }, 600);
    } catch (err: any) {
      setEditModalMessage({
        type: "error",
        text: err.message || "Failed to update product category and details.",
      });
      toast.error(err.message || "Failed to update product details.");
    } finally {
      setEditModalSubmitting(false);
    }
  };

  const handleStartEditPrice = (product: any) => {
    setPricingProduct(product);
    const currentPrice = getProductMinPrice(product);
    setNewPriceValue(
      currentPrice !== null && currentPrice !== undefined ? String(currentPrice) : "",
    );
    setPriceModalMessage(null);
  };

  const handleSavePrice = async (e: any) => {
    e.preventDefault();
    setPriceModalMessage(null);

    const parsedPrice = parseFloat(newPriceValue);
    if (isNaN(parsedPrice) || parsedPrice <= 0) {
      setPriceModalMessage({
        type: "error",
        text: "Please enter a valid positive selling price (greater than ₹0).",
      });
      return;
    }

    try {
      setPriceModalSubmitting(true);
      await updateProductPrice(pricingProduct.id, {
        price: parsedPrice,
      });

      // Update local products state immediately across product and all variants
      setProducts((prev: any) =>
        prev.map((p: any) => {
          if (p.id === pricingProduct.id) {
            const updatedVariants = (p.variants || []).map((v: any) => ({
              ...v,
              price: parsedPrice,
            }));
            return {
              ...p,
              price: parsedPrice,
              variants: updatedVariants.length > 0 ? updatedVariants : [{ price: parsedPrice }],
            };
          }
          return p;
        }),
      );

      setPriceModalMessage({
        type: "success",
        text: `Selling price for "${pricingProduct.name}" successfully updated to ${formatINR(parsedPrice)}.`,
      });
      toast.success(
        `Selling price for "${pricingProduct.name}" updated to ${formatINR(parsedPrice)}.`,
      );

      setTimeout(() => {
        setPricingProduct(null);
        setPriceModalMessage(null);
        loadProducts();
      }, 1000);
    } catch (err: any) {
      setPriceModalMessage({
        type: "error",
        text: err.message || "Failed to update product selling price.",
      });
      toast.error(err.message || "Failed to update selling price.");
    } finally {
      setPriceModalSubmitting(false);
    }
  };

  // Product Duplication Handler (Phase 6)
  const handleDuplicateProduct = (product: any) => {
    const minPrice = getProductMinPrice(product) || product.price || 100;
    const totalStock = getProductTotalStock(product) || 50;
    const baseSku = product.variants?.[0]?.sku || product.sku || "PROD";
    const newSku = `${baseSku}-COPY`;
    const newSlug = `${product.slug || "product"}-copy-${Date.now().toString().slice(-4)}`;

    setNewProduct({
      name: `${product.name} (Copy)`,
      slug: newSlug,
      categoryId: product.categoryId || categories[0]?.id || "",
      brand: product.brand || "VERTEX",
      hsnCode: product.hsnCode || "",
      tag: product.tag || "",
      imageUrl: product.imageUrl || "",
      description: product.description || "",
      sku: newSku,
      partNumber: product.partNumber || "",
      price: String(minPrice),
      stockQuantity: String(totalStock),
    });
    let clonedGallery: ProductGalleryItem[] = [];
    if (
      product.imageGallery &&
      Array.isArray(product.imageGallery) &&
      product.imageGallery.length > 0
    ) {
      clonedGallery = product.imageGallery.map((url: string, idx: number) => ({
        id: `img-clone-${idx}-${Date.now()}`,
        url,
        name: idx === 0 ? `${product.name} (Primary)` : `Gallery Image ${idx + 1}`,
        isPrimary: idx === 0,
      }));
    } else if (product.imageUrl) {
      clonedGallery = [
        {
          id: `img-clone-0-${Date.now()}`,
          url: product.imageUrl,
          name: `${product.name} Image`,
          isPrimary: true,
        },
      ];
    }
    setNewProductImages(clonedGallery);
    setNewProductImageError("");

    setIsAddModalOpen(true);
    toast.info(`Cloned details for "${product.name}". Review specifications and save.`);
  };

  // Safe Product Deletion Handler
  const handleDeleteProduct = async (product: any) => {
    if (
      !window.confirm(
        `Are you sure you want to delete "${product.name}"? This removes the product from the current catalog.`,
      )
    ) {
      return;
    }
    try {
      await deleteAdminProduct(product.id);
      toast.success(`Product "${product.name}" deleted successfully.`);
      await loadProducts();
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete product.");
    }
  };

  // Safe Bulk Selection Handlers (Phase 6)
  const handleToggleSelectAll = () => {
    if (selectedProductIds.size === filteredProducts.length && filteredProducts.length > 0) {
      setSelectedProductIds(new Set());
    } else {
      setSelectedProductIds(new Set(filteredProducts.map((p: any) => p.id)));
    }
  };

  const handleToggleSelectOne = (id: string) => {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkStatusChange = async (newActiveStatus: boolean) => {
    if (selectedProductIds.size === 0) return;
    try {
      for (const id of selectedProductIds) {
        await updateAdminProduct(id, { isActive: newActiveStatus });
      }
      toast.success(
        `Updated status to ${newActiveStatus ? "Active" : "Inactive"} for ${selectedProductIds.size} products.`,
      );
      setSelectedProductIds(new Set());
      await loadProducts();
    } catch (err: any) {
      toast.error(err?.message || "Failed to update bulk product status.");
    }
  };

  // Column Sorting Handler (Phase 3)
  const handleColumnSort = (field: "name" | "price" | "stock" | "category") => {
    if (columnSortField === field) {
      setColumnSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setColumnSortField(field);
      setColumnSortDir("asc");
    }
  };

  // Catalog products sorting
  const filteredProducts = useMemo(() => {
    const list = [...products];
    if (columnSortField) {
      list.sort((a: any, b: any) => {
        let cmp = 0;
        if (columnSortField === "name") {
          cmp = (a.name || "").localeCompare(b.name || "");
        } else if (columnSortField === "category") {
          cmp = (a.category?.name || "").localeCompare(b.category?.name || "");
        } else if (columnSortField === "price") {
          const priceA = getProductMinPrice(a) ?? a.price ?? 0;
          const priceB = getProductMinPrice(b) ?? b.price ?? 0;
          cmp = priceA - priceB;
        } else if (columnSortField === "stock") {
          const stockA = getProductTotalStock(a);
          const stockB = getProductTotalStock(b);
          cmp = stockA - stockB;
        }
        return columnSortDir === "desc" ? -cmp : cmp;
      });
    }
    return list;
  }, [products, columnSortField, columnSortDir]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() || selectedCategory || stockFilter !== "all" || selectedSort !== "newest",
  );

  const handleClearFilters = () => {
    setSearchQuery("");
    setSelectedCategory("");
    setStockFilter("all");
    setSelectedSort("newest");
    setCurrentPage(1);
  };

  // KPI Calculations
  const totalProductsCount = pagination.totalItems || products.length;
  const officialCategoriesList = categories.filter((c) => {
    if (c.isOfficial === false) return false;
    const legacyIds = new Set(["cat-nuts", "cat-automation", "cat-tools"]);
    if (categories.some((cat) => cat.id === "cat-fasteners" || cat.id === "cat-electronics")) {
      if (legacyIds.has(c.id)) return false;
    }
    return true;
  });
  const activeCategoriesCount =
    officialCategoriesList.length ||
    (products.length ? new Set(products.map((p: any) => p.category?.id || p.categoryId)).size : 0);
  const totalVariantsCount = products.reduce((acc, p) => acc + (p.variants?.length || 1), 0);
  const totalStockUnits = products.reduce((acc, p) => acc + getProductTotalStock(p), 0);

  // Render Multi-Image Gallery Manager for Add/Edit Product Modals
  const renderImageGallerySection = (isEdit: boolean) => {
    const images = isEdit ? editProductImages : newProductImages;
    const errorMsg = isEdit ? editImageError : newProductImageError;
    const setError = isEdit ? setEditImageError : setNewProductImageError;
    const activeFileInputRef = isEdit ? editImageFileInputRef : imageFileInputRef;
    const fileInputId = isEdit ? "edit-prod-image-file" : "prod-image-file";
    const fileInputTestId = isEdit ? "edit-prod-image-file-input" : "prod-image-file-input";
    const previewTestId = isEdit ? "edit-image-preview" : "prod-image-preview";

    return (
      <div className="adm-form-group" style={{ margin: "16px 0" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 4,
          }}
        >
          <label className="adm-label" htmlFor={fileInputId} style={{ marginBottom: 0 }}>
            Product Images &amp; Media Gallery
          </label>
          <span className="adm-badge adm-badge-info" style={{ fontSize: "0.72rem" }}>
            {images.length} {images.length === 1 ? "Image" : "Images"}
          </span>
        </div>
        <div style={{ fontSize: "0.78rem", color: "var(--adm-text-secondary)", marginBottom: 10 }}>
          Upload multiple product photographs, technical drawings, or packaging views. Supported
          formats: <strong>JPG, JPEG, PNG, WEBP</strong> (Max 5 MB per image).
        </div>

        {/* Hidden Multiple-Image File Input */}
        <input
          ref={activeFileInputRef}
          id={fileInputId}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          onChange={(e) => handleSelectProductImages(e, isEdit)}
          style={{ display: "none" }}
          data-testid={fileInputTestId}
          aria-label={isEdit ? "Upload New Product Images" : "Product Images Upload"}
        />

        {images.length === 0 ? (
          /* Empty Dropzone State */
          <div
            className="adm-file-upload-zone"
            onClick={() => activeFileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e: any) => {
              if (e.key === "Enter" || e.key === " ") {
                activeFileInputRef.current?.click();
              }
            }}
            aria-label="Click to select product images"
            style={{
              cursor: "pointer",
              border: "2px dashed var(--adm-border, #cbd5e1)",
              borderRadius: "var(--adm-radius-sm, 8px)",
              padding: "24px 18px",
              textAlign: "center",
              background: "var(--adm-surface-alt, #f8fafc)",
            }}
          >
            <div className="mb-1.5 flex justify-center text-muted-foreground">
              <ImageIcon className="h-8 w-8" aria-hidden="true" />
            </div>
            <div style={{ fontWeight: 600, fontSize: "0.92rem", color: "var(--adm-text-primary)" }}>
              Choose Product Images
            </div>
            <div style={{ fontSize: "0.76rem", color: "var(--adm-text-secondary)", marginTop: 4 }}>
              Select one or multiple files together &bull; JPG, JPEG, PNG, WEBP (Max 5 MB each)
            </div>
            <button
              type="button"
              className="adm-btn adm-btn-secondary adm-btn-sm"
              style={{ marginTop: 12 }}
              onClick={(e: any) => {
                e.stopPropagation();
                activeFileInputRef.current?.click();
              }}
            >
              Browse Image Files
            </button>
          </div>
        ) : (
          /* Populated Multi-Image Gallery */
          <div className="adm-image-gallery-container">
            {/* Gallery Toolbar Header */}
            <div className="adm-image-gallery-toolbar">
              <div className="adm-image-gallery-summary">
                <span className="inline-flex items-center gap-1.5">
                  <ImageIcon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <span>
                    <strong>{images.length}</strong> {images.length === 1 ? "Image" : "Images"}
                  </span>
                </span>
                <span>&bull;</span>
                <span style={{ fontSize: "0.78rem", color: "var(--adm-text-secondary)" }}>
                  Primary:{" "}
                  <strong style={{ color: "var(--adm-primary, #16A34A)" }}>
                    {images[0]?.name || "Image 1"}
                  </strong>
                </span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="adm-btn adm-btn-secondary adm-btn-sm"
                  onClick={() => activeFileInputRef.current?.click()}
                  title="Select more images to append to gallery"
                >
                  + Add More Images
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn-ghost adm-btn-sm"
                  onClick={() => {
                    if (isEdit) {
                      setEditProductImages([]);
                      setEditForm((f: any) => ({ ...f, imageUrl: "" }));
                    } else {
                      setNewProductImages([]);
                      setNewProduct((p: any) => ({ ...p, imageUrl: "" }));
                    }
                    toast.info("Cleared all images from gallery.");
                  }}
                  title="Remove all images from gallery"
                >
                  Clear All
                </button>
              </div>
            </div>

            {/* Gallery Grid */}
            <div className="adm-image-gallery-grid" data-testid={previewTestId}>
              {images.map((item, idx) => {
                const isPrimary = idx === 0 || item.isPrimary;
                return (
                  <div
                    key={item.id}
                    className={`adm-gallery-card ${isPrimary ? "is-primary" : ""}`}
                    data-testid={`${previewTestId}-item-${idx}`}
                  >
                    {/* Thumbnail Container */}
                    <div className="adm-gallery-card-thumb-wrap">
                      <img
                        src={item.url}
                        alt={item.name}
                        className="adm-gallery-card-thumb"
                        onError={(e: any) => {
                          (e.target as any).style.display = "none";
                        }}
                      />
                      {isPrimary && <div className="adm-gallery-badge-primary">★ Primary</div>}
                      <div className="adm-gallery-badge-pos">#{idx + 1}</div>
                    </div>

                    {/* Metadata */}
                    <div className="adm-gallery-card-info">
                      <div className="adm-gallery-card-name" title={item.name}>
                        {item.name}
                      </div>
                      <div className="adm-gallery-card-size">
                        {item.size
                          ? formatFileSize(item.size)
                          : isEdit && !item.file
                            ? "Saved in catalog"
                            : "Ready to save"}
                        {isPrimary && " • Main View"}
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="adm-gallery-card-actions">
                      {!isPrimary && (
                        <button
                          type="button"
                          className="adm-btn adm-btn-secondary h-7 w-full justify-center px-2 text-xs"
                          onClick={() => handleSetPrimaryGalleryImage(idx, isEdit)}
                          title="Set this image as primary storefront image"
                        >
                          <Star className="mr-1 h-3 w-3" aria-hidden="true" />
                          <span>Set as Primary</span>
                        </button>
                      )}

                      {/* Reordering Controls */}
                      <div className="adm-gallery-card-nav-row">
                        <button
                          type="button"
                          className="adm-btn adm-btn-ghost h-7 px-2 text-xs"
                          disabled={idx === 0}
                          onClick={() => handleReorderGalleryImage(idx, "up", isEdit)}
                          title="Move earlier in gallery order"
                        >
                          ← Move
                        </button>
                        <button
                          type="button"
                          className="adm-btn adm-btn-ghost h-7 px-2 text-xs"
                          disabled={idx === images.length - 1}
                          onClick={() => handleReorderGalleryImage(idx, "down", isEdit)}
                          title="Move later in gallery order"
                        >
                          Move →
                        </button>
                      </div>

                      {/* Replace / Delete Row */}
                      <div className="adm-gallery-card-nav-row">
                        <button
                          type="button"
                          className="adm-btn adm-btn-outline h-7 px-2 text-xs"
                          onClick={() => handleTriggerReplaceGalleryImage(idx, isEdit)}
                          title="Replace this individual image"
                        >
                          <RefreshCw className="mr-1 h-3 w-3" aria-hidden="true" />
                          <span>Replace</span>
                        </button>
                        <button
                          type="button"
                          className="adm-btn adm-btn-outline h-7 px-2 text-xs text-destructive"
                          onClick={() => handleRemoveGalleryImage(idx, isEdit)}
                          title="Remove this image from gallery"
                          aria-label={`Remove image ${idx + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Validation / Error Banner */}
        {errorMsg && (
          <div
            className="mt-2.5 flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground"
            role="alert"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            <div className="flex-1">{errorMsg}</div>
            <button
              type="button"
              className="ml-2 cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground"
              onClick={() => setError("")}
            >
              Dismiss
            </button>
          </div>
        )}
      </div>
    );
  };

  const productColumns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "select",
        enableSorting: false,
        enableHiding: false,
        header: () => (
          <div className="flex items-center justify-center">
            <Checkbox
              checked={
                selectedProductIds.size === filteredProducts.length && filteredProducts.length > 0
              }
              onCheckedChange={() => handleToggleSelectAll()}
              aria-label="Select all products"
            />
          </div>
        ),
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div className="flex items-center justify-center">
              <Checkbox
                checked={selectedProductIds.has(p.id)}
                onCheckedChange={() => handleToggleSelectOne(p.id)}
                aria-label={`Select ${p.name}`}
              />
            </div>
          );
        },
      },
      {
        id: "name",
        header: "Product",
        accessorFn: (row) => row.name || "",
        cell: (ctx) => {
          const p = ctx.row.original;
          const thumbSrc = resolveProductThumbnail(p);
          return (
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/40">
                {thumbSrc ? (
                  <img
                    src={thumbSrc}
                    alt={p.name}
                    className="h-full w-full object-contain p-0.5"
                    onError={(e: any) => {
                      (e.target as any).style.display = "none";
                      if ((e.target as any).nextSibling) {
                        (e.target as any).nextSibling.style.display = "flex";
                      }
                    }}
                  />
                ) : null}
                <div
                  className="items-center justify-center text-muted-foreground"
                  style={{ display: thumbSrc ? "none" : "flex" }}
                  aria-hidden="true"
                >
                  <Package className="h-4 w-4" />
                </div>
              </div>
              <div className="min-w-0">
                <div className="font-medium text-foreground">{p.name}</div>
                <div className="text-xs text-muted-foreground">
                  <code className="font-mono">{p.slug}</code> • <span>{p.brand || "VERTEX"}</span>
                </div>
                {p.isCustom && <StatusBadge tone="info" label="CUSTOM ITEM" className="mt-1" />}
              </div>
            </div>
          );
        },
      },
      {
        id: "sku",
        header: "SKU / Variants",
        accessorFn: (row) => row.variants?.[0]?.sku || row.sku || "—",
        cell: (ctx) => {
          const p = ctx.row.original;
          const pVariants = p.variants || [];
          const primarySku = pVariants[0]?.sku || p.sku || "—";
          return (
            <div className="space-y-0.5">
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                {primarySku}
              </code>
              <div className="text-xs text-muted-foreground">
                {pVariants.length} SKU{pVariants.length !== 1 ? "s" : ""}
              </div>
            </div>
          );
        },
      },
      {
        id: "category",
        header: "Category",
        accessorFn: (row) => row.category?.name || "Uncategorized",
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div className="space-y-1">
              <Badge variant="outline" className="font-normal">
                {p.category?.name || "Uncategorized"}
              </Badge>
              {p.subcategory?.name && (
                <div className="text-xs text-muted-foreground">{p.subcategory.name}</div>
              )}
            </div>
          );
        },
      },
      {
        id: "hsnCode",
        header: "HSN Code",
        accessorFn: (row) => row.hsnCode || "Unassigned",
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div>
              <div className="text-xs font-medium text-foreground">
                HSN: {p.hsnCode || "Unassigned"}
              </div>
              <div className="text-xs text-muted-foreground">{p.unit || "Unit"}</div>
            </div>
          );
        },
      },
      {
        id: "price",
        header: "Price",
        accessorFn: (row) => getProductMinPrice(row) ?? row.price ?? 0,
        cell: (ctx) => {
          const minPrice = getProductMinPrice(ctx.row.original);
          return minPrice !== null ? (
            <span className="whitespace-nowrap font-semibold tabular-nums text-primary">
              {formatINR(minPrice)}{" "}
              <span className="text-xs font-normal text-muted-foreground">/ piece</span>
            </span>
          ) : (
            <StatusBadge tone="warning" label="Needs Pricing" />
          );
        },
      },
      {
        id: "stock",
        header: "Stock Health",
        accessorFn: (row) => getProductTotalStock(row),
        cell: (ctx) => {
          const totalStock = getProductTotalStock(ctx.row.original);
          const stockBadge = getStockBadge(totalStock, lowStockThreshold);
          return (
            <div className="space-y-1">
              <div className="text-xs font-semibold tabular-nums text-foreground">
                {totalStock.toLocaleString("en-IN")} pcs
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {stockBadge.badges.map((b: any, idx: number) => {
                  const tone = b.className.includes("danger")
                    ? "danger"
                    : b.className.includes("warning")
                      ? "warning"
                      : "success";
                  return <StatusBadge key={idx} tone={tone} label={b.label} />;
                })}
              </div>
            </div>
          );
        },
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (row) =>
          row.isActive === false
            ? "Inactive"
            : getProductMinPrice(row) === null
              ? "Needs Pricing"
              : "Active",
        cell: (ctx) => {
          const p = ctx.row.original;
          const minPrice = getProductMinPrice(p);
          if (p.isActive === false) {
            return <StatusBadge tone="neutral" label="Inactive" />;
          }
          if (minPrice === null) {
            return <StatusBadge tone="warning" label="Needs Pricing" />;
          }
          return <StatusBadge tone="success" label="Active" />;
        },
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleStartEditProduct(p)}
                data-testid={`edit-product-${p.id}`}
                title="Edit product and category assignment"
              >
                Edit
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    aria-label={`More actions for ${p.name}`}
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={() => handleStartEditPrice(p)}
                    data-testid={`edit-price-${p.id}`}
                  >
                    <Pencil className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit Selling Price</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => handleDuplicateProduct(p)}
                    data-testid={`duplicate-product-${p.id}`}
                  >
                    <Copy className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                    <span>Duplicate</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setInspectingProduct(p)}
                    data-testid={`inspect-product-${p.id}`}
                  >
                    <Eye className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                    <span>Inspect Details</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => handleDeleteProduct(p)}
                    data-testid={`delete-product-${p.id}`}
                  >
                    <Trash2 className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                    <span>Delete</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [
      selectedProductIds,
      filteredProducts.length,
      lowStockThreshold,
      handleToggleSelectAll,
      handleToggleSelectOne,
      handleStartEditProduct,
      handleStartEditPrice,
      handleDuplicateProduct,
      handleDeleteProduct,
    ],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Product Catalog"
        description="Search, filter, inspect specifications, and manage catalog products."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => loadProducts()}
              disabled={loading}
              title="Refresh products from database"
            >
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} aria-hidden="true" />
              <span>Refresh Catalog</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => handleDownloadCatalogCsv("all")}
              disabled={loading || isExporting}
              data-testid="export-products-csv-btn"
              title="Export all catalog products to CSV"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Export CSV</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setIsImportModalOpen(true);
                setImportResult(null);
              }}
              disabled={loading}
              data-testid="import-products-csv-btn"
              title="Bulk import products from CSV file"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Import CSV</span>
            </Button>

            <Button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              data-testid="add-new-product-btn"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add New Product</span>
            </Button>
          </>
        }
      />

      {exportFeedback && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm text-foreground"
        >
          <CheckCircle2
            className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
          <div>
            <strong>Catalog Export:</strong> {exportFeedback}
          </div>
        </div>
      )}

      {error && (
        <ErrorState
          compact
          testId="products-error-banner"
          retryTestId="products-retry-btn"
          title="Could not load products"
          message={error}
          onRetry={() => loadProducts()}
        />
      )}

      {/* Product Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          testId="kpi-official-products"
          label="Catalog Products"
          value={catalogCounts.total ?? catalogCounts.official ?? 0}
          hint={`${catalogCounts.official ?? 0} Official · ${catalogCounts.custom ?? 0} Custom`}
          icon={Package}
        />
        <StatCard
          testId="kpi-catalog-skus"
          label="Purchasable SKUs"
          value={catalogCounts.totalVariants ?? catalogCounts.officialVariants ?? 0}
          hint={`${catalogCounts.totalVariants ?? catalogCounts.officialVariants ?? 0} Verified Variant Listings`}
          icon={Tag}
        />
        <StatCard
          testId="kpi-active-categories"
          label="Active Categories"
          value={activeCategoriesCount}
          hint="Official Store Taxonomies"
          icon={FolderTree}
        />
        <StatCard
          testId="kpi-catalog-stock"
          label="Total Inventory Units"
          value={((catalogCounts as any).totalStockUnits || totalStockUnits).toLocaleString(
            "en-IN",
          )}
          hint="Units Across All Variant SKUs"
          icon={BarChart3}
        />
      </div>

      {/* Catalog Scope Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Catalog Scope:
        </span>
        <Button
          type="button"
          size="sm"
          variant={catalogScope === "official" ? "default" : "outline"}
          onClick={() => {
            setCatalogScope("official");
            setCurrentPage(1);
          }}
          data-testid="scope-official-btn"
        >
          Official Storefront Catalog ({catalogCounts.official ?? 39})
        </Button>
        <Button
          type="button"
          size="sm"
          variant={catalogScope === "all" ? "default" : "outline"}
          onClick={() => {
            setCatalogScope("all");
            setCurrentPage(1);
          }}
          data-testid="scope-all-btn"
        >
          All Records ({catalogCounts.total ?? 39})
        </Button>
        {catalogCounts.custom > 0 && (
          <Button
            type="button"
            size="sm"
            variant={catalogScope === "custom" ? "default" : "outline"}
            onClick={() => {
              setCatalogScope("custom");
              setCurrentPage(1);
            }}
            data-testid="scope-custom-btn"
          >
            Custom Items ({catalogCounts.custom})
          </Button>
        )}
      </div>

      {/* Filter and Search Bar */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setCurrentPage(1);
        }}
        searchPlaceholder="Search by name, SKU, or brand..."
        searchLabel="Search products"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={handleClearFilters}
        filters={
          <>
            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={selectedCategory}
              onChange={(e) => {
                setSelectedCategory(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Filter by category"
            >
              <option value="">All Categories ({categories.length})</option>
              {categories.map((c) => (
                <React.Fragment key={c.id}>
                  <option value={c.slug}>{c.name}</option>
                  {(c.children || []).map((sub: any) => (
                    <option key={sub.id} value={sub.slug}>
                      &nbsp;&nbsp;{sub.name}
                    </option>
                  ))}
                </React.Fragment>
              ))}
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={stockFilter}
              onChange={(e) => {
                setStockFilter(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Filter by stock status"
            >
              <option value="all">All Stock Levels</option>
              <option value="in_stock">In Stock (&gt;0 units)</option>
              <option value="low_stock">Low Stock (1–{lowStockThreshold} units)</option>
              <option value="out_of_stock">Out of Stock (0 units)</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={selectedSort}
              onChange={(e) => {
                setSelectedSort(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Sort products"
            >
              <option value="newest">Newest First</option>
              <option value="name_asc">Name (A–Z)</option>
              <option value="name_desc">Name (Z–A)</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
            </select>
          </>
        }
      />

      {/* Bulk Selection Bar */}
      {selectedProductIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm">
          <span className="font-medium text-foreground">
            {selectedProductIds.size} products selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleBulkStatusChange(true)}
            >
              Mark Active
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleBulkStatusChange(false)}
            >
              Mark Inactive
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedProductIds(new Set())}
            >
              Clear Selection
            </Button>
          </div>
        </div>
      )}

      {/* Products DataTable */}
      <DataTable
        columns={productColumns}
        data={filteredProducts}
        loading={loading}
        skeletonRows={8}
        stickyHeader
        ariaLabel="Product catalog table"
        emptyTitle={hasActiveFilters ? "No Matching Products Found" : "No Products Found"}
        emptyDescription={
          hasActiveFilters
            ? "No products matched your active search query, category, or stock filter. Clear the filters to view the full catalog."
            : "No active products are currently registered in the database catalog."
        }
        onClearFilters={hasActiveFilters ? handleClearFilters : undefined}
        emptyAction={
          !hasActiveFilters ? (
            <Button type="button" onClick={() => setIsAddModalOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add First Product</span>
            </Button>
          ) : undefined
        }
        pagination={{
          page: currentPage,
          limit: pageSize,
          totalItems: pagination.totalItems || filteredProducts.length,
          totalPages: pagination.totalPages || 1,
        }}
        pageSizeOptions={[10, 25, 50]}
        onPageChange={(page) => setCurrentPage(page)}
        onPageSizeChange={(newSize) => {
          setPageSize(newSize);
          setCurrentPage(1);
        }}
        getRowId={(row) => String(row.id || row.slug)}
      />

      {/* Inspect Product Right-Side Sheet */}
      <Sheet
        open={Boolean(inspectingProduct)}
        onOpenChange={(open) => {
          if (!open) setInspectingProduct(null);
        }}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
          aria-labelledby="inspect-product-title"
        >
          {inspectingProduct && (
            <>
              <SheetHeader className="border-b border-border px-6 py-4 pr-12 text-left">
                <SheetTitle id="inspect-product-title" className="text-lg">
                  {inspectingProduct.name}
                </SheetTitle>
                <SheetDescription className="text-xs">
                  Catalog details, pricing, stock health, specification sheet, and variant listings
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {/* Product Hero Info */}
                <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-muted/40 p-4">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-card">
                    {resolveProductThumbnail(inspectingProduct) ? (
                      <img
                        src={resolveProductThumbnail(inspectingProduct)}
                        alt={inspectingProduct.name}
                        className="h-full w-full object-contain p-1"
                      />
                    ) : (
                      <Package className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="text-base font-semibold text-foreground">
                      {inspectingProduct.name}
                    </div>
                    <div>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                        {inspectingProduct.slug}
                      </code>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        tone="info"
                        label={inspectingProduct.category?.name || "General"}
                      />
                      <Badge variant="outline" className="font-normal">
                        {inspectingProduct.brand || "VERTEX"}
                      </Badge>
                      <StatusBadge
                        tone={inspectingProduct.isActive === false ? "neutral" : "success"}
                        label={inspectingProduct.isActive === false ? "Inactive" : "Active"}
                      />
                      {(() => {
                        const badge = getStockBadge(
                          getProductTotalStock(inspectingProduct),
                          lowStockThreshold,
                        );
                        return badge.badges.map((b: any, idx: number) => {
                          const tone = b.className.includes("danger")
                            ? "danger"
                            : b.className.includes("warning")
                              ? "warning"
                              : "success";
                          return <StatusBadge key={idx} tone={tone} label={b.label} />;
                        });
                      })()}
                    </div>
                  </div>
                </div>

                {/* Catalog Completeness Audit */}
                {(() => {
                  const inspectPrice = getProductMinPrice(inspectingProduct);
                  const inspectStock = getProductTotalStock(inspectingProduct);
                  const inspectPrimarySku =
                    inspectingProduct.variants?.[0]?.sku || inspectingProduct.sku;
                  const isComplete =
                    inspectPrice !== null &&
                    Boolean(inspectPrimarySku) &&
                    Boolean(inspectingProduct.specificationFileName) &&
                    Boolean(inspectingProduct.imageUrl);

                  return (
                    <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                          <BarChart3 className="h-4 w-4 text-primary" aria-hidden="true" />
                          <span>Catalog Readiness &amp; Quality Audit</span>
                        </h3>
                        <StatusBadge
                          tone={isComplete ? "success" : "warning"}
                          label={isComplete ? "All Data Verified" : "Needs Completion"}
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 text-sm sm:grid-cols-2">
                        <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/30 p-3">
                          {inspectPrice !== null ? (
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertTriangle
                              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                              aria-hidden="true"
                            />
                          )}
                          <div>
                            <div className="font-semibold text-foreground">Pricing</div>
                            <div className="text-xs text-muted-foreground">
                              {inspectPrice !== null
                                ? `${formatINR(inspectPrice)} / piece`
                                : "Price Missing (Awaiting Setup)"}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/30 p-3">
                          {inspectPrimarySku ? (
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertTriangle
                              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                              aria-hidden="true"
                            />
                          )}
                          <div>
                            <div className="font-semibold text-foreground">SKU Code</div>
                            <div className="text-xs text-muted-foreground">
                              {inspectPrimarySku ? "SKU Configured & Verified" : "No SKU Assigned"}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/30 p-3">
                          {inspectingProduct.specificationFileName ? (
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <Info
                              className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                              aria-hidden="true"
                            />
                          )}
                          <div>
                            <div className="font-semibold text-foreground">Spec Drawing</div>
                            <div className="text-xs text-muted-foreground">
                              {inspectingProduct.specificationFileName
                                ? "PDF/Drawing Attached"
                                : "No Spec Sheet Attached"}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/30 p-3">
                          {inspectStock > 0 ? (
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertTriangle
                              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                              aria-hidden="true"
                            />
                          )}
                          <div>
                            <div className="font-semibold text-foreground">Stock Level</div>
                            <div className="text-xs text-muted-foreground">
                              {inspectStock > 0
                                ? `${inspectStock} pcs available`
                                : "0 pcs (Out of Stock)"}
                            </div>
                          </div>
                        </div>
                      </div>
                    </section>
                  );
                })()}

                {/* Technical Specifications */}
                <section className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-card p-4 text-sm sm:grid-cols-2">
                  <div>
                    <div className="text-xs text-muted-foreground">Product ID (UUID)</div>
                    <code className="mt-0.5 block break-all font-mono text-xs text-foreground">
                      {inspectingProduct.id}
                    </code>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">URL Slug</div>
                    <code className="mt-0.5 block font-mono text-xs text-foreground">
                      {inspectingProduct.slug}
                    </code>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Category &amp; Tag</div>
                    <div className="mt-0.5 font-semibold text-foreground">
                      {inspectingProduct.category?.name || "General"}{" "}
                      {inspectingProduct.tag && `(${inspectingProduct.tag})`}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Brand &amp; Manufacturer</div>
                    <div className="mt-0.5 font-semibold text-foreground">
                      {inspectingProduct.brand || "VERTEX"}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">HSN Classification</div>
                    <div className="mt-0.5 font-semibold text-foreground">
                      HSN: {inspectingProduct.hsnCode || "Unassigned"}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Starting Price</div>
                    <div className="mt-0.5 font-semibold tabular-nums text-primary">
                      {getProductMinPrice(inspectingProduct) !== null
                        ? `${formatINR(getProductMinPrice(inspectingProduct))} / piece`
                        : "Needs Pricing"}
                    </div>
                  </div>
                </section>

                {inspectingProduct.description && (
                  <section className="space-y-1.5 rounded-lg border border-border bg-card p-4">
                    <div className="text-xs font-medium text-muted-foreground">
                      Technical Description
                    </div>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {inspectingProduct.description}
                    </p>
                  </section>
                )}

                {inspectingProduct.specificationFileName && (
                  <section className="space-y-2 rounded-lg border border-border bg-card p-4">
                    <div className="text-xs font-medium text-muted-foreground">
                      Technical Specification Sheet
                    </div>
                    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/40 px-3.5 py-2.5">
                      {inspectingProduct.specificationFileName.endsWith(".pdf") ? (
                        <FileText className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                      ) : (
                        <FileSpreadsheet
                          className="h-5 w-5 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <strong className="block truncate text-sm text-foreground">
                          {inspectingProduct.specificationFileName}
                        </strong>
                        {inspectingProduct.specificationFileSize && (
                          <span className="text-xs text-muted-foreground">
                            Size: {formatFileSize(inspectingProduct.specificationFileSize)}
                          </span>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const record =
                            getSpecificationFile(inspectingProduct.id) ||
                            getSpecificationFile(inspectingProduct.specificationFileName);
                          openOrDownloadSpecFile(
                            inspectingProduct.specificationFileName,
                            record?.dataUrl,
                          );
                        }}
                        data-testid="inspect-view-datasheet-btn"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>View Datasheet</span>
                      </Button>
                      <StatusBadge tone="success" label="Attached" />
                    </div>
                  </section>
                )}

                <section className="space-y-2 rounded-lg border border-border bg-card p-4">
                  <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Product Variants &amp; Stock
                  </div>
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead className="border-b border-border bg-muted/60 text-xs uppercase text-muted-foreground">
                        <tr>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            SKU
                          </th>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Variant Name / Pack
                          </th>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Price
                          </th>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Available Units
                          </th>
                          <th scope="col" className="px-3 py-2 font-semibold">
                            Status
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(inspectingProduct.variants || []).map((v: any) => (
                          <tr key={v.id}>
                            <td className="px-3 py-2">
                              <code className="font-mono text-xs">{v.sku}</code>
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {v.name || v.packSize || "Standard"}
                              {v.dimensions && ` (${v.dimensions})`}
                            </td>
                            <td className="px-3 py-2 tabular-nums">{formatINR(v.price)}</td>
                            <td className="px-3 py-2 font-semibold tabular-nums">
                              {v.stockQuantity} pcs
                            </td>
                            <td className="px-3 py-2">
                              <StatusBadge
                                tone={
                                  v.stockQuantity > lowStockThreshold
                                    ? "success"
                                    : v.stockQuantity > 0
                                      ? "warning"
                                      : "danger"
                                }
                                label={
                                  v.stockQuantity > lowStockThreshold
                                    ? "In Stock"
                                    : v.stockQuantity > 0
                                      ? "Low Stock"
                                      : "Out of Stock"
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>

              <SheetFooter className="border-t border-border px-6 py-3 sm:justify-between">
                <Button type="button" variant="outline" onClick={() => setInspectingProduct(null)}>
                  Close
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    const p = inspectingProduct;
                    setInspectingProduct(null);
                    handleStartEditProduct(p);
                  }}
                  data-testid="inspect-edit-btn"
                >
                  Edit Product &amp; Category
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* CSV Import Modal */}
      {isImportModalOpen && (
        <div
          className="adm-modal-backdrop"
          onClick={() => !isSubmittingImport && setIsImportModalOpen(false)}
        >
          <div
            className="adm-modal"
            style={{ maxWidth: 840, maxHeight: "90vh", display: "flex", flexDirection: "column" }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="csv-import-modal-title"
          >
            <div className="adm-modal-header">
              <h2
                id="csv-import-modal-title"
                className="adm-modal-title"
                style={{ display: "flex", alignItems: "center", gap: 8 }}
              >
                <Upload className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Bulk Product Catalog CSV Import</span>
              </h2>
              <button
                type="button"
                className="adm-modal-close"
                onClick={() => !isSubmittingImport && setIsImportModalOpen(false)}
                aria-label="Close CSV Import"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="adm-modal-body" style={{ overflowY: "auto", flex: 1, padding: "20px" }}>
              {/* Instructions and Sample Download */}
              <div className="adm-notice-banner adm-notice-info" style={{ marginBottom: 16 }}>
                <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                <div style={{ flex: 1 }}>
                  <strong>Bulk Catalog Import Specifications:</strong>
                  <div style={{ fontSize: "0.82rem", marginTop: 4 }}>
                    Required columns: <code>name</code>, <code>sku</code>, <code>price</code>,{" "}
                    <code>stock</code>. Optional: <code>category</code>, <code>subcategory</code>,{" "}
                    <code>mrp</code>, <code>hsnCode</code>, <code>unit</code>.
                  </div>
                </div>
                <button
                  type="button"
                  className="adm-btn adm-btn-secondary adm-btn-sm"
                  onClick={handleDownloadSampleTemplate}
                  data-testid="download-csv-template-btn"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download Sample CSV Template</span>
                </button>
              </div>

              {/* Upload Input */}
              <div
                style={{
                  padding: "20px",
                  border: "2px dashed var(--adm-border)",
                  borderRadius: "8px",
                  textAlign: "center",
                  marginBottom: 20,
                  background: "var(--adm-surface-alt)",
                }}
              >
                <input
                  type="file"
                  id="csv-file-input"
                  accept=".csv,text/csv"
                  onChange={handleFileUpload}
                  style={{ display: "none" }}
                  disabled={isSubmittingImport}
                />
                <label
                  htmlFor="csv-file-input"
                  className="adm-btn adm-btn-primary"
                  style={{
                    cursor: isSubmittingImport ? "not-allowed" : "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>Select CSV File to Upload</span>
                </label>
                <div
                  style={{ marginTop: 8, fontSize: "0.85rem", color: "var(--adm-text-secondary)" }}
                >
                  {importFileName ? (
                    <span>
                      Selected: <strong>{importFileName}</strong>
                    </span>
                  ) : (
                    <span>or drag and drop your prepared CSV file here</span>
                  )}
                </div>
              </div>

              {/* Header Errors */}
              {importHeaderErrors.length > 0 && (
                <div className="adm-notice-banner adm-notice-danger" style={{ marginBottom: 16 }}>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                  <div>
                    <strong>CSV Header Validation Failed:</strong>
                    <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                      {importHeaderErrors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {/* Import Results if Executed */}
              {importResult && (
                <div
                  className={`adm-notice-banner ${importResult.success ? "adm-notice-success" : "adm-notice-danger"}`}
                  style={{ marginBottom: 16 }}
                >
                  {importResult.success ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle
                      className="h-4 w-4 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                  )}
                  <div>
                    <strong>{importResult.message}</strong>
                    {importResult.errors.length > 0 && (
                      <ul style={{ margin: "4px 0 0 16px", fontSize: "0.82rem" }}>
                        {importResult.errors.map((e, idx) => (
                          <li key={idx}>{e}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {/* Preview and Validation Summary */}
              {importValidation && (
                <div>
                  <div className="adm-customer-kpi-grid" style={{ marginBottom: 16 }}>
                    <div className="adm-customer-kpi-card">
                      <div className="adm-customer-kpi-info">
                        <span className="adm-customer-kpi-label">Total Rows</span>
                        <span className="adm-customer-kpi-val">{importValidation.totalRows}</span>
                      </div>
                    </div>
                    <div className="adm-customer-kpi-card">
                      <div className="adm-customer-kpi-info">
                        <span className="adm-customer-kpi-label">Valid Records</span>
                        <span
                          className="adm-customer-kpi-val"
                          style={{ color: "var(--adm-success, #16a34a)" }}
                        >
                          {importValidation.validRows.length}
                        </span>
                      </div>
                    </div>
                    <div className="adm-customer-kpi-card">
                      <div className="adm-customer-kpi-info">
                        <span className="adm-customer-kpi-label">Existing SKU Matches</span>
                        <span
                          className="adm-customer-kpi-val"
                          style={{ color: "var(--adm-warning, #ea580c)" }}
                        >
                          {importValidation.duplicateSkuRows.length}
                        </span>
                      </div>
                    </div>
                    <div className="adm-customer-kpi-card">
                      <div className="adm-customer-kpi-info">
                        <span className="adm-customer-kpi-label">Invalid Rows</span>
                        <span
                          className="adm-customer-kpi-val"
                          style={{ color: "var(--adm-danger, #ef4444)" }}
                        >
                          {importValidation.invalidRows.length}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Duplicate Handling Strategy */}
                  {importValidation.duplicateSkuRows.length > 0 && (
                    <div
                      style={{
                        padding: "14px",
                        background: "var(--adm-surface-alt)",
                        border: "1px solid var(--adm-border)",
                        borderRadius: "6px",
                        marginBottom: 16,
                      }}
                    >
                      <strong
                        style={{
                          fontSize: "0.88rem",
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          marginBottom: 8,
                        }}
                      >
                        <AlertTriangle
                          className="h-4 w-4 shrink-0 text-amber-600"
                          aria-hidden="true"
                        />
                        <span>
                          {importValidation.duplicateSkuRows.length} SKU(s) match existing products
                          in your catalog:
                        </span>
                      </strong>
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                          fontSize: "0.85rem",
                        }}
                      >
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="radio"
                            name="import-strategy"
                            value="skip"
                            checked={importStrategy === "skip"}
                            onChange={() => setImportStrategy("skip")}
                          />
                          <span>
                            <strong>Skip duplicate SKUs</strong> (Preserve current catalog records
                            and variant pricing)
                          </span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="radio"
                            name="import-strategy"
                            value="update"
                            checked={importStrategy === "update"}
                            onChange={() => setImportStrategy("update")}
                          />
                          <span>
                            <strong>Update existing products</strong> (Update prices and stock
                            quantities for matching SKUs)
                          </span>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Tabs: Valid vs Invalid */}
                  <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                    <button
                      type="button"
                      className={`adm-btn adm-btn-sm ${importActiveTab === "valid" ? "adm-btn-primary" : "adm-btn-secondary"}`}
                      onClick={() => setImportActiveTab("valid")}
                    >
                      Valid Rows ({importValidation.validRows.length})
                    </button>
                    <button
                      type="button"
                      className={`adm-btn adm-btn-sm ${importActiveTab === "invalid" ? "adm-btn-primary" : "adm-btn-secondary"}`}
                      onClick={() => setImportActiveTab("invalid")}
                    >
                      Invalid Rows ({importValidation.invalidRows.length})
                    </button>
                  </div>

                  {/* Table View */}
                  {importActiveTab === "valid" ? (
                    <div
                      className="adm-table-container"
                      style={{ maxHeight: "240px", overflowY: "auto" }}
                    >
                      <table className="adm-table" aria-label="Valid import records">
                        <thead>
                          <tr>
                            <th scope="col">Row</th>
                            <th scope="col">Product Name</th>
                            <th scope="col">SKU</th>
                            <th scope="col">Category</th>
                            <th scope="col">Price</th>
                            <th scope="col">Stock</th>
                            <th scope="col">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {importValidation.validRows.map((r) => (
                            <tr key={r.rowNumber}>
                              <td>{r.rowNumber}</td>
                              <td>
                                <strong>{r.data.name}</strong>
                              </td>
                              <td>
                                <code>{r.data.sku}</code>
                              </td>
                              <td>{r.data.category}</td>
                              <td>₹{r.data.price}</td>
                              <td>{r.data.stock} units</td>
                              <td>
                                {r.isDuplicateSku ? (
                                  <span
                                    className={`adm-badge ${importStrategy === "update" ? "adm-badge-warning" : "adm-badge-neutral"}`}
                                  >
                                    {importStrategy === "update" ? "Will Update" : "Will Skip"}
                                  </span>
                                ) : (
                                  <span className="adm-badge adm-badge-success">New Product</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div
                      className="adm-table-container"
                      style={{ maxHeight: "240px", overflowY: "auto" }}
                    >
                      {importValidation.invalidRows.length === 0 ? (
                        <div
                          style={{
                            padding: "20px",
                            textAlign: "center",
                            color: "var(--adm-text-muted)",
                          }}
                        >
                          Zero invalid rows found! All rows passed schema validation.
                        </div>
                      ) : (
                        <table className="adm-table" aria-label="Invalid import records">
                          <thead>
                            <tr>
                              <th scope="col">Row</th>
                              <th scope="col">Product / SKU</th>
                              <th scope="col">Errors Detected</th>
                            </tr>
                          </thead>
                          <tbody>
                            {importValidation.invalidRows.map((r) => (
                              <tr key={r.rowNumber}>
                                <td>{r.rowNumber}</td>
                                <td>
                                  <strong>{r.data.name || "(missing name)"}</strong>
                                  <div>
                                    <code>{r.data.sku || "(missing sku)"}</code>
                                  </div>
                                </td>
                                <td>
                                  <ul
                                    style={{
                                      margin: 0,
                                      paddingLeft: 16,
                                      color: "var(--adm-danger)",
                                    }}
                                  >
                                    {r.errors.map((err, eIdx) => (
                                      <li key={eIdx}>{err}</li>
                                    ))}
                                  </ul>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div
              className="adm-modal-footer"
              style={{ display: "flex", justifyContent: "space-between", padding: "16px 20px" }}
            >
              <button
                type="button"
                className="adm-btn adm-btn-secondary"
                onClick={() => setIsImportModalOpen(false)}
                disabled={isSubmittingImport}
              >
                Cancel
              </button>

              <button
                type="button"
                className="adm-btn adm-btn-primary"
                onClick={handleExecuteImport}
                disabled={
                  isSubmittingImport || !importValidation || importValidation.validRows.length === 0
                }
                data-testid="confirm-csv-import-btn"
              >
                {isSubmittingImport
                  ? "Importing Products..."
                  : `Confirm Import (${importValidation?.validRows.length || 0} Records)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add New Product Modal */}
      {isAddModalOpen && (
        <div className="adm-modal-backdrop" onClick={() => setIsAddModalOpen(false)}>
          <div
            className="adm-modal"
            style={{ maxWidth: 680 }}
            onClick={(e: any) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="add-product-title"
          >
            <div className="adm-modal-header">
              <h2 id="add-product-title" className="adm-modal-title">
                Add New Industrial Hardware Product
              </h2>
              <button
                type="button"
                className="adm-modal-close"
                onClick={() => setIsAddModalOpen(false)}
                aria-label="Close modal"
              >
                ×
              </button>
            </div>
            <form onSubmit={handleCreateProduct} className="adm-modal-form">
              <div className="adm-modal-body">
                {modalMessage && (
                  <div
                    className={`adm-notice-banner ${
                      modalMessage.type === "success" ? "adm-notice-info" : "adm-notice-warning"
                    }`}
                    role="alert"
                  >
                    <span className="adm-notice-icon">
                      {modalMessage.type === "success" ? (
                        <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                      )}
                    </span>
                    <div>{modalMessage.text}</div>
                  </div>
                )}

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="prod-name">
                      Product Name *
                    </label>
                    <input
                      id="prod-name"
                      type="text"
                      className="adm-input"
                      placeholder="e.g. HVNEX-ESP32 Wi-Fi / BLE Board"
                      value={newProduct.name}
                      onChange={handleNameChange}
                      required
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="prod-slug">
                      URL Slug *
                    </label>
                    <input
                      id="prod-slug"
                      type="text"
                      className="adm-input"
                      value={newProduct.slug}
                      onChange={(e: any) => setNewProduct({ ...newProduct, slug: e.target.value })}
                      required
                    />
                  </div>
                </div>

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="prod-cat">
                      Category *
                    </label>
                    <select
                      id="prod-cat"
                      className="adm-select"
                      style={{ width: "100%" }}
                      value={newProduct.categoryId}
                      onChange={(e: any) =>
                        setNewProduct({ ...newProduct, categoryId: e.target.value })
                      }
                      required
                    >
                      {categories.map((c) => (
                        <optgroup key={c.id} label={c.name}>
                          <option value={c.id}>{c.name} (Main Category)</option>
                          {(c.children || []).map((sub: any) => (
                            <option key={sub.id} value={sub.id}>
                              ↳ {sub.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="prod-brand">
                      Brand / Manufacturer
                    </label>
                    <input
                      id="prod-brand"
                      type="text"
                      className="adm-input"
                      value={newProduct.brand}
                      onChange={(e: any) => setNewProduct({ ...newProduct, brand: e.target.value })}
                    />
                  </div>
                </div>

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="prod-hsn">
                      HSN Code
                    </label>
                    <input
                      id="prod-hsn"
                      type="text"
                      className="adm-input"
                      placeholder="8542 / 7318"
                      value={newProduct.hsnCode}
                      onChange={(e: any) =>
                        setNewProduct({ ...newProduct, hsnCode: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="adm-form-group">
                  <label className="adm-label" htmlFor="prod-desc">
                    Technical Description
                  </label>
                  <textarea
                    id="prod-desc"
                    className="adm-textarea"
                    rows={2}
                    placeholder="Provide hardware specifications, pinout features, or bolt specs..."
                    value={newProduct.description}
                    onChange={(e: any) =>
                      setNewProduct({ ...newProduct, description: e.target.value })
                    }
                  />
                </div>

                {/* Multi-Image Gallery Manager (Add Product) */}
                {renderImageGallerySection(false)}

                {/* Product Specification File Upload Section */}
                <div className="adm-form-group" style={{ margin: "16px 0" }}>
                  <label className="adm-label" htmlFor="prod-spec-file">
                    Product Specification File
                  </label>
                  <div
                    style={{
                      fontSize: "0.78rem",
                      color: "var(--adm-text-secondary)",
                      marginBottom: 8,
                    }}
                  >
                    Attach technical datasheet, mechanical drawing (DIN/ISO), thread pitch chart, or
                    Excel/CSV specifications table.
                  </div>

                  {/* Contextual Hint for Fasteners & Hardware Category */}
                  {Boolean(
                    categories
                      .find((c) => c.id === newProduct.categoryId)
                      ?.name?.toLowerCase()
                      .includes("fastener") ||
                    categories
                      .find((c) => c.id === newProduct.categoryId)
                      ?.name?.toLowerCase()
                      .includes("screw") ||
                    categories
                      .find((c) => c.id === newProduct.categoryId)
                      ?.slug?.toLowerCase()
                      .includes("fastener"),
                  ) && (
                    <div className="adm-fastener-hint-banner" role="status">
                      <Wrench className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      <div>
                        <strong>Recommended for Fasteners &amp; Hardware:</strong> Upload standard
                        DIN/ISO drawings (e.g. DIN 933, ISO 4017), thread pitch schedules (M2–M20),
                        tensile proof load charts (Grade 8.8/10.9), or dimensional inspection
                        sheets.
                      </div>
                    </div>
                  )}

                  {/* Hidden File Input */}
                  <input
                    ref={fileInputRef}
                    id="prod-spec-file"
                    type="file"
                    accept=".pdf,.xlsx,.xls,.csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                    onChange={handleFileSelect}
                    style={{ display: "none" }}
                    data-testid="prod-spec-file-input"
                    aria-label="Product Specification File"
                  />

                  {/* Empty / Dropzone State */}
                  {!specFile ? (
                    <div
                      className="adm-file-upload-zone"
                      onClick={() => fileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e: any) => {
                        if (e.key === "Enter" || e.key === " ") {
                          fileInputRef.current?.click();
                        }
                      }}
                      aria-label="Click to select specification file"
                    >
                      <div style={{ display: "flex", justifyContent: "center", marginBottom: 6 }}>
                        <FileSpreadsheet
                          className="h-7 w-7 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </div>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: "0.9rem",
                          color: "var(--adm-text-primary)",
                        }}
                      >
                        Choose Product Specification File
                      </div>
                      <div
                        style={{
                          fontSize: "0.76rem",
                          color: "var(--adm-text-secondary)",
                          marginTop: 4,
                        }}
                      >
                        Supported formats: <strong>PDF, XLSX, XLS, CSV</strong> (Max 10 MB)
                      </div>
                      <button
                        type="button"
                        className="adm-btn adm-btn-secondary adm-btn-sm"
                        style={{ marginTop: 10 }}
                        onClick={(e: any) => {
                          e.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                      >
                        Browse Files
                      </button>
                    </div>
                  ) : (
                    /* File Selected Preview Card */
                    <div className="adm-file-preview-card" data-testid="spec-file-preview">
                      <div className="adm-file-preview-header">
                        <div className="adm-file-preview-info">
                          <span style={{ display: "inline-flex", alignItems: "center" }}>
                            {specFile.name.endsWith(".pdf") ? (
                              <FileText className="h-6 w-6 text-primary" aria-hidden="true" />
                            ) : (
                              <FileSpreadsheet
                                className="h-6 w-6 text-primary"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                          <div>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: "0.88rem",
                                color: "var(--adm-text-primary)",
                                wordBreak: "break-all",
                              }}
                            >
                              {specFile.name}
                            </div>
                            <div
                              style={{
                                fontSize: "0.76rem",
                                color: "var(--adm-text-secondary)",
                                marginTop: 2,
                              }}
                            >
                              {formatFileSize(specFile.size)} &bull;{" "}
                              <span
                                className="adm-badge adm-badge-success"
                                style={{ fontSize: "0.68rem", padding: "1px 6px" }}
                              >
                                Validated Specification
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="adm-file-preview-actions">
                          <button
                            type="button"
                            className="adm-btn adm-btn-secondary adm-btn-sm"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            Replace File
                          </button>
                          <button
                            type="button"
                            className="adm-btn adm-btn-outline adm-btn-sm"
                            onClick={handleRemoveSpecFile}
                            aria-label="Remove specification file"
                          >
                            Remove
                          </button>
                        </div>
                      </div>

                      {/* Extracted Dimensions Suggestion */}
                      {extractedDimensions && (
                        <div className="adm-spec-suggestion-banner" role="status">
                          <div>
                            <strong>Detected Fastener Dimension:</strong>{" "}
                            <code>{extractedDimensions}</code>
                            <div
                              style={{
                                fontSize: "0.74rem",
                                color: "var(--adm-text-secondary)",
                                marginTop: 2,
                              }}
                            >
                              Extracted from file name. Confirm to apply to primary part
                              number/specifications.
                            </div>
                          </div>
                          <button
                            type="button"
                            className="adm-btn adm-btn-primary adm-btn-sm"
                            onClick={handleApplyExtractedDimensions}
                          >
                            Apply to Specs
                          </button>
                        </div>
                      )}

                      {/* Backend Persistence Roadmap Notice */}
                      <div
                        className="adm-notice-banner adm-notice-info"
                        style={{ marginTop: 8, padding: "8px 12px", fontSize: "0.78rem" }}
                      >
                        <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <div>
                          <strong>Storage Notice:</strong> Specification file validated in client
                          memory. Persistent binary storage requires backend S3/Blob storage
                          configuration. Metadata will be staged with product registration.
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Invalid File Error Banner */}
                  {specFileError && (
                    <div
                      className="adm-notice-banner adm-notice-danger"
                      style={{ marginTop: 10, padding: "8px 12px", fontSize: "0.82rem" }}
                      role="alert"
                    >
                      <AlertTriangle
                        className="h-4 w-4 shrink-0 text-destructive"
                        aria-hidden="true"
                      />
                      <div style={{ flex: 1 }}>{specFileError}</div>
                      <button
                        type="button"
                        className="ml-2 cursor-pointer text-xs font-medium text-destructive hover:underline"
                        onClick={() => setSpecFileError("")}
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>

                <h4
                  style={{
                    margin: "16px 0 10px",
                    fontSize: "0.95rem",
                    color: "var(--adm-text-primary)",
                  }}
                >
                  Primary Variant &amp; Inventory Specifications
                </h4>

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="var-sku">
                      Primary SKU *
                    </label>
                    <input
                      id="var-sku"
                      type="text"
                      className="adm-input"
                      placeholder="ELEC-NANO-RP2040"
                      value={newProduct.sku}
                      onChange={(e: any) => setNewProduct({ ...newProduct, sku: e.target.value })}
                      required
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="var-part">
                      Part Number
                    </label>
                    <input
                      id="var-part"
                      type="text"
                      className="adm-input"
                      placeholder="ABX00053"
                      value={newProduct.partNumber}
                      onChange={(e: any) =>
                        setNewProduct({ ...newProduct, partNumber: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="var-price">
                      Per-Piece Price (₹) *
                    </label>
                    <input
                      id="var-price"
                      type="number"
                      min="0"
                      step="0.01"
                      className="adm-input"
                      placeholder="1499.00"
                      value={newProduct.price}
                      onChange={(e: any) => setNewProduct({ ...newProduct, price: e.target.value })}
                      required
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="var-stock">
                      Initial Stock (pcs) *
                    </label>
                    <input
                      id="var-stock"
                      type="number"
                      min="0"
                      className="adm-input"
                      value={newProduct.stockQuantity}
                      onChange={(e: any) =>
                        setNewProduct({ ...newProduct, stockQuantity: e.target.value })
                      }
                      required
                    />
                  </div>
                </div>
              </div>
              <div className="adm-modal-footer">
                <button
                  type="button"
                  className="adm-btn adm-btn-secondary"
                  onClick={() => setIsAddModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="adm-btn adm-btn-primary"
                  disabled={modalSubmitting}
                >
                  {modalSubmitting ? (
                    <>
                      <span className="adm-spinner" aria-hidden="true" /> Saving...
                    </>
                  ) : (
                    "Save & Register Product"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Product & Category Modal */}
      {editingProduct && (
        <div
          className="adm-modal-backdrop"
          onClick={() => !editModalSubmitting && setEditingProduct(null)}
        >
          <div
            className="adm-modal"
            style={{ maxWidth: 680, display: "flex", flexDirection: "column", maxHeight: "90vh" }}
            onClick={(e: any) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="edit-product-title"
          >
            <div className="adm-modal-header">
              <h2 id="edit-product-title" className="adm-modal-title">
                Edit Product &amp; Category Assignment
              </h2>
              <button
                type="button"
                className="adm-modal-close"
                onClick={() => !editModalSubmitting && setEditingProduct(null)}
                aria-label="Close modal"
              >
                ×
              </button>
            </div>

            <form
              onSubmit={handleSaveEditProduct}
              style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
            >
              <div
                className="adm-modal-body"
                style={{ flex: 1, overflowY: "auto", padding: "16px 20px" }}
              >
                {editModalMessage && (
                  <div
                    role="alert"
                    className={`mb-4 flex items-center gap-2 rounded-lg border p-3 text-sm ${
                      editModalMessage.type === "success"
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                    }`}
                  >
                    <span aria-hidden="true">
                      {editModalMessage.type === "success" ? (
                        <CheckCircle2 className="h-4 w-4 text-primary" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      )}
                    </span>
                    <div>{editModalMessage.text}</div>
                  </div>
                )}

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-name">
                      Product Name *
                    </label>
                    <input
                      id="edit-prod-name"
                      type="text"
                      className="adm-input"
                      value={editForm.name}
                      onChange={(e: any) => setEditForm({ ...editForm, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-slug">
                      URL Slug
                    </label>
                    <input
                      id="edit-prod-slug"
                      type="text"
                      className="adm-input"
                      value={editForm.slug}
                      disabled
                      title="Product URL slug identifier"
                    />
                  </div>
                </div>

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-category">
                      Assigned Category *
                    </label>
                    <select
                      id="edit-prod-category"
                      className="adm-select"
                      style={{ width: "100%" }}
                      value={editForm.categoryId}
                      onChange={(e: any) =>
                        setEditForm({ ...editForm, categoryId: e.target.value })
                      }
                      required
                      data-testid="edit-prod-category-select"
                    >
                      {categories.map((c) => (
                        <optgroup key={c.id} label={c.name}>
                          <option value={c.id}>{c.name} (Main Category)</option>
                          {(c.children || []).map((sub: any) => (
                            <option key={sub.id} value={sub.id}>
                              ↳ {sub.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>

                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-brand">
                      Brand / Manufacturer
                    </label>
                    <input
                      id="edit-prod-brand"
                      type="text"
                      className="adm-input"
                      value={editForm.brand}
                      onChange={(e: any) => setEditForm({ ...editForm, brand: e.target.value })}
                    />
                  </div>
                </div>

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-tag">
                      Promotional Tag / Badge
                    </label>
                    <input
                      id="edit-prod-tag"
                      type="text"
                      className="adm-input"
                      placeholder="e.g. Best Seller, EV Grade, Marine Grade"
                      value={editForm.tag}
                      onChange={(e: any) => setEditForm({ ...editForm, tag: e.target.value })}
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-status">
                      Storefront Catalog Visibility
                    </label>
                    <select
                      id="edit-prod-status"
                      className="adm-select"
                      style={{ width: "100%" }}
                      value={editForm.isActive ? "true" : "false"}
                      onChange={(e: any) =>
                        setEditForm({ ...editForm, isActive: e.target.value === "true" })
                      }
                    >
                      <option value="true">Active (Visible to Customers)</option>
                      <option value="false">Inactive (Hidden from Customer Catalog)</option>
                    </select>
                  </div>
                </div>

                {/* Price and Stock */}
                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-price">
                      Per-Piece Selling Price (₹) *
                    </label>
                    <input
                      id="edit-prod-price"
                      type="number"
                      step="0.01"
                      min="0.01"
                      className="adm-input"
                      value={editForm.price}
                      onChange={(e: any) => setEditForm({ ...editForm, price: e.target.value })}
                      placeholder="e.g. 150.00"
                      data-testid="edit-prod-price-input"
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-stock">
                      Stock Quantity (pcs)
                    </label>
                    <input
                      id="edit-prod-stock"
                      type="number"
                      step="1"
                      min="0"
                      className="adm-input"
                      value={editForm.stockQuantity}
                      onChange={(e: any) =>
                        setEditForm({ ...editForm, stockQuantity: e.target.value })
                      }
                      placeholder="e.g. 500"
                      data-testid="edit-prod-stock-input"
                    />
                  </div>
                </div>

                {/* HSN Classification */}
                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-hsn">
                      HSN / Classification Code
                    </label>
                    <input
                      id="edit-prod-hsn"
                      type="text"
                      className="adm-input"
                      placeholder="e.g. 7318 (Fasteners) or 8542 (Semiconductors)"
                      value={editForm.hsnCode}
                      onChange={(e: any) => setEditForm({ ...editForm, hsnCode: e.target.value })}
                    />
                  </div>
                </div>

                {/* Multi-Image Gallery Manager (Edit Product) */}
                {renderImageGallerySection(true)}

                <div className="adm-form-row">
                  <div className="adm-form-group">
                    <label className="adm-label" htmlFor="edit-prod-spec">
                      Technical Spec / PDF Attachment Reference
                    </label>
                    <input
                      id="edit-prod-spec"
                      type="text"
                      className="adm-input"
                      placeholder="e.g. DIN912-Spec-Sheet.pdf"
                      value={editForm.specificationFileName}
                      onChange={(e: any) =>
                        setEditForm({ ...editForm, specificationFileName: e.target.value })
                      }
                    />
                    <input
                      type="file"
                      ref={editFileInputRef}
                      onChange={handleEditSpecFileSelect}
                      accept=".pdf,.xlsx,.xls,.csv"
                      style={{ display: "none" }}
                      data-testid="edit-prod-spec-file-input"
                    />
                    {editForm.specificationFileName ? (
                      <div
                        style={{
                          marginTop: 8,
                          padding: "8px 12px",
                          borderRadius: "var(--adm-radius, 6px)",
                          border: "1px solid var(--adm-border, #e2e8f0)",
                          background: "var(--adm-surface-alt, #f1f5f9)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            overflow: "hidden",
                          }}
                        >
                          <span style={{ display: "inline-flex", alignItems: "center" }}>
                            {editForm.specificationFileName.endsWith(".pdf") ? (
                              <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
                            ) : (
                              <FileSpreadsheet
                                className="h-4 w-4 text-primary"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: 500,
                              color: "var(--adm-text-primary, #0f172a)",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              maxWidth: 180,
                            }}
                            title={editForm.specificationFileName}
                          >
                            {editForm.specificationFileName}
                          </span>
                        </div>
                        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="adm-btn adm-btn-secondary"
                            style={{ padding: "3px 8px", fontSize: 11 }}
                            onClick={handleViewEditSpecFile}
                            title="View or download attached specification"
                            data-testid="view-edit-spec-btn"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>View</span>
                          </button>
                          <button
                            type="button"
                            className="adm-btn adm-btn-secondary"
                            style={{ padding: "3px 8px", fontSize: 11 }}
                            onClick={() => editFileInputRef.current?.click()}
                            title="Replace specification file"
                            data-testid="replace-edit-spec-btn"
                          >
                            <RefreshCw className="mr-1 h-3 w-3" aria-hidden="true" />
                            <span>Replace</span>
                          </button>
                          <button
                            type="button"
                            className="adm-btn adm-btn-danger"
                            style={{ padding: "3px 8px", fontSize: 11 }}
                            onClick={handleDeleteEditSpecFile}
                            title="Delete specification file"
                            data-testid="delete-edit-spec-btn"
                          >
                            <Trash2 className="mr-1 h-3 w-3" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ marginTop: 8 }}>
                        <button
                          type="button"
                          className="adm-btn adm-btn-secondary"
                          style={{
                            fontSize: 12,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                          }}
                          onClick={() => editFileInputRef.current?.click()}
                          data-testid="upload-edit-spec-btn"
                        >
                          <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Upload PDF / Datasheet File</span>
                        </button>
                        <small
                          style={{
                            fontSize: 11,
                            color: "var(--adm-text-muted, #64748b)",
                            display: "block",
                            marginTop: 4,
                          }}
                        >
                          Supports PDF, Excel (.xlsx/.xls), and CSV (Max 10 MB). Stored
                          persistently.
                        </small>
                      </div>
                    )}
                  </div>
                </div>

                <div className="adm-form-group">
                  <label className="adm-label" htmlFor="edit-prod-desc">
                    Technical Description
                  </label>
                  <textarea
                    id="edit-prod-desc"
                    className="adm-input"
                    rows={4}
                    style={{ resize: "vertical" }}
                    value={editForm.description}
                    onChange={(e: any) => setEditForm({ ...editForm, description: e.target.value })}
                  />
                </div>

                {/* Product Variants & Dimensions Section */}
                <div className="adm-form-group" style={{ marginTop: 16 }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 8,
                    }}
                  >
                    <label className="adm-label" style={{ margin: 0 }}>
                      Product Variants, SKUs & Dimensions ({editVariants.length})
                    </label>
                    <button
                      type="button"
                      className="adm-btn adm-btn-secondary"
                      style={{ fontSize: 11, padding: "3px 8px" }}
                      onClick={() => {
                        const newVarId = `var-${editingProduct.id}-${Date.now()}`;
                        setEditVariants([
                          ...editVariants,
                          {
                            id: newVarId,
                            sku: `${editingProduct.slug ? editingProduct.slug.toUpperCase() : "SKU"}-${editVariants.length + 1}`,
                            name: `Variant ${editVariants.length + 1}`,
                            dimensions: "",
                            packSize: (() => {
                              const rawCat: any = editingProduct.category;
                              const catText =
                                typeof rawCat === "string"
                                  ? rawCat
                                  : rawCat && typeof rawCat === "object"
                                    ? String(rawCat.name || rawCat.slug || "")
                                    : "";
                              return catText.toLowerCase().includes("screw") ? "1 Piece" : "1 Unit";
                            })(),
                            price: editForm.price || "100",
                            stockQuantity: editForm.stockQuantity || "50",
                            inStock: true,
                          },
                        ]);
                      }}
                      data-testid="add-edit-variant-btn"
                    >
                      + Add Variant
                    </button>
                  </div>
                  {editVariants.length > 0 ? (
                    <div
                      style={{
                        maxHeight: 220,
                        overflowY: "auto",
                        border: "1px solid var(--adm-border, #e2e8f0)",
                        borderRadius: "var(--adm-radius, 6px)",
                        padding: 8,
                        background: "var(--adm-surface-alt, #f8fafc)",
                      }}
                    >
                      <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
                        <thead>
                          <tr
                            style={{
                              textAlign: "left",
                              color: "var(--adm-text-muted, #64748b)",
                              borderBottom: "1px solid var(--adm-border, #e2e8f0)",
                            }}
                          >
                            <th scope="col" style={{ padding: "4px 6px" }}>
                              SKU
                            </th>
                            <th scope="col" style={{ padding: "4px 6px" }}>
                              Dimensions
                            </th>
                            <th scope="col" style={{ padding: "4px 6px" }}>
                              Pack Size
                            </th>
                            <th scope="col" style={{ padding: "4px 6px", width: 70 }}>
                              Price (₹)
                            </th>
                            <th scope="col" style={{ padding: "4px 6px", width: 65 }}>
                              Stock
                            </th>
                            <th scope="col" style={{ padding: "4px 6px", width: 30 }}>
                              <span className="sr-only">Remove</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {editVariants.map((v, vIdx) => (
                            <tr
                              key={v.id || vIdx}
                              style={{ borderBottom: "1px solid var(--adm-border, #f1f5f9)" }}
                            >
                              <td style={{ padding: "4px 6px" }}>
                                <input
                                  type="text"
                                  className="adm-input"
                                  style={{ padding: "2px 6px", fontSize: 11 }}
                                  value={v.sku}
                                  onChange={(e) => {
                                    const next = [...editVariants];
                                    next[vIdx] = { ...next[vIdx], sku: e.target.value };
                                    setEditVariants(next);
                                  }}
                                  placeholder="SKU"
                                />
                              </td>
                              <td style={{ padding: "4px 6px" }}>
                                <input
                                  type="text"
                                  className="adm-input"
                                  style={{ padding: "2px 6px", fontSize: 11 }}
                                  value={v.dimensions || ""}
                                  onChange={(e) => {
                                    const next = [...editVariants];
                                    next[vIdx] = { ...next[vIdx], dimensions: e.target.value };
                                    setEditVariants(next);
                                  }}
                                  placeholder="e.g. M4 × 12mm"
                                />
                              </td>
                              <td style={{ padding: "4px 6px" }}>
                                <input
                                  type="text"
                                  className="adm-input"
                                  style={{ padding: "2px 6px", fontSize: 11 }}
                                  value={v.packSize || ""}
                                  onChange={(e) => {
                                    const next = [...editVariants];
                                    next[vIdx] = { ...next[vIdx], packSize: e.target.value };
                                    setEditVariants(next);
                                  }}
                                  placeholder="Pack of 50"
                                />
                              </td>
                              <td style={{ padding: "4px 6px" }}>
                                <input
                                  type="number"
                                  step="0.01"
                                  className="adm-input"
                                  style={{ padding: "2px 6px", fontSize: 11, width: "100%" }}
                                  value={v.price}
                                  onChange={(e) => {
                                    const next = [...editVariants];
                                    next[vIdx] = { ...next[vIdx], price: e.target.value };
                                    setEditVariants(next);
                                  }}
                                  placeholder="₹"
                                />
                              </td>
                              <td style={{ padding: "4px 6px" }}>
                                <input
                                  type="number"
                                  step="1"
                                  className="adm-input"
                                  style={{ padding: "2px 6px", fontSize: 11, width: "100%" }}
                                  value={v.stockQuantity}
                                  onChange={(e) => {
                                    const next = [...editVariants];
                                    next[vIdx] = { ...next[vIdx], stockQuantity: e.target.value };
                                    setEditVariants(next);
                                  }}
                                  placeholder="Qty"
                                />
                              </td>
                              <td style={{ padding: "4px 6px", textAlign: "center" }}>
                                {editVariants.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const removed = editVariants[vIdx];
                                      if (
                                        removed?.id &&
                                        !String(removed.id).startsWith("var-new-")
                                      ) {
                                        setRemovedVariantIds((prev) =>
                                          prev.includes(removed.id) ? prev : [...prev, removed.id],
                                        );
                                      }
                                      setEditVariants(editVariants.filter((_, i) => i !== vIdx));
                                    }}
                                    className="cursor-pointer p-0.5 text-destructive hover:opacity-80"
                                    title="Remove variant"
                                    aria-label={`Remove variant ${vIdx + 1}`}
                                  >
                                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p style={{ fontSize: 12, color: "var(--adm-text-muted, #64748b)" }}>
                      No individual variants configured. Base price and stock will apply.
                    </p>
                  )}
                </div>
              </div>

              <div className="adm-modal-footer">
                <button
                  type="button"
                  className="adm-btn adm-btn-secondary"
                  disabled={editModalSubmitting}
                  onClick={() => setEditingProduct(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="adm-btn adm-btn-primary"
                  disabled={editModalSubmitting}
                  data-testid="save-edit-product-btn"
                >
                  {editModalSubmitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4. Dedicated Edit Product Selling Price Modal (Admin Only) */}
      {pricingProduct && (
        <div
          className="adm-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-price-modal-title"
          onClick={(e: any) => {
            if (e.target === e.currentTarget && !priceModalSubmitting) {
              setPricingProduct(null);
              setPriceModalMessage(null);
            }
          }}
        >
          <div className="adm-modal" style={{ maxWidth: 540 }}>
            <div className="adm-modal-header">
              <div>
                <h3 id="edit-price-modal-title" className="adm-modal-title">
                  Edit Selling Price
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Authorized Admin Price Management &bull; Instant Storefront Synchronization
                </p>
              </div>
              <button
                type="button"
                className="adm-modal-close"
                onClick={() => {
                  setPricingProduct(null);
                  setPriceModalMessage(null);
                }}
                disabled={priceModalSubmitting}
                aria-label="Close edit price modal"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSavePrice}>
              <div className="adm-modal-body">
                {priceModalMessage && (
                  <div
                    className={`mb-4 flex items-center gap-2 rounded-lg border p-3 text-sm ${
                      priceModalMessage.type === "error"
                        ? "border-destructive/30 bg-destructive/10 text-destructive"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    }`}
                    role="alert"
                    data-testid="edit-price-feedback"
                  >
                    <span>
                      {priceModalMessage.type === "error" ? (
                        <AlertTriangle
                          className="h-4 w-4 shrink-0 text-destructive"
                          aria-hidden="true"
                        />
                      ) : (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span>{priceModalMessage.text}</span>
                  </div>
                )}

                <div className="adm-price-product-card">
                  <div className="adm-price-product-name">{pricingProduct.name}</div>
                  <div className="adm-price-product-meta">
                    <span className="adm-price-meta-item">
                      <strong className="adm-price-meta-label">SKU:</strong>
                      <code className="adm-price-sku-code">
                        {pricingProduct.variants?.[0]?.sku || pricingProduct.sku || "—"}
                      </code>
                    </span>
                    <span className="adm-price-meta-item">
                      <strong className="adm-price-meta-label">Category:</strong>
                      <span className="adm-price-meta-value">
                        {pricingProduct.category?.name || "General"}
                      </span>
                    </span>
                    {pricingProduct.subcategory?.name && (
                      <span className="adm-price-meta-item">
                        <strong className="adm-price-meta-label">Subcategory:</strong>
                        <span className="adm-price-meta-value">
                          {pricingProduct.subcategory.name}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="adm-price-current-row">
                    <span className="adm-price-current-label">Current Selling Price:</span>
                    {getProductMinPrice(pricingProduct) !== null ? (
                      <strong className="adm-price-current-value">
                        {formatINR(getProductMinPrice(pricingProduct))}
                      </strong>
                    ) : (
                      <span className="adm-badge adm-badge-needs-pricing">Needs Pricing</span>
                    )}
                  </div>
                </div>

                <div className="adm-form-group adm-price-input-group">
                  <label className="adm-label" htmlFor="edit-selling-price-input">
                    Customer Selling Price (INR ₹) *
                  </label>
                  <div className="adm-price-input-wrapper">
                    <span className="adm-price-currency-prefix" aria-hidden="true">
                      ₹
                    </span>
                    <input
                      id="edit-selling-price-input"
                      type="number"
                      step="0.01"
                      min="0.01"
                      className="adm-input adm-price-input"
                      placeholder="e.g. 249.00"
                      value={newPriceValue}
                      onChange={(e: any) => setNewPriceValue(e.target.value)}
                      required
                      autoFocus
                      data-testid="edit-selling-price-input"
                      disabled={priceModalSubmitting}
                    />
                  </div>
                  <div className="adm-price-helper-box">
                    <Info className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span>
                      Setting this price will immediately update the public storefront, product
                      detail page, and enable Add-to-Cart. Historical orders are strictly preserved.
                    </span>
                  </div>
                </div>
              </div>

              <div className="adm-modal-footer">
                <button
                  type="button"
                  className="adm-btn adm-btn-secondary"
                  disabled={priceModalSubmitting}
                  onClick={() => {
                    setPricingProduct(null);
                    setPriceModalMessage(null);
                  }}
                  data-testid="cancel-edit-price-btn"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="adm-btn adm-btn-primary"
                  disabled={priceModalSubmitting}
                  data-testid="save-edit-price-btn"
                >
                  {priceModalSubmitting ? "Saving Price..." : "Save Price"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Hidden Single Image Replacement Input */}
      <input
        ref={replaceFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        onChange={handleExecuteReplaceImage}
        style={{ display: "none" }}
        aria-label="Replace Gallery Image"
      />
    </div>
  );
}
