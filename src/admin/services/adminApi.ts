/**
 * HV VERTEX Admin Portal - Live PostgreSQL Administrative API Client
 */

import {
  verifyAdminAuthorization as authVerify,
  getStoredSession,
  clearLocalAuthStorage,
} from "./authApi";
import type {
  Product,
  ProductVariant,
  ProductCategory,
  Order,
  AdminUser,
  AuditLog,
  QuoteRequest,
  Coupon,
  Message,
  Review,
  ReplacementRequest,
  NewsletterSubscriber,
  PaymentConfig,
  AdminStoreState,
  CatalogCounts,
  ProductFilterParams,
  PaginatedProductsResponse,
  SystemHealth,
  InventorySettings,
  StockMovement,
  StockMovementType,
  CourierProvider,
  CourierManifestItem,
  CourierManifest,
  ProductCsvRow,
  CsvImportRowResult,
  CsvImportSummary,
  ConsignorSettings,
} from "../types";
import { validateIndianPhone } from "../utils/formatters";

const STORAGE_KEY_STORE = "vertex_standalone_admin_store";
const CURRENT_CATALOG_SYNC_VERSION = "2026-11-all-one-rupee-v4";

export const UNWANTED_PRODUCT_IDS = new Set([
  "prod-arduino-uno-r3",
  "prod-rpi-4b",
  "prod-ss-hex-bolt-m8",
  "prod-plc-delta-dvp",
  "prod-flanged-nut-m6",
  "prod-solid-state-relay",
  "prod-allen-key-set",
]);

export const UNWANTED_PRODUCT_SLUGS = new Set([
  "arduino-uno-r3",
  "raspberry-pi-4-development-board",
  "stainless-steel-hex-bolt-m8",
  "plc-delta-dvp-series",
  "flanged-hex-nut-m6",
  "solid-state-relay-ssr-40da",
  "industrial-ball-end-hex-key-set",
]);

export const UNWANTED_CATEGORY_IDS = new Set(["cat-nuts", "cat-automation", "cat-tools"]);

function isDemoTokenValue(token: string | null | undefined): boolean {
  if (!token) return false;
  const trimmed = token.trim();
  return (
    trimmed === "admin-test-token" ||
    trimmed === "mock-admin-token" ||
    trimmed.startsWith("test_admin_")
  );
}

export class AdminApiAuthError extends Error {
  status: number;
  code: string;
  isAuthError = true;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminApiAuthError";
    this.status = status;
    this.code = status === 403 ? "FORBIDDEN" : "UNAUTHORIZED";
  }
}

export function isAdminAuthError(err: unknown): err is AdminApiAuthError {
  const candidate = err as { isAuthError?: boolean; status?: number } | null | undefined;
  return Boolean(
    candidate && (candidate.isAuthError || candidate.status === 401 || candidate.status === 403),
  );
}

/**
 * Returns true when an authenticated admin session appears active in browser metadata.
 */
export const isLiveMode = (): boolean => {
  if (typeof window === "undefined" || !window.localStorage) return false;
  const rawToken = window.localStorage.getItem("vertex_admin_session_token");
  if (isDemoTokenValue(rawToken)) {
    window.localStorage.removeItem("vertex_admin_session_token");
    return false;
  }
  return Boolean(getStoredSession()) || Boolean(rawToken);
};

// ============================================================================
// In-Browser Store & Persistence
// ============================================================================

function clone<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}

function createInitialStore(): AdminStoreState {
  return {
    _catalogSyncVersion: CURRENT_CATALOG_SYNC_VERSION,
    categories: [],
    products: [],
    orders: [],
    users: [],
    auditLogs: [],
    quotes: [],
    coupons: [],
    messages: [],
    reviews: [],
    replacements: [],
    newsletter: [],
    paymentConfig: {
      merchantUpiId: "",
      merchantName: "",
      upiEnabled: false,
      qrMode: "DYNAMIC",
      instructions: "",
      staticQrImage: null,
    },
    inventorySettings: {
      lowStockThreshold: 50,
      updatedAt: new Date().toISOString(),
      updatedBy: "System Default",
    },
    stockMovements: [],
    consignorSettings: {
      companyName: "[Consignor Legal Business Name - Configure in Settings]",
      warehouseAddress: "[Warehouse Dispatch Street Address, City, State, PIN]",
      gstin: "[Consignor Business Reference - Optional]",
      phone: "[Warehouse Dispatch Contact Phone]",
      contactEmail: "support@hvvertex.in",
    },
  };
}

function getStore(): AdminStoreState {
  if (typeof window === "undefined" || !window.localStorage) {
    return createInitialStore();
  }
  try {
    if (window.localStorage.getItem("vx-admin-store-version") !== "4") {
      window.localStorage.removeItem(STORAGE_KEY_STORE);
      window.localStorage.removeItem("hv-catalog-overrides");
      window.localStorage.removeItem("hv-admin-records");
      window.localStorage.removeItem("hv-store");
    }
    const raw = window.localStorage.getItem(STORAGE_KEY_STORE);
    if (!raw) {
      const fresh = createInitialStore();
      window.localStorage.setItem(STORAGE_KEY_STORE, JSON.stringify(fresh));
      window.localStorage.setItem("vx-admin-store-version", "4");
      return fresh;
    }
    const parsed = JSON.parse(raw);
    // Keep only UI/operator preferences in localStorage; business entities must always come from PostgreSQL.
    parsed.categories = [];
    parsed.products = [];
    parsed.orders = [];
    parsed.users = [];
    parsed.auditLogs = [];
    parsed.quotes = [];
    parsed.coupons = [];
    parsed.messages = [];
    parsed.reviews = [];
    parsed.replacements = [];
    parsed.newsletter = [];
    parsed.stockMovements = [];
    if (
      !parsed.inventorySettings ||
      typeof parsed.inventorySettings.lowStockThreshold !== "number"
    ) {
      parsed.inventorySettings = {
        lowStockThreshold: 50,
        updatedAt: new Date().toISOString(),
        updatedBy: "System Default",
      };
    }
    if (!parsed.consignorSettings || typeof parsed.consignorSettings.companyName !== "string") {
      parsed.consignorSettings = {
        companyName: "[Consignor Legal Business Name - Configure in Settings]",
        warehouseAddress: "[Warehouse Dispatch Street Address, City, State, PIN]",
        gstin: "[Consignor Business Reference - Optional]",
        phone: "[Warehouse Dispatch Contact Phone]",
        contactEmail: "support@hvvertex.in",
        defaultPackageWeightKg: null,
      };
    }
    return parsed;
  } catch {
    return createInitialStore();
  }
}

function saveStore(store: AdminStoreState): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const sanitized: AdminStoreState = {
      ...store,
      categories: [],
      products: [],
      orders: [],
      users: [],
      auditLogs: [],
      quotes: [],
      coupons: [],
      messages: [],
      reviews: [],
      replacements: [],
      newsletter: [],
      stockMovements: [],
    };
    window.localStorage.setItem(STORAGE_KEY_STORE, JSON.stringify(sanitized));
    window.localStorage.setItem("vx-admin-store-version", "4");
    window.dispatchEvent(
      new CustomEvent("vertex-catalog-changed", { detail: { timestamp: Date.now() } }),
    );
    window.dispatchEvent(new Event("hv-store"));
  } catch {
    // Ignore quota errors
  }
}

// ============================================================================
// Administrative API Services (PostgreSQL Backend Only)
// ============================================================================

export async function verifyAdminAuthorization() {
  return await authVerify();
}

export const ADMIN_API_DEFAULT_TIMEOUT_MS = 20000;
export const ADMIN_DEFAULT_PAGE_LIMIT = 50;
export const ADMIN_MAX_PAGE_LIMIT = 500;

const TEST_FIXTURE_ID_PREFIXES = ["prod_audit_", "prod_cloud_", "inv_prod_", "test_prod_"];
const TEST_FIXTURE_IDS = new Set(["prod_ea65f718"]);

function canonicalProductSlug(rawSlug: unknown): string {
  const s = String(rawSlug || "")
    .trim()
    .toLowerCase();
  if (!s) return "";
  if (s === "slotted-chhd" || s === "slotted-chhd-screw") return "slotted-chhd";
  return s.replace(/-screw$/, "");
}

function isDbTestFixtureRecord(p: any): boolean {
  const id = String(p?.id || "");
  const slug = String(p?.slug || "").toLowerCase();
  const catSlug = String(p?.categorySlug || p?.category?.slug || "").toLowerCase();
  if (TEST_FIXTURE_IDS.has(id)) return true;
  if (TEST_FIXTURE_ID_PREFIXES.some((prefix) => id.startsWith(prefix))) return true;
  if (
    slug.startsWith("test-custom-bolt-") ||
    slug.startsWith("cloud-screw-") ||
    slug.startsWith("inv-test-screw-")
  ) {
    return true;
  }
  if (catSlug === "cloud-test-1794124003359") return true;
  return false;
}

function clampClientLimit(rawLimit: unknown, fallback = ADMIN_DEFAULT_PAGE_LIMIT): number {
  const n = Number(rawLimit);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(ADMIN_MAX_PAGE_LIMIT, Math.floor(n));
}

async function parseStrictApiResponse(res: Response, fallbackMessage: string): Promise<any> {
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.success === false) {
    const baseMessage = data?.error || data?.message || fallbackMessage;
    const statusLabel = res.status ? `HTTP ${res.status}` : "";
    const message =
      statusLabel &&
      !String(baseMessage).includes(statusLabel) &&
      !String(baseMessage).includes(String(res.status))
        ? `${baseMessage} (${statusLabel})`
        : baseMessage;
    const err = new Error(message) as Error & {
      status?: number;
      fieldErrors?: Record<string, string>;
    };
    err.status = res.status || 500;
    if (data?.fieldErrors && typeof data.fieldErrors === "object") {
      err.fieldErrors = data.fieldErrors;
    }
    throw err;
  }
  return data;
}

export async function getSystemHealth(
  params: { strict?: boolean | undefined; timeoutMs?: number | undefined } = {},
): Promise<any> {
  const res = await fetchStoreApi("/health/db", { timeoutMs: params.timeoutMs });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || `Health check returned HTTP ${res.status}`);
  }
  if (data && data.success) {
    return {
      status: "UP",
      service: "vertex-admin-portal",
      mode: "LIVE_POSTGRESQL",
      database: {
        connected: true,
        type: "PostgreSQL",
        name: data.config?.database || data.server?.database || "hv_vertex_ecommerce",
        version: data.server?.version || "PostgreSQL",
        pool: data.pool,
      },
      timestamp: data.timestamp || new Date().toISOString(),
    };
  }
  if (data && data.status === "ok") {
    return {
      status: "UP",
      service: "vertex-admin-portal",
      mode: "LIVE_POSTGRESQL",
      database: { connected: true, type: "PostgreSQL" },
      timestamp: new Date().toISOString(),
    };
  }
  throw new Error(data?.error || "Database health status is unavailable.");
}

/**
 * Retrieves comprehensive live dashboard metrics directly from PostgreSQL.
 */
export async function getAdminDashboardStats(
  params: { strict?: boolean | undefined; timeoutMs?: number | undefined } = {},
): Promise<any> {
  const res = await fetchStoreApi("/admin/dashboard-stats", {
    timeoutMs: params.timeoutMs ?? ADMIN_API_DEFAULT_TIMEOUT_MS,
  });
  return await parseStrictApiResponse(res, "Failed to fetch live dashboard statistics");
}

function normalizeLiveProduct(live: any): any {
  const resolvedImage = live?.imageUrl || null;
  const resolvedGallery =
    Array.isArray(live?.imageGallery) && live.imageGallery.length > 0
      ? live.imageGallery
      : resolvedImage
        ? [resolvedImage]
        : [];
  const liveStatus = String(
    live?.status || (live?.isActive === false ? "INACTIVE" : "ACTIVE"),
  ).toUpperCase();
  const isActive = liveStatus !== "INACTIVE" && liveStatus !== "ARCHIVED";
  const isFixture = isDbTestFixtureRecord(live) || live?.isFixture === true;
  const isCustom =
    live?.isCustom !== undefined
      ? Boolean(live.isCustom)
      : !isFixture && !String(live?.id || "").startsWith("prod-");

  return {
    ...live,
    id: live.id,
    slug: live.slug,
    category:
      live.category ||
      (live.parentCategorySlug
        ? {
            id: live.parentCategorySlug === "electronics" ? "cat-electronics" : "cat-fasteners",
            name: live.parentCategorySlug === "electronics" ? "Electronic Products" : "Fasteners",
            slug: live.parentCategorySlug,
          }
        : {
            id: live.categoryId || "cat-fasteners",
            name: live.categoryName || "General",
            slug: live.categorySlug || "general",
          }),
    subcategory:
      live.subcategory ||
      (live.categorySlug && live.categorySlug !== live.parentCategorySlug
        ? {
            id: live.categoryId || live.categorySlug,
            name: live.categoryName || live.categorySlug,
            slug: live.categorySlug,
          }
        : undefined),
    imageUrl: resolvedImage,
    imageGallery: resolvedGallery,
    variants: Array.isArray(live.variants) ? live.variants : [],
    price: live.price !== undefined && live.price !== null ? Number(live.price) : 0,
    mrp: live.mrp !== undefined && live.mrp !== null ? Number(live.mrp) : 0,
    inStock: live.inStock !== undefined ? Boolean(live.inStock) : true,
    stockQuantity: live.stockQuantity !== undefined ? Number(live.stockQuantity) : 0,
    isActive,
    isFixture,
    isCustom,
    isOfficialCatalog:
      live.isOfficialCatalog !== undefined
        ? Boolean(live.isOfficialCatalog)
        : !isFixture && !isCustom,
  };
}

export async function getAdminProducts(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  query.set("includeInactive", "true");
  query.set("limit", "500");
  const res = await fetchStoreApi(`/products?${query.toString()}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(res, "Failed to load products");
  if (!Array.isArray(data.products)) {
    throw new Error(data?.error || "Products API returned an invalid response.");
  }

  let collectedProducts: any[] = [...data.products];
  const serverTotalPages = typeof data.totalPages === "number" ? data.totalPages : 1;
  if (serverTotalPages > 1) {
    const maxPages = Math.min(serverTotalPages, 10);
    for (let pg = 2; pg <= maxPages; pg++) {
      const pageQuery = new URLSearchParams(query);
      pageQuery.set("page", String(pg));
      const pageRes = await fetchStoreApi(`/products?${pageQuery.toString()}`, {
        timeoutMs: params.timeoutMs,
      });
      const pageData = await parseStrictApiResponse(pageRes, "Failed to load products");
      if (Array.isArray(pageData.products)) {
        collectedProducts = collectedProducts.concat(pageData.products);
      }
    }
  }

  const allProducts: any[] = collectedProducts
    .filter((lp: any) => !UNWANTED_PRODUCT_IDS.has(lp.id) && !UNWANTED_PRODUCT_SLUGS.has(lp.slug))
    .map(normalizeLiveProduct);

  // Compute breakdown counts across the live database dataset
  const officialProducts = allProducts.filter(
    (p: any) => p.isOfficialCatalog !== false && !p.isFixture && !p.isCustom,
  );
  const fixtureProducts = allProducts.filter(
    (p: any) => p.isFixture === true || isDbTestFixtureRecord(p),
  );
  const customProducts = allProducts.filter(
    (p: any) => p.isCustom === true && !p.isFixture && !isDbTestFixtureRecord(p),
  );
  const officialVariantsCount = officialProducts.reduce(
    (sum: number, p: any) => sum + (p.variants?.length || 1),
    0,
  );
  const totalVariantsCount = [...officialProducts, ...customProducts].reduce(
    (sum: number, p: any) => sum + (p.variants?.length || 1),
    0,
  );

  // Determine requested scope: 'official' (default), 'fixtures', 'custom', or 'all'
  const scope =
    params.scope || params.catalogScope || (params.officialOnly ? "official" : "official");

  let list: any[] = allProducts;
  if (scope === "official") {
    list = officialProducts;
  } else if (scope === "fixtures") {
    list = fixtureProducts;
  } else if (scope === "custom") {
    list = customProducts;
  } else if (scope === "all") {
    list = allProducts;
  }

  // Filter by search / query
  if (params.search || params.q) {
    const q = (params.search || params.q).toLowerCase().trim();
    list = list.filter(
      (p: any) =>
        p.name.toLowerCase().includes(q) ||
        (p.slug && p.slug.toLowerCase().includes(q)) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        (p.variants &&
          p.variants.some(
            (v: any) =>
              (v.sku && v.sku.toLowerCase().includes(q)) ||
              (v.name && v.name.toLowerCase().includes(q)),
          )),
    );
  }

  // Filter by category
  if (params.category) {
    const sel = String(params.category).toLowerCase().trim();
    list = list.filter(
      (p: any) =>
        (p.categoryId && p.categoryId.toLowerCase() === sel) ||
        (p.category &&
          (p.category.id?.toLowerCase() === sel || p.category.slug?.toLowerCase() === sel)) ||
        (p.subcategory &&
          (p.subcategory.id?.toLowerCase() === sel || p.subcategory.slug?.toLowerCase() === sel)),
    );
  }

  // Filter by stock status
  if (params.stockStatus && params.stockStatus !== "all") {
    if (params.stockStatus === "in_stock") {
      list = list.filter((p: any) => {
        const total =
          p.variants?.reduce((sum: number, v: any) => sum + (Number(v.stockQuantity) || 0), 0) ??
          (Number(p.stockQuantity) || 0);
        return total > 0 && p.inStock !== false;
      });
    } else if (params.stockStatus === "low_stock") {
      const threshold = getLowStockThreshold();
      list = list.filter((p: any) => {
        const total =
          p.variants?.reduce((sum: number, v: any) => sum + (Number(v.stockQuantity) || 0), 0) ??
          (Number(p.stockQuantity) || 0);
        return total > 0 && total <= threshold;
      });
    } else if (params.stockStatus === "out_of_stock") {
      list = list.filter((p: any) => {
        const total =
          p.variants?.reduce((sum: number, v: any) => sum + (Number(v.stockQuantity) || 0), 0) ??
          (Number(p.stockQuantity) || 0);
        return total <= 0 || p.inStock === false;
      });
    }
  }

  // Sorting
  if (params.sort) {
    if (params.sort === "price_asc") list.sort((a: any, b: any) => (a.price || 0) - (b.price || 0));
    else if (params.sort === "price_desc")
      list.sort((a: any, b: any) => (b.price || 0) - (a.price || 0));
    else if (params.sort === "name_asc")
      list.sort((a: any, b: any) => (a.name || "").localeCompare(b.name || ""));
    else if (params.sort === "name_desc")
      list.sort((a: any, b: any) => (b.name || "").localeCompare(a.name || ""));
  }

  const page = Math.max(1, Number(params.page) || 1);
  const rawLimit = params.limit !== undefined ? Number(params.limit) : 10;
  const limit = isNaN(rawLimit) || rawLimit <= 0 ? list.length : rawLimit;
  const totalItems = list.length;
  const totalPages = limit > 0 ? Math.max(1, Math.ceil(totalItems / limit)) : 1;
  const startIndex = (page - 1) * limit;
  const paginatedList = limit > 0 ? list.slice(startIndex, startIndex + limit) : list;
  const totalStockUnits = officialProducts.reduce(
    (sum: number, p: any) =>
      sum +
      (p.variants?.reduce((vSum: number, v: any) => vSum + (Number(v.stockQuantity) || 0), 0) ??
        (Number(p.stockQuantity) || 0)),
    0,
  );

  return {
    success: true,
    count: paginatedList.length,
    products: paginatedList,
    pagination: {
      page,
      limit,
      totalItems,
      totalPages,
    },
    counts: {
      official: officialProducts.length,
      fixtures: fixtureProducts.length,
      custom: customProducts.length,
      total: officialProducts.length + customProducts.length,
      officialVariants: officialVariantsCount,
      totalVariants: totalVariantsCount,
      totalStockUnits,
    },
    isLive: true,
  };
}

export async function getAdminProductDetails(idOrSlug: string): Promise<any> {
  const res = await fetchStoreApi(`/products/${encodeURIComponent(idOrSlug)}`);
  const data = await parseStrictApiResponse(res, "Failed to load product details");
  if (!data.product) {
    throw new Error("Product not found");
  }
  return { success: true, product: normalizeLiveProduct(data.product), isLive: true };
}

export async function createAdminProduct(productData: any): Promise<any> {
  const slug =
    productData.slug ||
    (productData.name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const price = Number(productData.price) || 0;
  const stock = Number(productData.stockQuantity) || 0;
  const variants =
    Array.isArray(productData.variants) && productData.variants.length > 0
      ? productData.variants
      : [
          {
            sku: productData.sku || `SKU-${Date.now()}`,
            name: productData.name ? `${productData.name} - Unit` : "Unit",
            price: price || null,
            stockQuantity: stock,
            inStock: stock > 0,
          },
        ];

  const res = await fetchStoreApi("/products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...productData,
      slug,
      price,
      inStock: stock > 0,
      variants,
    }),
  });
  const data = await parseStrictApiResponse(res, "Failed to create product");
  if (!data.product) {
    throw new Error(data?.error || "Product creation response was invalid.");
  }
  return {
    success: true,
    product: normalizeLiveProduct(data.product),
    message: data.message || "Product created successfully.",
    isLive: true,
  };
}

export async function updateAdminProduct(productId: string, productData: any): Promise<any> {
  const res = await fetchStoreApi(`/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(productData),
  });
  const data = await parseStrictApiResponse(res, "Failed to update product");
  if (!data.product) {
    throw new Error(data?.error || "Product not found");
  }
  return {
    success: true,
    product: normalizeLiveProduct(data.product),
    message: data.message || "Product updated successfully.",
    isLive: true,
  };
}

export async function updateProductPrice(
  productId: string,
  newPrice: any,
  variantId: string | null = null,
): Promise<any> {
  const actualPrice =
    typeof newPrice === "object" && newPrice !== null && newPrice.price !== undefined
      ? newPrice.price
      : newPrice;
  const actualVarId =
    typeof newPrice === "object" && newPrice !== null && newPrice.variantId !== undefined
      ? newPrice.variantId
      : variantId;

  const res = actualVarId
    ? await fetchStoreApi(`/variants/${encodeURIComponent(actualVarId)}/price`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price: Number(actualPrice) }),
      })
    : await fetchStoreApi(`/products/${encodeURIComponent(productId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price: Number(actualPrice), applyPriceToAllVariants: true }),
      });

  const data = await parseStrictApiResponse(res, "Failed to update product price");
  return {
    success: true,
    product: data.product ? normalizeLiveProduct(data.product) : undefined,
    variant: data.variant,
    message: data.message || "Price updated successfully.",
    isLive: true,
  };
}

export async function deleteAdminProduct(productId: string): Promise<any> {
  const res = await fetchStoreApi(`/products/${encodeURIComponent(productId)}`, {
    method: "DELETE",
  });
  const data = await parseStrictApiResponse(res, "Failed to delete product");
  return { success: true, message: data.message || "Product deleted successfully.", isLive: true };
}

export async function getAdminCategories(
  params: { strict?: boolean | undefined; timeoutMs?: number | undefined } = {},
): Promise<any> {
  const res = await fetchStoreApi("/categories?includeInactive=true", {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(res, "Failed to load categories");
  const categories = Array.isArray(data.categories) ? data.categories : [];
  return { success: true, count: categories.length, categories: clone(categories), isLive: true };
}

export async function getAdminCategoryDetails(slug: string): Promise<any> {
  const res = await fetchStoreApi(`/categories/${encodeURIComponent(slug)}`);
  const data = await parseStrictApiResponse(res, "Failed to load category details");
  if (!data.category) {
    throw new Error("Category not found");
  }
  return { success: true, category: clone(data.category), isLive: true };
}

export async function createAdminCategory(categoryData: any): Promise<any> {
  const slug =
    categoryData.slug ||
    (categoryData.name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const res = await fetchStoreApi("/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...categoryData, slug }),
  });
  const data = await parseStrictApiResponse(res, "Failed to create category");
  if (!data.category) {
    throw new Error(data?.error || "Category creation response was invalid.");
  }
  return {
    success: true,
    category: clone(data.category),
    message: data.message || "Category created successfully.",
    isLive: true,
  };
}

export async function updateAdminCategory(categoryId: string, categoryData: any): Promise<any> {
  const res = await fetchStoreApi(`/categories/${encodeURIComponent(categoryId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(categoryData),
  });
  const data = await parseStrictApiResponse(res, "Failed to update category");
  if (!data.category) {
    throw new Error("Category not found");
  }
  return {
    success: true,
    category: clone(data.category),
    message: data.message || "Category updated successfully.",
    isLive: true,
  };
}

export async function updateVariantStock(
  variantId: string,
  stockQuantity: any,
  reason: string = "Administrative stock update",
  operator: string = "Chief Administrator",
): Promise<any> {
  const actualQty =
    typeof stockQuantity === "object" &&
    stockQuantity !== null &&
    stockQuantity.stockQuantity !== undefined
      ? stockQuantity.stockQuantity
      : stockQuantity;
  const actualReason =
    typeof stockQuantity === "object" &&
    stockQuantity !== null &&
    stockQuantity.reason !== undefined
      ? stockQuantity.reason
      : reason;
  const actualOperator =
    typeof stockQuantity === "object" &&
    stockQuantity !== null &&
    stockQuantity.operator !== undefined
      ? stockQuantity.operator
      : operator;

  const targetQty = Number(actualQty);
  if (isNaN(targetQty) || targetQty < 0) {
    throw new Error("Stock quantity must be a non-negative number.");
  }

  const res = await fetchStoreApi("/inventory/adjust", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      variantId,
      newQuantity: targetQty,
      reason: actualReason,
      operator: actualOperator,
    }),
  });
  const data = await parseStrictApiResponse(res, "Failed to update stock quantity");
  const resolvedVariant = data.variant || data.inventory;
  return {
    success: true,
    variant: resolvedVariant ? clone(resolvedVariant) : undefined,
    inventory: data.inventory ? clone(data.inventory) : undefined,
    movement: data.movement,
    message: data.message || "Inventory updated successfully.",
    isLive: true,
  };
}

function getAdminAuthHeaders(customHeaders?: HeadersInit): Headers {
  const headers = new Headers(customHeaders || {});
  const explicitAuth = headers.get("Authorization") || headers.get("authorization");
  if (explicitAuth) {
    const bareExplicit = explicitAuth.replace(/^Bearer\s+/i, "").trim();
    if (isDemoTokenValue(bareExplicit)) {
      headers.delete("Authorization");
      headers.delete("authorization");
    }
  }
  if (!headers.has("Authorization")) {
    const token =
      typeof window !== "undefined" && window.localStorage
        ? window.localStorage.getItem("vertex_admin_session_token")
        : null;
    if (isDemoTokenValue(token)) {
      clearLocalAuthStorage();
    } else if (token && token.trim()) {
      headers.set("Authorization", `Bearer ${token.trim()}`);
    }
  }
  // Strip any deprecated test headers to ensure SEC-01 compliance
  headers.delete("X-Admin-Role");
  headers.delete("x-admin-role");
  headers.delete("X-Admin-Email");
  headers.delete("x-admin-email");
  return headers;
}

type StoreApiRequestOptions = RequestInit & { timeoutMs?: number | undefined };

async function fetchStoreApi(
  path: string,
  options: StoreApiRequestOptions = {},
): Promise<Response> {
  const customStoreUrl: string | undefined =
    (typeof window !== "undefined" && (window as any).__STORE_API_URL__) ||
    (import.meta as any).env?.VITE_STORE_API_URL;

  const {
    timeoutMs = ADMIN_API_DEFAULT_TIMEOUT_MS,
    signal: callerSignal,
    ...restOptions
  } = options;
  const headers = getAdminAuthHeaders(restOptions.headers);

  const executeFetch = async (url: string): Promise<Response> => {
    const controller = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort();
      } else {
        callerSignal.addEventListener("abort", onCallerAbort, { once: true });
      }
    }

    const timeoutHandle =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : undefined;

    try {
      return await fetch(url, {
        ...restOptions,
        credentials: "include",
        headers,
        signal: controller.signal,
      });
    } catch (err: any) {
      if (timedOut) {
        const timeoutErr = new Error(
          `Request timed out after ${Math.round(timeoutMs / 1000)}s`,
        ) as Error & { isTimeout?: boolean };
        timeoutErr.name = "TimeoutError";
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      throw err;
    } finally {
      if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
      if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
    }
  };

  const throwIfAuthResponse = async (response: Response): Promise<Response> => {
    if (response.status === 401 || response.status === 403) {
      let body: any = null;
      try {
        body = await response.clone().json();
      } catch {
        // Ignore unparseable or already-consumed bodies on auth failures
      }
      if (response.status === 401) {
        clearLocalAuthStorage();
      }
      throw new AdminApiAuthError(
        response.status,
        body?.error ||
          body?.message ||
          (response.status === 403
            ? "Forbidden: Administrator access required."
            : "Authentication required. Please sign in."),
      );
    }
    return response;
  };

  const apiPath = path.startsWith("/") ? `/api${path}` : `/api/${path}`;

  try {
    const res = await throwIfAuthResponse(await executeFetch(apiPath));
    const contentType = res.headers.get("content-type") || "";
    if (res.ok && contentType.includes("application/json")) {
      return res;
    }
    // If a custom external API URL is explicitly configured, retry against it
    if (customStoreUrl && typeof customStoreUrl === "string" && customStoreUrl.trim()) {
      const cleanBase = customStoreUrl.trim().replace(/\/+$/, "");
      const retryPath = path.startsWith("/") ? path : `/${path}`;
      return await throwIfAuthResponse(await executeFetch(`${cleanBase}${retryPath}`));
    }
    return res;
  } catch (err: any) {
    if (isAdminAuthError(err)) {
      throw err;
    }
    if (
      !err?.isTimeout &&
      customStoreUrl &&
      typeof customStoreUrl === "string" &&
      customStoreUrl.trim()
    ) {
      const cleanBase = customStoreUrl.trim().replace(/\/+$/, "");
      const retryPath = path.startsWith("/") ? path : `/${path}`;
      return await throwIfAuthResponse(await executeFetch(`${cleanBase}${retryPath}`));
    }
    throw err;
  }
}

export async function getAdminOrders(params: any = {}): Promise<any> {
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const limit = clampClientLimit(params.limit, ADMIN_DEFAULT_PAGE_LIMIT);

  const query = new URLSearchParams();
  if (params.search || params.q) query.set("q", params.search || params.q);
  if (params.status && params.status !== "ALL" && params.status !== "all")
    query.set("status", params.status);
  if (params.paymentStatus && params.paymentStatus !== "ALL" && params.paymentStatus !== "all") {
    query.set("paymentStatus", params.paymentStatus);
  }
  if (params.dateRange && params.dateRange !== "all") {
    query.set("dateRange", params.dateRange);
  }
  query.set("page", String(page));
  query.set("limit", String(limit));
  const queryString = `?${query.toString()}`;

  const res = await fetchStoreApi(`/orders${queryString}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(res, "Failed to load orders");
  const liveOrders: Order[] = Array.isArray(data) ? data : data.orders || [];
  const totalItems = Number(data?.pagination?.totalItems ?? data?.total ?? liveOrders.length);
  const totalPages = Number(data?.pagination?.totalPages ?? (Math.ceil(totalItems / limit) || 1));

  return {
    success: true,
    count: liveOrders.length,
    total: totalItems,
    orders: clone(liveOrders),
    pagination: {
      page: Number(data?.pagination?.page ?? page),
      limit: Number(data?.pagination?.limit ?? limit),
      totalItems,
      totalPages,
    },
    isImplemented: true,
    isLive: true,
  };
}

export async function getAdminOrderById(orderId: string): Promise<any> {
  const res = await fetchStoreApi(`/orders/${encodeURIComponent(orderId)}`);
  const data = await parseStrictApiResponse(res, "Failed to load order details");
  const order = data.order || data;
  if (!order || (!order.id && !order.orderNumber)) {
    throw new Error("Order not found: " + orderId);
  }
  return { success: true, order: clone(order), isLive: true };
}

export async function updateAdminOrderStatus(orderId: string, updatePayload: any): Promise<any> {
  const res = await fetchStoreApi(`/orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updatePayload),
  });
  const data = await parseStrictApiResponse(res, "Failed to update order status");
  const updatedOrder = data.order || data;
  if (!updatedOrder || (!updatedOrder.id && !updatedOrder.orderNumber)) {
    throw new Error("Order not found: " + orderId);
  }
  return {
    success: true,
    order: clone(updatedOrder),
    message: data.message || "Order status updated successfully in store database.",
    isLive: true,
  };
}

export async function getAdminPayments(params: any = {}): Promise<any> {
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const limit = clampClientLimit(params.limit, ADMIN_DEFAULT_PAGE_LIMIT);

  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.paymentStatus && params.paymentStatus !== "all" && params.paymentStatus !== "ALL") {
    query.set("paymentStatus", params.paymentStatus);
  }
  if (params.paymentMethod && params.paymentMethod !== "all" && params.paymentMethod !== "ALL") {
    query.set("paymentMethod", params.paymentMethod);
  }
  if (params.environment && params.environment !== "all" && params.environment !== "ALL") {
    query.set("environment", params.environment);
  }
  if (params.dateRange && params.dateRange !== "all") {
    query.set("dateRange", params.dateRange);
  }
  query.set("page", String(page));
  query.set("limit", String(limit));

  const queryString = `?${query.toString()}`;
  const res = await fetchStoreApi(`/admin/payments${queryString}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(res, "Failed to load payments");
  if (!Array.isArray(data.payments)) {
    throw new Error(data?.error || "Payments API returned an invalid response.");
  }
  const configRes = await getAdminPaymentConfig().catch(() => null);
  return {
    ...data,
    isLive: true,
    upiConfig: configRes?.config || createInitialStore().paymentConfig,
  };
}

export async function getAdminPaymentDetail(paymentId: string): Promise<any> {
  const res = await fetchStoreApi(`/admin/payments/${encodeURIComponent(paymentId)}`);
  const data = await parseStrictApiResponse(res, "Failed to load payment details");
  if (!data.payment) {
    throw new Error("Payment record not found.");
  }
  return data.payment;
}

export async function reconcileAdminPayment(paymentId: string, payload: any = {}): Promise<any> {
  const settlementRef =
    payload.settlementReference ||
    payload.settlementRef ||
    payload.reference ||
    `REC-${Date.now()}`;
  const res = await fetchStoreApi(`/admin/payments/${encodeURIComponent(paymentId)}/reconcile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: payload.action || "VERIFY_OFFLINE_SETTLEMENT",
      notes: payload.notes || `Reconciled via Admin Portal (${settlementRef})`,
      settlementRef,
    }),
  });
  return await parseStrictApiResponse(res, "Failed to reconcile payment");
}

export async function getAdminPaymentConfig(): Promise<any> {
  const res = await fetchStoreApi("/admin/settings");
  const data = await parseStrictApiResponse(res, "Failed to load payment configuration");
  const saved = data?.settings?.payment_config;
  const config: PaymentConfig = {
    ...createInitialStore().paymentConfig,
    ...(saved && typeof saved === "object" ? saved : {}),
  };
  return { success: true, config, isLive: true };
}

export async function updateAdminPaymentConfig(payload: any): Promise<any> {
  const current = await getAdminPaymentConfig().catch(() => ({
    config: createInitialStore().paymentConfig,
  }));
  const nextConfig: PaymentConfig = {
    ...current.config,
    ...payload,
  };
  const res = await fetchStoreApi("/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payment_config: nextConfig }),
  });
  const data = await parseStrictApiResponse(res, "Failed to save payment configuration");
  const persisted =
    data?.settings?.payment_config && typeof data.settings.payment_config === "object"
      ? { ...createInitialStore().paymentConfig, ...data.settings.payment_config }
      : nextConfig;
  return {
    success: true,
    config: clone(persisted),
    message: data?.message || "Payment configuration saved in database.",
    isLive: true,
  };
}

export async function removeAdminPaymentQr(): Promise<any> {
  const current = await getAdminPaymentConfig();
  const nextConfig: PaymentConfig = {
    ...current.config,
    staticQrImage: null,
  };
  const res = await fetchStoreApi("/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payment_config: nextConfig }),
  });
  const data = await parseStrictApiResponse(res, "Failed to remove payment QR code");
  return {
    success: true,
    config: clone(nextConfig),
    message: data?.message || "Static QR code image removed.",
    isLive: true,
  };
}

export async function getAdminQuotes(params: any = {}): Promise<any> {
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const limit = clampClientLimit(params.limit, ADMIN_DEFAULT_PAGE_LIMIT);

  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  query.set("page", String(page));
  query.set("limit", String(limit));
  const queryString = `?${query.toString()}`;

  const res = await fetchStoreApi(`/admin/quotes${queryString}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(res, "Failed to load quote requests");
  if (!Array.isArray(data.quotes)) {
    throw new Error(data?.error || "Quotes API returned an invalid response.");
  }
  const totalItems = Number(data.total ?? data.quotes.length);
  return {
    success: true,
    count: data.quotes.length,
    total: totalItems,
    quotes: data.quotes,
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / limit)),
    },
    isLive: true,
  };
}

export async function getAdminQuoteById(quoteId: string): Promise<any> {
  const res = await fetchStoreApi(`/admin/quotes/${encodeURIComponent(quoteId)}`);
  const data = await parseStrictApiResponse(res, "Failed to load quote request");
  if (!data.quote) {
    throw new Error("Quote RFQ not found");
  }
  return { success: true, quote: data.quote, isLive: true };
}

export async function updateAdminQuote(quoteId: string, payload: any): Promise<any> {
  const normalizedPayload = {
    ...payload,
    ...(payload.quotedPrice !== undefined
      ? { quotedPrice: payload.quotedPrice }
      : payload.quotedAmount !== undefined
        ? { quotedPrice: payload.quotedAmount }
        : {}),
    ...(payload.quotedAmount !== undefined
      ? { quotedAmount: payload.quotedAmount }
      : payload.quotedPrice !== undefined
        ? { quotedAmount: payload.quotedPrice }
        : {}),
  };

  const res = await fetchStoreApi(`/admin/quotes/${encodeURIComponent(quoteId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(normalizedPayload),
  });
  const data = await parseStrictApiResponse(res, "Failed to update quote request");
  if (!data.quote) {
    throw new Error("Quote RFQ not found");
  }
  return {
    success: true,
    quote: data.quote,
    message: data.message || "Quote updated in PostgreSQL.",
    isLive: true,
  };
}

export async function convertAdminQuoteToOrder(quoteId: string): Promise<any> {
  const res = await fetchStoreApi(`/admin/quotes/${encodeURIComponent(quoteId)}/convert-to-order`, {
    method: "POST",
  });
  return await parseStrictApiResponse(res, "Failed to convert quote to order");
}

export async function getAdminQuoteMetrics(): Promise<any> {
  const res = await fetchStoreApi("/admin/quotes/metrics");
  const data = await parseStrictApiResponse(res, "Failed to load quote metrics");
  return { success: true, metrics: data.metrics, isLive: true };
}

export async function getAdminQuoteHistory(quoteId: string): Promise<any> {
  const res = await fetchStoreApi(`/admin/quotes/${encodeURIComponent(quoteId)}/history`);
  const data = await parseStrictApiResponse(res, "Failed to load quote history");
  return { success: true, history: Array.isArray(data.history) ? data.history : [], isLive: true };
}

export async function getAdminQuoteAttachments(limit: number = 50): Promise<any> {
  const res = await fetchStoreApi(
    `/admin/quotes/attachments?limit=${encodeURIComponent(String(limit))}`,
  );
  const data = await parseStrictApiResponse(res, "Failed to load quote attachments");
  return {
    success: true,
    attachments: Array.isArray(data.attachments) ? data.attachments : [],
    isLive: true,
  };
}

export async function getAdminQuoteAttachmentById(attachmentId: string): Promise<any> {
  const res = await fetchStoreApi(`/admin/quotes/attachments/${encodeURIComponent(attachmentId)}`);
  const data = await parseStrictApiResponse(res, "Failed to load quote attachment");
  if (!data.attachment) {
    throw new Error("Quote attachment not found.");
  }
  return { success: true, attachment: data.attachment, isLive: true };
}

export async function getAdminCoupons(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.category && params.category !== "all") query.set("category", params.category);
  if (params.promotionType && params.promotionType !== "all")
    query.set("promotionType", params.promotionType);
  if (params.discountType && params.discountType !== "all")
    query.set("discountType", params.discountType);
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  const res = await fetchStoreApi(`/admin/coupons${queryString}`);
  const data = await parseStrictApiResponse(res, "Failed to load coupons");
  if (!Array.isArray(data.coupons)) {
    throw new Error(data?.error || "Coupons API returned an invalid response.");
  }
  const totalItems = Number(data.total ?? data.coupons.length);
  return {
    success: true,
    count: data.coupons.length,
    total: totalItems,
    coupons: data.coupons,
    pagination: {
      page: Number(params.page || 1),
      limit: Number(params.limit || data.coupons.length || 50),
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / Number(params.limit || 50))),
    },
    isLive: true,
  };
}

export async function createAdminCoupon(payload: any): Promise<any> {
  const res = await fetchStoreApi("/admin/coupons", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseStrictApiResponse(res, "Failed to create coupon");
  if (!data.coupon) {
    throw new Error(data?.error || "Coupon creation response was invalid.");
  }
  return {
    success: true,
    coupon: data.coupon,
    message: data.message || "Coupon created in PostgreSQL.",
    isLive: true,
  };
}

export async function updateAdminCoupon(id: string, payload: any): Promise<any> {
  const res = await fetchStoreApi(`/admin/coupons/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseStrictApiResponse(res, "Failed to update coupon");
  if (!data.coupon) {
    throw new Error(data?.error || "Coupon not found.");
  }
  return {
    success: true,
    coupon: data.coupon,
    message: data.message || "Coupon updated successfully in PostgreSQL.",
    isLive: true,
  };
}

export async function deleteAdminCoupon(id: string): Promise<any> {
  const res = await fetchStoreApi(`/admin/coupons/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await parseStrictApiResponse(res, "Failed to delete coupon");
  return { success: true, message: data.message || "Coupon deleted successfully.", isLive: true };
}

export async function toggleAdminCouponStatus(
  id: string,
  newStatus: "active" | "inactive",
): Promise<any> {
  const res = await fetchStoreApi(`/admin/coupons/${encodeURIComponent(id)}/toggle-status`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: newStatus }),
  });
  const data = await parseStrictApiResponse(res, "Failed to update coupon status");
  if (!data.coupon) {
    throw new Error(data?.error || "Coupon not found.");
  }
  return { success: true, coupon: data.coupon, message: data.message, isLive: true };
}

export async function extendAdminCouponExpiry(
  id: string,
  payload: { daysToAdd?: number; newExpiryDate?: string; preset?: string },
): Promise<any> {
  const res = await fetchStoreApi(`/admin/coupons/${encodeURIComponent(id)}/extend-expiry`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseStrictApiResponse(res, "Failed to extend coupon expiry");
  if (!data.coupon) {
    throw new Error(data?.error || "Coupon not found.");
  }
  return { success: true, coupon: data.coupon, message: data.message, isLive: true };
}

export async function getAdminCouponMetrics(): Promise<any> {
  const res = await fetchStoreApi("/admin/coupons/metrics");
  const data = await parseStrictApiResponse(res, "Failed to load coupon metrics");
  return { success: true, metrics: data.metrics, isLive: true };
}

export async function getAdminCouponRedemptions(
  params: { couponId?: string; page?: number; limit?: number } = {},
): Promise<any> {
  const query = new URLSearchParams();
  if (params.couponId) query.set("couponId", params.couponId);
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  const url = params.couponId
    ? `/admin/coupons/${encodeURIComponent(params.couponId)}/redemptions`
    : `/admin/coupons/redemptions${queryString}`;
  const res = await fetchStoreApi(url);
  const data = await parseStrictApiResponse(res, "Failed to load coupon redemptions");
  return {
    success: true,
    redemptions: Array.isArray(data.redemptions) ? data.redemptions : [],
    total: Number(data.total ?? 0),
    isLive: true,
  };
}

export async function getAdminReplacements(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.status && params.status !== "all") {
    query.set("status", String(params.status));
  }
  if (params.search && String(params.search).trim()) {
    query.set("search", String(params.search).trim());
  }
  if (params.page) {
    query.set("page", String(params.page));
  }
  if (params.limit) {
    query.set("limit", String(params.limit));
  }
  const qs = query.toString() ? `?${query.toString()}` : "";
  const res = await fetchStoreApi(`/admin/replacements${qs}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to load replacement claims (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  const replacements = Array.isArray(data.replacements) ? data.replacements : [];
  return {
    success: true,
    count: Number(data.count ?? replacements.length),
    total: Number(data.total ?? replacements.length),
    counts: data.counts,
    replacements,
    pagination: data.pagination || {
      page: Number(params.page || 1),
      limit: Number(params.limit || 50),
      totalItems: Number(data.total ?? replacements.length),
      totalPages: Math.max(
        1,
        Math.ceil(Number(data.total ?? replacements.length) / Number(params.limit || 50)),
      ),
    },
  };
}

export async function getAdminDamageClaims(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.status && params.status !== "all") {
    query.set("status", String(params.status));
  }
  if (params.search && String(params.search).trim()) {
    query.set("search", String(params.search).trim());
  }
  if (params.page) {
    query.set("page", String(params.page));
  }
  if (params.limit) {
    query.set("limit", String(params.limit));
  }
  const qs = query.toString() ? `?${query.toString()}` : "";
  const res = await fetchStoreApi(`/admin/damage-claims${qs}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to load damage claims (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  const damageClaims = Array.isArray(data.damageClaims) ? data.damageClaims : [];
  return {
    success: true,
    count: Number(data.count ?? damageClaims.length),
    total: Number(data.total ?? damageClaims.length),
    counts: data.counts,
    damageClaims,
    pagination: data.pagination,
  };
}

export async function reviewAdminReplacement(claimId: string, payload: any = {}): Promise<any> {
  const cleanId = String(claimId || "").trim();
  if (!cleanId) {
    const err = new Error("Damage claim ID is required.") as Error & { status?: number };
    err.status = 400;
    throw err;
  }

  const res = await fetchStoreApi(`/admin/damage-claims/${encodeURIComponent(cleanId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(payload.status !== undefined ? { status: payload.status } : {}),
      ...(payload.resolutionType !== undefined ? { resolutionType: payload.resolutionType } : {}),
      ...(payload.adminNotes !== undefined
        ? { adminNotes: payload.adminNotes }
        : payload.notes !== undefined
          ? { adminNotes: payload.notes }
          : {}),
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to update damage claim (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  return data;
}

export async function dispatchAdminReplacement(
  replacementId: string,
  payload: { carrier: string; trackingNumber: string; notes?: string },
): Promise<any> {
  const cleanId = String(replacementId || "").trim();
  if (!cleanId) {
    const err = new Error("Replacement ID is required.") as Error & { status?: number };
    err.status = 400;
    throw err;
  }

  const res = await fetchStoreApi(`/admin/replacements/${encodeURIComponent(cleanId)}/dispatch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      carrier: payload.carrier,
      trackingNumber: payload.trackingNumber,
      ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to dispatch replacement (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  return data;
}

export function extractCustomersFromOrders(orders: any[]): any[] {
  if (!Array.isArray(orders) || orders.length === 0) {
    return [];
  }

  // Ensure only genuine store orders are processed, excluding automated test records
  const genuineOrders = orders.filter((o) => {
    const id = String(o.id || o.orderNumber || "").toUpperCase();
    const email = String(o.customerEmail || o.email || "")
      .toLowerCase()
      .trim();
    if (id.startsWith("HV-POOJA-")) return false;
    if (email.endsWith("@example.com") || email.endsWith("@otherdomain.com")) return false;
    if (email.includes("pooja.sharma.") && email.includes("@techcorp.in")) return false;
    return true;
  });

  if (genuineOrders.length === 0) {
    return [];
  }

  // Group orders by stable customer identifier: customerId or normalized email
  const groups = new Map<string, any[]>();

  for (const o of genuineOrders) {
    let key = "";
    if (o.customerId && typeof o.customerId === "string" && o.customerId.trim()) {
      key = `id:${o.customerId.trim().toLowerCase()}`;
    } else {
      const email = (o.customerEmail || o.email || "").trim().toLowerCase();
      if (email) {
        key = `email:${email}`;
      } else {
        const phone = (o.customerPhone || o.phone || "").trim().replace(/[^0-9+]/g, "");
        if (phone) {
          key = `phone:${phone}`;
        } else {
          key = `order:${o.id || o.orderNumber}`;
        }
      }
    }

    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key)!.push(o);
  }

  const customers: any[] = [];

  for (const [key, customerOrders] of groups.entries()) {
    // Sort customer's orders newest first
    customerOrders.sort((a, b) => {
      const timeA = new Date(a.createdAt || a.date || 0).getTime();
      const timeB = new Date(b.createdAt || b.date || 0).getTime();
      return timeB - timeA;
    });

    const mostRecent = customerOrders[0];
    const earliest = customerOrders[customerOrders.length - 1];

    const email = (mostRecent.customerEmail || mostRecent.email || "").trim();
    const name =
      mostRecent.customerName || mostRecent.name || mostRecent.shippingRecipient || "Customer";
    const phone = mostRecent.customerPhone || mostRecent.phone || mostRecent.shippingPhone || "";

    // Check company and gstin across all orders placed by this customer
    const orderWithCompany = customerOrders.find((o) => o.company || o.companyName);
    const companyName = orderWithCompany
      ? String(orderWithCompany.company || orderWithCompany.companyName).trim()
      : undefined;

    const orderWithGstin = customerOrders.find((o) => o.gstin);
    const gstin = orderWithGstin ? String(orderWithGstin.gstin).trim() : undefined;

    // Role classification: B2B if companyName or gstin is provided, else CUSTOMER
    const role = companyName || gstin ? "B2B" : "CUSTOMER";

    // Stable deterministic ID
    let customerId = mostRecent.customerId || mostRecent.userId;
    if (!customerId) {
      if (email) {
        const cleanEmail = email
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "-")
          .replace(/-+/g, "-")
          .slice(0, 32);
        customerId = `cust-${cleanEmail}`;
      } else {
        customerId = `cust-${(mostRecent.id || mostRecent.orderNumber || "unknown").replace(/[^a-zA-Z0-9]/g, "")}`;
      }
    }

    // Total spend across all orders
    const totalSpent = customerOrders.reduce(
      (sum, o) => sum + Number(o.totalAmount || o.total || 0),
      0,
    );

    // Extract unique shipping addresses from their orders
    const addresses: any[] = [];
    const seenAddresses = new Set<string>();

    for (const o of customerOrders) {
      const line1 =
        o.shippingLine1 ||
        o.shippingAddress?.line1 ||
        o.shippingAddress?.addressLine1 ||
        o.address ||
        "";
      const city = o.shippingCity || o.shippingAddress?.city || "";
      const state = o.shippingState || o.shippingAddress?.state || "";
      const postalCode = o.shippingPostalCode || o.shippingAddress?.postalCode || "";
      const addrKey = `${line1}|${city}|${postalCode}`.toLowerCase();

      if (!seenAddresses.has(addrKey) && (line1 || city)) {
        seenAddresses.add(addrKey);
        addresses.push({
          id: `addr-${addresses.length + 1}`,
          recipientName: o.shippingRecipient || name,
          line1,
          line2: o.shippingAddress?.line2 || o.shippingAddress?.addressLine2 || undefined,
          city,
          state,
          postalCode,
          phone: o.shippingPhone || phone,
          country: o.shippingCountry || o.shippingAddress?.country || "India",
          isDefault: addresses.length === 0,
        });
      }
    }

    const lastOrderDate = mostRecent.createdAt || mostRecent.date || new Date().toISOString();
    const createdAt = earliest.createdAt || earliest.date || lastOrderDate;

    customers.push({
      id: customerId,
      fullName: name,
      name,
      email,
      phone,
      companyName,
      company: companyName,
      gstin,
      isGstinVerified: Boolean(gstin),
      role,
      customerType: role === "B2B" ? "B2B" : "INDIVIDUAL",
      accountType: role,
      ordersCount: customerOrders.length,
      totalSpent,
      lastOrderNumber: mostRecent.orderNumber || mostRecent.id,
      lastOrderDate,
      createdAt,
      lastLoginAt: lastOrderDate,
      isActive: true,
      mfaEnabled: false,
      addresses,
      orders: clone(customerOrders),
    });
  }

  // Sort customers: most recent order first
  customers.sort((a, b) => {
    const timeA = new Date(a.lastOrderDate || a.createdAt || 0).getTime();
    const timeB = new Date(b.lastOrderDate || b.createdAt || 0).getTime();
    return timeB - timeA;
  });

  return customers;
}

export async function getAdminCustomers(params: any = {}): Promise<any> {
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const limit = clampClientLimit(params.limit, ADMIN_DEFAULT_PAGE_LIMIT);

  const query = new URLSearchParams();
  if (params.search || params.q) query.set("q", params.search || params.q);
  if (params.role && params.role !== "all") query.set("role", params.role);
  query.set("page", String(page));
  query.set("limit", String(limit));
  const queryString = `?${query.toString()}`;

  const apiRes = await fetchStoreApi(`/customers${queryString}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(apiRes, "Failed to load customers");
  if (!Array.isArray(data.customers)) {
    throw new Error(data?.error || "Customers API returned an invalid response.");
  }
  const totalItems = Number(data.pagination?.totalItems ?? data.total ?? data.customers.length);
  const totalPages = Number(data.pagination?.totalPages ?? (Math.ceil(totalItems / limit) || 1));
  return {
    success: true,
    count: data.customers.length,
    total: totalItems,
    customers: data.customers,
    summary: data.summary,
    pagination: {
      page: Number(data.pagination?.page ?? page),
      limit: Number(data.pagination?.limit ?? limit),
      totalItems,
      totalPages,
    },
    isImplemented: true,
    isLive: true,
  };
}

export async function getAdminCustomerDetails(customerId: string, params: any = {}): Promise<any> {
  const apiRes = await fetchStoreApi(`/customers/${encodeURIComponent(customerId)}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(apiRes, "Failed to load customer details");
  if (!data.customer) {
    throw new Error("Customer not found: " + customerId);
  }
  const orders = Array.isArray(data.customer.orders) ? data.customer.orders : [];
  return {
    success: true,
    customer: data.customer,
    orders,
    pagination: {
      page: 1,
      limit: orders.length,
      totalItems: orders.length,
      totalPages: 1,
    },
    isLive: true,
  };
}

export async function updateAdminUserRole(userId: string, payload: any): Promise<any> {
  const apiRes = await fetchStoreApi(`/customers/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const data = await parseStrictApiResponse(apiRes, "Failed to update user role");
  return {
    success: true,
    user: data.customer,
    message: data.message || "User role updated successfully in database.",
    isLive: true,
  };
}

export async function getAdminNewsletterSubscriptions(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  const res = await fetchStoreApi(`/admin/newsletter/subscribers${queryString}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(res, "Failed to load newsletter subscribers");
  if (!Array.isArray(data.subscribers)) {
    throw new Error(data?.error || "Newsletter API returned an invalid response.");
  }
  const totalItems = Number(data.total ?? data.subscribers.length);
  return {
    success: true,
    count: data.subscribers.length,
    total: totalItems,
    subscriptions: data.subscribers,
    pagination: {
      page: Number(params.page || 1),
      limit: Number(params.limit || 20),
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / Number(params.limit || 20))),
    },
    isLive: true,
  };
}

export async function getAdminAuditLogs(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set("q", params.search || params.q);
  if (params.action && params.action !== "all") query.set("action", params.action);
  if (params.entityType && params.entityType !== "all") query.set("entityType", params.entityType);
  if (params.actorEmail) query.set("actorEmail", params.actorEmail);
  if (params.startDate) query.set("startDate", String(params.startDate));
  if (params.endDate) query.set("endDate", String(params.endDate));
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));

  const queryString = query.toString() ? `?${query.toString()}` : "";
  const res = await fetchStoreApi(`/audit-logs${queryString}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(res, "Failed to load audit logs");
  if (!Array.isArray(data.logs)) {
    throw new Error(data?.error || "Audit logs API returned an invalid response.");
  }
  return {
    success: true,
    count: data.count ?? data.logs.length,
    total: data.total ?? data.logs.length,
    logs: data.logs,
    auditLogs: data.logs,
    pagination: data.pagination || {
      page: data.page || 1,
      limit: data.limit || 50,
      totalItems: data.total ?? data.logs.length,
      totalPages: data.totalPages || 1,
    },
    isImplemented: true,
    isLive: true,
  };
}

export async function uploadAdminProductSpecification(
  productId: string,
  specPayload: any,
): Promise<any> {
  const res = await fetchStoreApi(`/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ specifications: specPayload }),
  });
  return await parseStrictApiResponse(res, "Failed to save product specification");
}

export async function deleteAdminProductSpecification(productId: string): Promise<any> {
  const res = await fetchStoreApi(`/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ specifications: null }),
  });
  return await parseStrictApiResponse(res, "Failed to remove product specification");
}

export async function getAdminReviews(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.rating && params.rating !== "all") query.set("rating", String(params.rating));
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  const res = await fetchStoreApi(`/admin/reviews${queryString}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await parseStrictApiResponse(res, "Failed to load reviews");
  if (!Array.isArray(data.reviews)) {
    throw new Error(data?.error || "Reviews API returned an invalid response.");
  }
  const totalItems = Number(data.total ?? data.reviews.length);
  return {
    success: true,
    count: data.reviews.length,
    total: totalItems,
    reviews: data.reviews,
    pagination: {
      page: Number(params.page || 1),
      limit: Number(params.limit || 20),
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / Number(params.limit || 20))),
    },
    isLive: true,
  };
}

export async function moderateAdminReview(
  reviewId: string,
  status: string,
  notes: string = "",
): Promise<any> {
  const res = await fetchStoreApi(`/admin/reviews/${encodeURIComponent(reviewId)}/moderate`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, notes }),
  });
  const data = await parseStrictApiResponse(res, "Failed to moderate review");
  return {
    success: true,
    message: data.message || `Review status updated to ${status}.`,
    isLive: true,
  };
}

export async function deleteAdminReview(reviewId: string): Promise<any> {
  const res = await fetchStoreApi(`/admin/reviews/${encodeURIComponent(reviewId)}`, {
    method: "DELETE",
  });
  const data = await parseStrictApiResponse(res, "Failed to delete review");
  return {
    success: true,
    message: data.message || "Review deleted successfully from PostgreSQL.",
    isLive: true,
  };
}

export async function getAdminMessages(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.status && params.status !== "all") {
    query.set("status", String(params.status));
  }
  if (params.search && String(params.search).trim()) {
    query.set("search", String(params.search).trim());
  }
  if (params.page) {
    query.set("page", String(params.page));
  }
  if (params.limit) {
    query.set("limit", String(params.limit));
  }
  const qs = query.toString() ? `?${query.toString()}` : "";
  const res = await fetchStoreApi(`/admin/messages${qs}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to load customer messages (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  return {
    success: true,
    count: Number(data.count ?? (data.messages || []).length),
    total: Number(data.total ?? (data.messages || []).length),
    messages: Array.isArray(data.messages) ? data.messages : [],
    counts: data.counts,
    pagination: data.pagination || {
      page: Number(params.page || 1),
      limit: Number(params.limit || 20),
      totalItems: Number(data.total ?? (data.messages || []).length),
      totalPages: Math.max(
        1,
        Math.ceil(Number(data.total ?? (data.messages || []).length) / Number(params.limit || 20)),
      ),
    },
  };
}

export async function updateAdminMessageStatus(
  messageId: string,
  status: string,
  adminNotes?: string,
): Promise<any> {
  const cleanId = String(messageId || "").trim();
  if (!cleanId) {
    const err = new Error("Message ID is required.") as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const res = await fetchStoreApi(`/admin/messages/${encodeURIComponent(cleanId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status,
      ...(adminNotes !== undefined ? { adminNotes } : {}),
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to update inquiry status (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  return data;
}

export async function deleteAdminMessage(messageId: string): Promise<any> {
  const cleanId = String(messageId || "").trim();
  if (!cleanId) {
    const err = new Error("Message ID is required.") as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const res = await fetchStoreApi(`/admin/messages/${encodeURIComponent(cleanId)}`, {
    method: "DELETE",
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to delete inquiry (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  return data;
}

export async function replyAdminMessage(
  messageId: string,
  replyText: string,
  status: string = "RESOLVED",
): Promise<any> {
  const cleanId = String(messageId || "").trim();
  const cleanReply = String(replyText || "").trim();
  if (!cleanId) {
    const err = new Error("Message ID is required.") as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  if (!cleanReply) {
    const err = new Error("Reply text is required.") as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const res = await fetchStoreApi(`/admin/messages/${encodeURIComponent(cleanId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ replyText: cleanReply, status }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(data?.error || `Failed to save reply (HTTP ${res.status}).`) as Error & {
      status?: number;
    };
    err.status = res.status || 500;
    throw err;
  }
  return data;
}

export function resetDemoData(): any {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.removeItem(STORAGE_KEY_STORE);
      window.localStorage.removeItem("hv-catalog-overrides");
      window.localStorage.removeItem("hv-admin-records");
      window.localStorage.removeItem("hv-store");
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith("vertex_prod_spec_")) {
          window.localStorage.removeItem(k);
        }
      }
    } catch {
      // Ignore
    }
  }
  const fresh = createInitialStore();
  saveStore(fresh);
  return { success: true, message: "Cleared cached browser preferences." };
}

// ============================================================================
// PHASE 2 OPERATIONAL API EXTENSIONS
// ============================================================================

/**
 * Reads the configured low-stock alert threshold (default: 50 units).
 */
export function getLowStockThreshold(): number {
  try {
    const store = getStore();
    const val = Number(store.inventorySettings?.lowStockThreshold);
    return !isNaN(val) && val >= 0 ? val : 50;
  } catch {
    return 50;
  }
}

/**
 * Updates and persists the low-stock alert threshold in PostgreSQL store settings and UI preference cache.
 */
export async function updateLowStockThreshold(
  newThreshold: number,
  operator: string = "Chief Administrator",
): Promise<{ success: boolean; threshold: number; message: string }> {
  const val = Number(newThreshold);
  if (isNaN(val) || val < 0 || !Number.isInteger(val)) {
    throw new Error("Threshold must be a non-negative whole integer (e.g. 0, 10, 25, 50, 100).");
  }

  const nextInventorySettings: InventorySettings = {
    lowStockThreshold: val,
    updatedAt: new Date().toISOString(),
    updatedBy: operator,
  };

  const res = await fetchStoreApi("/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ inventory_settings: nextInventorySettings }),
  });
  await parseStrictApiResponse(res, "Failed to update low-stock threshold");

  const store = getStore();
  store.inventorySettings = nextInventorySettings;
  saveStore(store);
  return {
    success: true,
    threshold: val,
    message: `Low-stock threshold updated to ${val} units in database.`,
  };
}

/**
 * Default consignor details with clearly marked placeholders.
 * Do not invent or assume company registration details, GSTIN, warehouse address, or phone numbers.
 */
export const DEFAULT_CONSIGNOR_SETTINGS: ConsignorSettings = {
  companyName: "[Consignor Legal Business Name - Configure in Settings]",
  warehouseAddress: "[Warehouse Dispatch Street Address, City, State, PIN]",
  gstin: "[Consignor Business Reference - Optional]",
  phone: "[Warehouse Dispatch Contact Phone]",
  contactEmail: "support@hvvertex.in",
  defaultPackageWeightKg: null,
};

/**
 * Returns configurable consignor dispatch settings.
 */
export function getConsignorSettings(): ConsignorSettings {
  try {
    const store = getStore();
    if (store.consignorSettings && store.consignorSettings.companyName) {
      return store.consignorSettings;
    }
    return DEFAULT_CONSIGNOR_SETTINGS;
  } catch {
    return DEFAULT_CONSIGNOR_SETTINGS;
  }
}

/**
 * Updates configurable consignor dispatch settings in PostgreSQL.
 */
export async function updateConsignorSettings(
  settings: Partial<ConsignorSettings>,
  _operator: string = "Chief Administrator",
): Promise<{ success: boolean; consignorSettings: ConsignorSettings; message: string }> {
  const current = getConsignorSettings();
  const updated: ConsignorSettings = {
    ...current,
    ...settings,
  };

  const res = await fetchStoreApi("/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ consignor_settings: updated }),
  });
  const data = await parseStrictApiResponse(res, "Failed to save consignor settings");

  const store = getStore();
  store.consignorSettings = updated;
  saveStore(store);
  return {
    success: true,
    consignorSettings: updated,
    message: data?.message || "Consignor dispatch details saved successfully in PostgreSQL.",
  };
}

/**
 * Returns filtered inventory movement history from PostgreSQL.
 */
export async function getAdminStockMovements(
  params: {
    search?: string;
    type?: string;
    dateRange?: string;
  } = {},
): Promise<{ success: boolean; count: number; movements: StockMovement[] }> {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.type && params.type !== "all") query.set("type", params.type);
  const queryString = query.toString() ? `?${query.toString()}` : "";

  const res = await fetchStoreApi(`/inventory/movements${queryString}`);
  const data = await parseStrictApiResponse(res, "Failed to load inventory stock movements");
  if (!Array.isArray(data.movements)) {
    throw new Error(data?.error || "Inventory movements API returned an invalid response.");
  }

  let mappedMovements: StockMovement[] = data.movements.map((m: any) => ({
    id: m.id,
    productId: m.productId || "prod-default",
    productName: m.productName || "Engineering Component",
    sku: m.sku,
    variantId: m.variantId,
    movementType:
      m.movementType === "STOCK_IN"
        ? "Stock Added"
        : m.movementType === "STOCK_OUT"
          ? "Stock Reduced"
          : m.movementType === "RESERVATION"
            ? "Stock Reserved"
            : m.movementType === "RELEASE"
              ? "Stock Released"
              : "Stock Adjustment",
    previousQuantity: Number(m.previousQuantity) || 0,
    newQuantity: Number(m.newQuantity) || 0,
    quantityDelta: Number(m.delta) || 0,
    timestamp: m.createdAt,
    date: m.createdAt,
    reason: m.reason || "Inventory ledger update",
    operator: m.actorId || "ADMIN",
    reference: m.orderId || m.referenceId || undefined,
  }));

  if (params.dateRange && params.dateRange !== "all") {
    const now = Date.now();
    if (params.dateRange === "today") {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      mappedMovements = mappedMovements.filter(
        (m: StockMovement) => new Date(m.timestamp).getTime() >= todayStart.getTime(),
      );
    } else if (params.dateRange === "7days") {
      const sevenDaysAgo = now - 7 * 86400000;
      mappedMovements = mappedMovements.filter(
        (m: StockMovement) => new Date(m.timestamp).getTime() >= sevenDaysAgo,
      );
    } else if (params.dateRange === "30days") {
      const thirtyDaysAgo = now - 30 * 86400000;
      mappedMovements = mappedMovements.filter(
        (m: StockMovement) => new Date(m.timestamp).getTime() >= thirtyDaysAgo,
      );
    }
  }

  return {
    success: true,
    count: Number(data.total ?? mappedMovements.length),
    movements: clone(mappedMovements),
  };
}

/**
 * Generates sample CSV template for bulk product import.
 */
export function getSampleProductCsvTemplate(): string {
  const headers = [
    "name",
    "sku",
    "category",
    "subcategory",
    "price",
    "mrp",
    "stock",
    "description",
    "hsnCode",
    "unit",
    "brand",
  ];
  const sampleRows = [
    [
      "M4 Hex Head Machine Screw",
      "FAST-HEX-M4-20-P50",
      "Fasteners",
      "Screws — Hex (Allen)",
      "95.00",
      "120.00",
      "250",
      "Grade 304 stainless steel precision hex machine screws (M4 x 20mm).",
      "7318",
      "Pack of 50",
      "HV Vertex",
    ],
    [
      "HVNEX-ESP32-S3 Dev Board",
      "ELEC-HVNEX-ESP32S3",
      "Electronic Products",
      "HVNEX – Microcontroller Boards",
      "650.00",
      "850.00",
      "80",
      "Dual-core Xtensa LX7 MCU with 2.4GHz Wi-Fi and Bluetooth 5 (LE).",
      "8542",
      "1 Unit",
      "HV Vertex",
    ],
  ];
  const escapeCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
  return [
    headers.map(escapeCell).join(","),
    ...sampleRows.map((row) => row.map(escapeCell).join(",")),
  ].join("\r\n");
}

/**
 * Exports catalog products to RFC 4180 standard CSV string.
 * Supports filtering while including all approved catalog products (not pagination sliced).
 */
export async function exportAdminProductsToCsv(
  params: {
    search?: string | undefined;
    category?: string | undefined;
    stockStatus?: string | undefined;
    scope?: "official" | "all" | undefined;
  } = {},
): Promise<string> {
  const productsRes = await getAdminProducts({
    scope: params.scope || "all",
    search: params.search,
    category: params.category,
    stockStatus: params.stockStatus,
    limit: 500,
  });
  const list: any[] = productsRes.products || [];
  const threshold = getLowStockThreshold();

  const escapeCell = (val: any): string => {
    if (val === null || val === undefined) return '""';
    const s = String(val);
    return `"${s.replace(/"/g, '""')}"`;
  };

  const headers = [
    "Product ID",
    "Product Name",
    "Product Slug",
    "Category",
    "Subcategory",
    "Primary SKU",
    "Variant ID",
    "Variant Name",
    "Variant SKU",
    "Price (INR)",
    "MRP (INR)",
    "Stock Quantity",
    "Stock Status",
    "HSN Code",
    "Unit",
    "Brand",
    "Description",
    "Created Date",
  ];

  const rows: string[] = [headers.map(escapeCell).join(",")];

  for (const p of list) {
    const variants =
      p.variants && p.variants.length > 0
        ? p.variants
        : [
            {
              id: `var-${p.id}`,
              sku: p.sku || `SKU-${p.id}`,
              name: p.name,
              price: p.price,
              mrp: p.mrp,
              stockQuantity: p.stockQuantity || 0,
            },
          ];

    for (const v of variants) {
      const vStock = Number(v.stockQuantity) || 0;
      let statusStr = "In Stock";
      if (vStock <= 0) statusStr = "Out of Stock";
      else if (vStock <= threshold) statusStr = "In Stock, Low Stock";

      const row = [
        p.id,
        p.name,
        p.slug,
        p.category?.name || "General",
        p.subcategory?.name || "",
        p.sku || variants[0]?.sku || "",
        v.id,
        v.name || p.name,
        v.sku || "",
        Number(v.price ?? p.price ?? 0).toFixed(2),
        Number(v.mrp ?? p.mrp ?? 0).toFixed(2),
        vStock,
        statusStr,
        p.hsnCode || "",
        p.unit || "Unit",
        p.brand || "HV Vertex",
        p.description || "",
        p.createdAt ? p.createdAt.slice(0, 10) : new Date().toISOString().slice(0, 10),
      ];
      rows.push(row.map(escapeCell).join(","));
    }
  }

  return rows.join("\r\n");
}

/**
 * Imports products from CSV rows, validating columns and data, with duplicate SKU control.
 */
export async function importAdminProductsFromCsv(
  rows: ProductCsvRow[],
  options: { updateDuplicates: boolean; operator?: string } = { updateDuplicates: false },
): Promise<{
  success: boolean;
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  errors: string[];
}> {
  const [liveProductsRes, liveCategoriesRes] = await Promise.all([
    getAdminProducts({ scope: "all", limit: 500 }),
    getAdminCategories(),
  ]);
  const liveProducts: Product[] = liveProductsRes.products || [];
  const liveCategories: ProductCategory[] = liveCategoriesRes.categories || [];
  const operator = options.operator || "Chief Administrator";
  let importedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  const existingSkuMap = new Map<string, { product: Product; variant: ProductVariant }>();
  for (const prod of liveProducts) {
    if (prod.variants) {
      for (const v of prod.variants) {
        if (v.sku) {
          existingSkuMap.set(v.sku.toLowerCase().trim(), { product: prod, variant: v });
        }
      }
    }
  }

  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    if (!r) continue;
    const rowNum = idx + 1;

    if (!r.name || !r.name.trim()) {
      errors.push(`Row ${rowNum}: Product name is required.`);
      continue;
    }
    if (!r.sku || !r.sku.trim()) {
      errors.push(`Row ${rowNum}: SKU is required.`);
      continue;
    }
    const cleanSku = r.sku.trim();
    const cleanSkuLower = cleanSku.toLowerCase();
    const price = Number(r.price);
    if (isNaN(price) || price < 0) {
      errors.push(`Row ${rowNum} (${cleanSku}): Price must be a non-negative number.`);
      continue;
    }
    const stock = Number(r.stock);
    if (isNaN(stock) || stock < 0 || !Number.isInteger(stock)) {
      errors.push(`Row ${rowNum} (${cleanSku}): Stock must be a non-negative whole integer.`);
      continue;
    }

    if (existingSkuMap.has(cleanSkuLower)) {
      const match = existingSkuMap.get(cleanSkuLower)!;
      if (options.updateDuplicates) {
        try {
          if (match.variant.id) {
            await updateProductPrice(match.product.id, price, match.variant.id);
            await updateVariantStock(
              match.variant.id,
              stock,
              `CSV Import update for SKU ${cleanSku}`,
              operator,
            );
          } else {
            await updateAdminProduct(match.product.id, {
              price,
              stockQuantity: stock,
              inStock: stock > 0,
            });
          }
          updatedCount++;
        } catch (rowErr: any) {
          errors.push(
            `Row ${rowNum} (${cleanSku}): ${rowErr?.message || "Failed to update SKU in database."}`,
          );
        }
      } else {
        skippedCount++;
      }
      continue;
    }

    const categoryName = (r.category || "General").trim();
    const category =
      liveCategories.find(
        (c) =>
          c.name.toLowerCase() === categoryName.toLowerCase() ||
          c.slug.toLowerCase() === categoryName.toLowerCase(),
      ) || liveCategories[0];

    const slug = (r.name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    try {
      const createdRes = await createAdminProduct({
        name: r.name.trim(),
        slug: `${slug}-${cleanSkuLower}`,
        sku: cleanSku,
        categoryId: category?.id,
        brand: r.brand || "HV Vertex",
        description: r.description || `Industrial product import for ${r.name}`,
        price,
        mrp:
          r.mrp !== undefined && !isNaN(Number(r.mrp)) ? Number(r.mrp) : Math.round(price * 1.25),
        stockQuantity: stock,
        inStock: stock > 0,
        hsnCode: r.hsnCode?.trim() || undefined,
        unit: r.unit || "Unit",
        isCustom: true,
        isOfficialCatalog: false,
        variants: [
          {
            sku: cleanSku,
            name: `${r.name.trim()} (Standard)`,
            price,
            mrp:
              r.mrp !== undefined && !isNaN(Number(r.mrp))
                ? Number(r.mrp)
                : Math.round(price * 1.25),
            stockQuantity: stock,
            inStock: stock > 0,
          },
        ],
      });
      if (createdRes?.product?.variants?.[0]) {
        existingSkuMap.set(cleanSkuLower, {
          product: createdRes.product,
          variant: createdRes.product.variants[0],
        });
      }
      importedCount++;
    } catch (rowErr: any) {
      errors.push(
        `Row ${rowNum} (${cleanSku}): ${rowErr?.message || "Failed to import product in database."}`,
      );
    }
  }

  return {
    success: errors.length === 0 || importedCount > 0 || updatedCount > 0,
    importedCount,
    updatedCount,
    skippedCount,
    errors,
  };
}

/**
 * Generates courier dispatch manifest for Delhivery or Blue Dart.
 * Does NOT mark orders as shipped (manifest generation is separate from status transition).
 */
export async function generateCourierManifest(
  orderIds: string[],
  courier: CourierProvider,
  operator: string = "Chief Administrator",
): Promise<{
  success: boolean;
  manifest: CourierManifest;
  csvContent: string;
}> {
  const [ordersRes, productsRes] = await Promise.all([
    getAdminOrders({ limit: 500 }),
    getAdminProducts({ scope: "all", limit: 500 }).catch(() => ({ products: [] })),
  ]);
  const liveOrders: Order[] = ordersRes.orders || [];
  const liveProducts: Product[] = productsRes.products || [];
  const selectedOrders = liveOrders.filter(
    (o) => orderIds.includes(o.id) || orderIds.includes(o.orderNumber),
  );
  if (orderIds.length > 0 && selectedOrders.length === 0) {
    throw new Error("No matching orders found in database for manifest generation.");
  }

  const manifestItems: CourierManifestItem[] = [];
  let totalPackages = 0;
  let totalValue = 0;

  const consignor = getConsignorSettings();

  for (const o of selectedOrders) {
    const addr = o.shippingAddress || {};
    const recipientName = addr.recipientName || addr.fullName || o.customerName || "";
    const rawPhone = addr.phone || o.customerPhone || "";
    const addressLine = addr.addressLine1 || addr.line1 || "";
    const city = addr.city || "";
    const state = addr.state || "";
    const postalCode = addr.postalCode || "";
    const items = o.items || [];
    const totalQty = items.reduce((s, it) => s + (Number(it.quantity) || 1), 0);
    const productSummary =
      items.map((it) => `${it.productName || "Product"} (x${it.quantity || 1})`).join("; ") ||
      "Industrial Goods";

    const isCod = String(o.paymentMethod || "").toUpperCase() === "COD";
    const orderVal = Number(o.totalAmount || 0);

    const missingFields: string[] = [];
    if (!recipientName.trim()) missingFields.push("Recipient Name");

    // Strict Indian mobile phone validation (exactly 10 digits after removing formatting and supported prefixes)
    const phoneCheck = validateIndianPhone(rawPhone);
    if (!phoneCheck.isValid) {
      missingFields.push("Valid 10-digit Phone");
    }

    if (!addressLine.trim()) missingFields.push("Street Address");
    if (!city.trim()) missingFields.push("City");
    if (!state.trim()) missingFields.push("State");
    if (!postalCode.trim() || postalCode.replace(/\D/g, "").length !== 6)
      missingFields.push("6-digit PIN Code");

    // Resolve parcel weight in KG from real order data or configurable consignor settings
    // Do NOT use invented default weights.
    let resolvedWeightKg: number | null = null;
    if (typeof (o as any).weightKg === "number" && (o as any).weightKg > 0) {
      resolvedWeightKg = Number((o as any).weightKg);
    } else if (typeof (o as any).packageWeight === "number" && (o as any).packageWeight > 0) {
      resolvedWeightKg = Number((o as any).packageWeight);
    } else if (typeof (o as any).weight === "number" && (o as any).weight > 0) {
      resolvedWeightKg = Number((o as any).weight);
    } else {
      let itemWeightTotalGrams = 0;
      let hasItemWeight = false;
      for (const it of items) {
        const itGrams =
          it.variant?.weightGrams || it.product?.weightGrams || (it as any).weightGrams;
        const itQty = Number(it.quantity) || 1;
        if (typeof itGrams === "number" && itGrams > 0) {
          itemWeightTotalGrams += itGrams * itQty;
          hasItemWeight = true;
        } else {
          const matchedProd = liveProducts.find((p) => p.id === it.productId || p.sku === it.sku);
          if (
            matchedProd &&
            typeof matchedProd.weightGrams === "number" &&
            matchedProd.weightGrams > 0
          ) {
            itemWeightTotalGrams += matchedProd.weightGrams * itQty;
            hasItemWeight = true;
          }
        }
      }
      if (hasItemWeight && itemWeightTotalGrams > 0) {
        resolvedWeightKg = Number((itemWeightTotalGrams / 1000).toFixed(3));
      } else if (
        typeof consignor.defaultPackageWeightKg === "number" &&
        consignor.defaultPackageWeightKg > 0
      ) {
        resolvedWeightKg = Number(consignor.defaultPackageWeightKg);
      }
    }

    // Blue Dart strictly requires parcel weight in KG. Flag missing weights before export.
    if (courier === "Blue Dart") {
      if (!resolvedWeightKg || resolvedWeightKg <= 0) {
        missingFields.push("Weight (KG)");
      }
    }

    const isValid = missingFields.length === 0;

    manifestItems.push({
      orderId: o.id,
      orderNumber: o.orderNumber,
      orderDate: o.createdAt ? o.createdAt.slice(0, 10) : new Date().toISOString().slice(0, 10),
      customerName: recipientName,
      phone: phoneCheck.isValid ? phoneCheck.cleanPhone : rawPhone,
      shippingAddress: [addressLine, addr.addressLine2 || addr.line2].filter(Boolean).join(", "),
      city,
      state,
      postalCode,
      productSummary,
      totalQuantity: totalQty,
      paymentMethod: isCod ? "COD" : "Prepaid",
      orderValue: orderVal,
      isPrepaid: !isCod,
      isValid,
      missingFields,
      weightKg: resolvedWeightKg,
    });

    totalPackages += totalQty;
    totalValue += orderVal;
  }

  const manifestId = `MNF-${courier.toUpperCase().replace(/\s+/g, "")}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;

  const escapeCell = (val: any) => `"${String(val ?? "").replace(/"/g, '""')}"`;

  let csvHeaders: string[] = [];
  let csvRows: string[][] = [];

  if (courier === "Delhivery") {
    csvHeaders = [
      "Waybill",
      "Order Number",
      "Consignee Name",
      "Address Line 1",
      "City",
      "State",
      "Pincode",
      "Phone",
      "Payment Type",
      "COD Amount",
      "Declared Value",
      "Product Description",
      "Quantity",
    ];
    csvRows = manifestItems.map((item) => [
      "",
      item.orderNumber,
      item.customerName,
      item.shippingAddress,
      item.city,
      item.state,
      item.postalCode,
      item.phone,
      item.isPrepaid ? "Prepaid" : "COD",
      item.isPrepaid ? "0.00" : item.orderValue.toFixed(2),
      item.orderValue.toFixed(2),
      item.productSummary,
      String(item.totalQuantity),
    ]);
  } else if (courier === "Blue Dart") {
    csvHeaders = [
      "Order No",
      "Customer Name",
      "Address",
      "Pincode",
      "Destination City",
      "State",
      "Mobile",
      "Payment Mode",
      "Collectable Value",
      "Product Details",
      "Pieces",
      "Weight (KG)",
    ];
    csvRows = manifestItems.map((item) => [
      item.orderNumber,
      item.customerName,
      item.shippingAddress,
      item.postalCode,
      item.city,
      item.state,
      item.phone,
      item.isPrepaid ? "PREPAID" : "COD",
      item.isPrepaid ? "0.00" : item.orderValue.toFixed(2),
      item.productSummary,
      String(item.totalQuantity),
      item.weightKg && item.weightKg > 0 ? Number(item.weightKg).toFixed(2) : "",
    ]);
  }

  const csvContent = [
    csvHeaders.map(escapeCell).join(","),
    ...csvRows.map((r) => r.map(escapeCell).join(",")),
  ].join("\r\n");

  const manifest: CourierManifest = {
    manifestId,
    courier,
    generatedAt: new Date().toISOString(),
    generatedBy: operator,
    totalOrders: manifestItems.length,
    totalPackages,
    totalValue,
    items: manifestItems,
    consignor: getConsignorSettings(),
  };

  // Synchronize generated parcels into PostgreSQL shipments ledger
  for (const item of manifestItems) {
    if (item.isValid) {
      const shipRes = await fetchStoreApi("/admin/shipments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: item.orderId,
          courierProvider: courier,
          packageWeightKg: item.weightKg || 0.5,
          totalPackages: item.totalQuantity || 1,
          declaredValue: item.orderValue || 0,
          recipientAddress: {
            name: item.customerName,
            phone: item.phone,
            address: item.shippingAddress,
            city: item.city,
            state: item.state,
            postalCode: item.postalCode,
          },
          status: "MANIFESTED",
        }),
      });
      await parseStrictApiResponse(
        shipRes,
        `Failed to record shipment for order ${item.orderNumber}`,
      );
    }
  }

  return {
    success: true,
    manifest,
    csvContent,
  };
}

export async function getAdminShipments(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.courier && params.courier !== "all") query.set("courier", params.courier);
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  const res = await fetchStoreApi(`/admin/shipments${queryString}`);
  const data = await parseStrictApiResponse(res, "Failed to load shipments");
  return {
    ...data,
    shipments: Array.isArray(data.shipments) ? data.shipments : [],
    isLive: true,
  };
}

export async function createAdminShipment(payload: any): Promise<any> {
  const res = await fetchStoreApi("/admin/shipments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return await parseStrictApiResponse(res, "Failed to create shipment");
}

export async function updateAdminShipmentStatus(
  shipmentId: string,
  status: string,
  notes?: string,
): Promise<any> {
  const res = await fetchStoreApi(`/admin/shipments/${encodeURIComponent(shipmentId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, notes }),
  });
  return await parseStrictApiResponse(res, "Failed to update shipment status");
}

export async function getAdminStoreSettings(): Promise<any> {
  const res = await fetchStoreApi("/admin/settings");
  const data = await parseStrictApiResponse(res, "Failed to load store settings");
  const settings = data?.settings && typeof data.settings === "object" ? data.settings : {};

  if (settings.inventory_settings || settings.consignor_settings) {
    const store = getStore();
    if (
      settings.inventory_settings &&
      typeof settings.inventory_settings.lowStockThreshold === "number"
    ) {
      store.inventorySettings = {
        ...store.inventorySettings,
        ...settings.inventory_settings,
      };
    }
    if (settings.consignor_settings && typeof settings.consignor_settings === "object") {
      store.consignorSettings = {
        ...DEFAULT_CONSIGNOR_SETTINGS,
        ...settings.consignor_settings,
      };
    }
    saveStore(store);
  }

  return { success: true, settings, isLive: true };
}

export async function updateAdminSocialLinks(links: {
  linkedinUrl: string;
  instagramUrl: string;
}): Promise<{
  success: boolean;
  linkedinUrl: string;
  instagramUrl: string;
  message?: string;
}> {
  const res = await fetchStoreApi("/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      store_info: {
        linkedinUrl: links.linkedinUrl,
        instagramUrl: links.instagramUrl,
      },
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(data?.error || "Failed to save social media links.") as Error & {
      fieldErrors?: Record<string, string>;
    };
    if (data?.fieldErrors && typeof data.fieldErrors === "object") {
      err.fieldErrors = data.fieldErrors;
    }
    throw err;
  }
  const storeInfo = data?.settings?.store_info || {};
  return {
    success: true,
    linkedinUrl: typeof storeInfo.linkedinUrl === "string" ? storeInfo.linkedinUrl : "",
    instagramUrl: typeof storeInfo.instagramUrl === "string" ? storeInfo.instagramUrl : "",
    message: data?.message,
  };
}

function buildAnalyticsQueryString(params: Record<string, unknown> = {}): string {
  const query = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === null || val === "" || key === "timeoutMs") continue;
    query.set(key, String(val));
  }
  const qs = query.toString();
  return qs ? `?${qs}` : "";
}

function isPlainObj(v: unknown): v is Record<string, any> {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

const DEFAULT_ORDERS_ANALYTICS = {
  totalOrders: 0,
  activeOrders: 0,
  paidOrders: 0,
  pendingPaymentOrders: 0,
  deliveredOrders: 0,
  shippedOrders: 0,
  pendingOrders: 0,
  cancelledOrders: 0,
  refundedOrders: 0,
  grossRevenue: 0,
  netRevenue: 0,
  allOrdersAmount: 0,
  paidRevenue: 0,
  pendingRevenue: 0,
  cancelledAmount: 0,
  refundedOrderAmount: 0,
  averageOrderValue: 0,
  cancellationRate: 0,
};

const DEFAULT_PAYMENTS_ANALYTICS = {
  totalPayments: 0,
  paidPayments: 0,
  pendingPayments: 0,
  failedPayments: 0,
  refundedPayments: 0,
  capturedAmount: 0,
};

const DEFAULT_REFUNDS_ANALYTICS = {
  totalRefunds: 0,
  successfulRefunds: 0,
  pendingRefunds: 0,
  failedRefunds: 0,
  totalRefundedAmount: 0,
  pendingRefundAmount: 0,
  failedRefundAmount: 0,
};

const DEFAULT_CUSTOMERS_ANALYTICS = {
  totalRegisteredCustomers: 0,
  individualCustomers: 0,
  b2bCustomers: 0,
  activeCustomers: 0,
  newCustomersInRange: 0,
  orderingCustomersInRange: 0,
  repeatCustomersInRange: 0,
  topCustomers: [],
};

const DEFAULT_INVENTORY_ANALYTICS = {
  totalProducts: 0,
  totalVariants: 0,
  totalStockUnits: 0,
  totalInventoryValuation: 0,
  lowStockVariants: 0,
  outOfStockVariants: 0,
  categoryShare: [],
};

const DEFAULT_PAYMENT_BREAKDOWN = {
  prepaidOrders: 0,
  prepaidRevenue: 0,
  prepaidShare: 0,
  codOrders: 0,
  codRevenue: 0,
  codShare: 0,
  totalOrdersCount: 0,
  totalRevenue: 0,
};

const DEFAULT_PERIOD_SUMMARY = {
  daily: { orders: 0, revenue: 0 },
  weekly: { orders: 0, revenue: 0 },
  monthly: { orders: 0, revenue: 0 },
  yearly: { orders: 0, revenue: 0 },
};

export async function getAdminAnalyticsOverview(
  params: {
    preset?: string;
    startDate?: string;
    endDate?: string;
    timeoutMs?: number;
  } = {},
): Promise<any> {
  const qs = buildAnalyticsQueryString({
    preset: params.preset,
    startDate: params.startDate,
    endDate: params.endDate,
  });
  const res = await fetchStoreApi(`/admin/analytics/overview${qs}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to load analytics overview (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  return {
    success: true,
    currency: data.currency || "INR",
    dateRange: isPlainObj(data.dateRange)
      ? data.dateRange
      : { preset: params.preset || "all", startAt: null, endAt: null, label: "All Time" },
    orders: {
      ...DEFAULT_ORDERS_ANALYTICS,
      ...(isPlainObj(data.orders) ? data.orders : {}),
    },
    payments: {
      ...DEFAULT_PAYMENTS_ANALYTICS,
      ...(isPlainObj(data.payments) ? data.payments : {}),
    },
    refunds: {
      ...DEFAULT_REFUNDS_ANALYTICS,
      ...(isPlainObj(data.refunds) ? data.refunds : {}),
    },
    customers: {
      ...DEFAULT_CUSTOMERS_ANALYTICS,
      ...(isPlainObj(data.customers) ? data.customers : {}),
    },
    inventory: {
      ...DEFAULT_INVENTORY_ANALYTICS,
      ...(isPlainObj(data.inventory) ? data.inventory : {}),
    },
    paymentBreakdown: {
      ...DEFAULT_PAYMENT_BREAKDOWN,
      ...(isPlainObj(data.paymentBreakdown) ? data.paymentBreakdown : {}),
    },
    statusBreakdown: Array.isArray(data.statusBreakdown) ? data.statusBreakdown : [],
    periodSummary: isPlainObj(data.periodSummary) ? data.periodSummary : DEFAULT_PERIOD_SUMMARY,
  };
}

export async function getAdminAnalyticsSales(
  params: {
    preset?: string;
    startDate?: string;
    endDate?: string;
    granularity?: string;
    productSearch?: string;
    category?: string;
    sortBy?: string;
    sortOrder?: string;
    page?: number;
    limit?: number;
    timeoutMs?: number;
  } = {},
): Promise<any> {
  const qs = buildAnalyticsQueryString({
    preset: params.preset,
    startDate: params.startDate,
    endDate: params.endDate,
    granularity: params.granularity,
    productSearch: params.productSearch,
    category: params.category,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    page: params.page,
    limit: params.limit,
  });
  const res = await fetchStoreApi(`/admin/analytics/sales${qs}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to load sales analytics (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  return {
    success: true,
    currency: data.currency || "INR",
    dateRange: isPlainObj(data.dateRange)
      ? data.dateRange
      : { preset: params.preset || "all", startAt: null, endAt: null, label: "All Time" },
    granularity: data.granularity || params.granularity || "daily",
    kpis: {
      ...DEFAULT_ORDERS_ANALYTICS,
      ...(isPlainObj(data.kpis) ? data.kpis : {}),
    },
    periodSummary: isPlainObj(data.periodSummary) ? data.periodSummary : DEFAULT_PERIOD_SUMMARY,
    timeSeries: Array.isArray(data.timeSeries) ? data.timeSeries : [],
    paymentBreakdown: {
      ...DEFAULT_PAYMENT_BREAKDOWN,
      ...(isPlainObj(data.paymentBreakdown) ? data.paymentBreakdown : {}),
    },
    statusBreakdown: Array.isArray(data.statusBreakdown) ? data.statusBreakdown : [],
    refunds: {
      ...DEFAULT_REFUNDS_ANALYTICS,
      ...(isPlainObj(data.refunds) ? data.refunds : {}),
    },
    payments: {
      ...DEFAULT_PAYMENTS_ANALYTICS,
      ...(isPlainObj(data.payments) ? data.payments : {}),
    },
    customers: {
      ...DEFAULT_CUSTOMERS_ANALYTICS,
      ...(isPlainObj(data.customers) ? data.customers : {}),
    },
    categorySales: Array.isArray(data.categorySales) ? data.categorySales : [],
    topSelling: Array.isArray(data.topSelling) ? data.topSelling : [],
    leastSelling: Array.isArray(data.leastSelling) ? data.leastSelling : [],
    productSales: Array.isArray(data.productSales) ? data.productSales : [],
    productPagination: isPlainObj(data.productPagination)
      ? data.productPagination
      : {
          page: Number(params.page || 1),
          limit: Number(params.limit || 20),
          totalItems: Array.isArray(data.productSales) ? data.productSales.length : 0,
          totalPages: 1,
        },
    allProductSalesCount: Number(
      data.allProductSalesCount ??
        (Array.isArray(data.productSales) ? data.productSales.length : 0),
    ),
    totalCatalogRevenue: Number(data.totalCatalogRevenue ?? 0),
    totalUnitsSold: Number(data.totalUnitsSold ?? 0),
    categoriesList: Array.isArray(data.categoriesList) ? data.categoriesList : [],
  };
}

export async function getAdminAnalyticsProducts(
  params: {
    preset?: string;
    startDate?: string;
    endDate?: string;
    search?: string;
    category?: string;
    sortBy?: string;
    sortOrder?: string;
    page?: number;
    limit?: number;
    timeoutMs?: number;
  } = {},
): Promise<any> {
  const qs = buildAnalyticsQueryString({
    preset: params.preset,
    startDate: params.startDate,
    endDate: params.endDate,
    search: params.search,
    category: params.category,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    page: params.page,
    limit: params.limit,
  });
  const res = await fetchStoreApi(`/admin/analytics/products${qs}`, {
    timeoutMs: params.timeoutMs,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    const err = new Error(
      data?.error || `Failed to load product sales analytics (HTTP ${res.status}).`,
    ) as Error & { status?: number };
    err.status = res.status || 500;
    throw err;
  }
  return data;
}
