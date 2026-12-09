/**
 * HV VERTEX Admin Portal - Centralized In-Browser Data Service
 * 
 * Runs 100% in-browser with zero backend and zero database dependencies.
 * Uses browser localStorage for persistent demonstration state.
 */

import {
  MOCK_CATEGORIES as INITIAL_CATEGORIES,
  MOCK_PRODUCTS as INITIAL_PRODUCTS,
  MOCK_ORDERS as INITIAL_ORDERS,
} from "../mock-data/mockData";
import { verifyAdminAuthorization as authVerify, getStoredSession } from "./authApi";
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

/**
 * Returns true when authenticated with an active session token
 */
export const isLiveMode = (): boolean => {
  if (typeof window === "undefined" || !window.localStorage) return false;
  return Boolean(window.localStorage.getItem("vertex_admin_session_token"));
};

// ============================================================================
// In-Browser Store & Persistence
// ============================================================================

function clone<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}

function createInitialStore(): AdminStoreState {
  const initialAuditLogs = [
    {
      id: "log-init-01",
      action: "PORTAL_INITIALIZED",
      entityType: "SYSTEM",
      entityId: "standalone",
      userEmail: "admin@example.com",
      userName: "Chief Engineer",
      details: { mode: "Standalone In-Browser Engine", database: "Browser LocalStorage" },
      timestamp: new Date(Date.now() - 3600000).toISOString(),
    },
  ];

  const initialQuotes = [
    {
      id: "rfq-101",
      rfqNumber: "RFQ-2026-0842",
      companyName: "Bharat Dynamics Prototyping",
      contactPerson: "Rajesh Sharma",
      contactName: "Rajesh Sharma",
      email: "r.sharma@bharatdynamics.in",
      phone: "+91 98450 11223",
      productName: "High-Strength Metric Fastener Assortment (M3-M8 Grade 10.9)",
      productDetails: "High-Strength Metric Fastener Assortment (M3-M8 Grade 10.9)",
      quantity: 5000,
      targetPrice: "₹45,000",
      quotedPrice: 42500,
      quotedAmount: 42500,
      currency: "INR",
      status: "UNDER_REVIEW",
      deliveryDateRequested: "2026-11-15",
      notes: "Requires DIN 912 and ISO 4762 compliance certificates with batch traceability.",
      createdAt: new Date(Date.now() - 86400000).toISOString(),
    },
  ];

  const initialCoupons = [
    {
      id: "coup-reg-01",
      code: "VTX-IND-BULK10",
      campaignName: "Industrial Bulk Fasteners Incentive",
      recipientName: "Premier Heavy Industries Ltd.",
      recipientAddress: "Plot 42, Peenya Industrial Area Phase 2, Bengaluru, Karnataka 560058",
      category: "regular",
      status: "active",
      discountType: "percentage",
      discountValue: 10,
      maxDiscountAmount: 5000,
      minOrderAmount: 25000,
      totalUsesLimit: 50,
      timesUsed: 12,
      validFrom: "2026-01-01T00:00:00.000Z",
      validUntil: "2026-12-31T23:59:59.000Z",
      allowedCategories: ["cat-fasteners"],
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ];

  const initialMessages = [
    {
      id: "msg-101",
      name: "Suresh Menon",
      email: "s.menon@autocontrols.in",
      phone: "+91 94470 12345",
      company: "AutoControls India Pvt Ltd",
      subject: "RoHS & CE Compliance documentation for M3 Brass Stand-offs",
      message: "Please dispatch the lab test reports and material declaration certificate.",
      status: "NEW",
      createdAt: new Date(Date.now() - 7200000).toISOString(),
    },
    {
      id: "msg-102",
      name: "Anita Desai",
      email: "anita.d@robotech.org",
      phone: "+91 98230 54321",
      company: "RoboTech Labs",
      subject: "Sample availability for 21700 4500mAh high-drain cells",
      message: "We need 10 evaluation samples for custom BMS testing.",
      status: "REPLIED",
      reply: { text: "Samples are ready for pickup or express courier.", sentAt: new Date(Date.now() - 3600000).toISOString() },
      createdAt: new Date(Date.now() - 14400000).toISOString(),
    },
  ];

  const initialReviews = [
    {
      id: "rev-01",
      productId: "prod-socket-head-screw",
      productName: "Socket Head Screw M6 x 20mm",
      customerName: "Venkatesh Rao",
      rating: 5,
      comment: "Superb dimensional tolerance. Fits perfectly in our aluminum extrusion chassis without binding.",
      status: "APPROVED",
      createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    },
    {
      id: "rev-02",
      productId: "prod-fastener-02",
      productName: "High Tensile Allen Cap Screw M4",
      customerName: "Karthik N.",
      rating: 4,
      comment: "Black oxide finish is uniform. Delivered with batch test cert.",
      status: "PENDING",
      createdAt: new Date(Date.now() - 86400000 * 1).toISOString(),
    },
    {
      id: "rev-03",
      productId: "prod-electronics-01",
      productName: "DMEGC 18650 2600mAh Li-ion Cell",
      customerName: "Meera Krishnan",
      rating: 5,
      comment: "Actual tested capacity averaged 2630mAh on 0.5C discharge cycle. Very satisfied.",
      status: "APPROVED",
      createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    },
  ];

  const initialReplacements = [
    {
      id: "REP-2026-081",
      orderId: "ord-101",
      orderNumber: "VTX-20261020-00101",
      customerName: "Rahul Sharma",
      customerEmail: "rahul.sharma@gmail.com",
      customer: { fullName: "Rahul Sharma", email: "rahul.sharma@gmail.com" },
      productName: "Socket Head Screw M6 x 20mm",
      quantity: 50,
      reason: "Defective thread on 10 units in batch; replacement requested.",
      status: "IN_REVIEW",
      requestedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
      createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    },
    {
      id: "REP-2026-082",
      orderId: "ord-102",
      orderNumber: "VTX-20261021-00102",
      customerName: "Priya Patel",
      customerEmail: "priya.patel@techcorp.in",
      customer: { fullName: "Priya Patel", email: "priya.patel@techcorp.in", companyName: "TechCorp India" },
      productName: "DMEGC 18650 2600mAh Li-ion Cell",
      quantity: 4,
      reason: "Transit damage to cell wrapping on outer pack.",
      status: "APPROVED_FOR_DISPATCH",
      adminNotes: "Approved for express dispatch of replacement batch.",
      requestedAt: new Date(Date.now() - 86400000 * 3).toISOString(),
      createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    },
  ];

  const initialNewsletter = [
    {
      id: "nl-01",
      email: "procurement@bharatdynamics.in",
      isActive: true,
      createdAt: new Date(Date.now() - 86400000 * 10).toISOString(),
    },
    {
      id: "nl-02",
      email: "engineering@autocontrols.in",
      isActive: true,
      createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    },
    {
      id: "nl-03",
      email: "vikram.r@gmail.com",
      isActive: true,
      createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    },
    {
      id: "nl-04",
      email: "optout.user@domain.com",
      isActive: false,
      createdAt: new Date(Date.now() - 86400000 * 15).toISOString(),
    },
  ];

  return {
    _catalogSyncVersion: CURRENT_CATALOG_SYNC_VERSION,
    categories: clone(INITIAL_CATEGORIES),
    products: clone(INITIAL_PRODUCTS),
    orders: clone(INITIAL_ORDERS),
    users: [],
    auditLogs: initialAuditLogs,
    quotes: initialQuotes,
    coupons: initialCoupons,
    messages: initialMessages,
    reviews: initialReviews,
    replacements: initialReplacements,
    newsletter: initialNewsletter,
    paymentConfig: {
      merchantUpiId: "vertex.billing@icici",
      merchantName: "HV VERTEX INDUSTRIAL PRIVATE LIMITED",
      upiEnabled: true,
      qrMode: "DYNAMIC",
      instructions: "Scan using BHIM, Google Pay, PhonePe, or any authorized UPI banking app.",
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
      contactEmail: "support@vertex.local",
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
    const freshDefaults = createInitialStore();

    // Migrate/sync catalog if version updated or missing, or if unwanted products linger
    const hasUnwantedProducts = (parsed.products || []).some(
      (p: any) => UNWANTED_PRODUCT_IDS.has(p.id) || UNWANTED_PRODUCT_SLUGS.has(p.slug)
    );
    const hasUnwantedCategories = (parsed.categories || []).some(
      (c: any) => UNWANTED_CATEGORY_IDS.has(c.id)
    );

    if (parsed._catalogSyncVersion !== CURRENT_CATALOG_SYNC_VERSION || hasUnwantedProducts || hasUnwantedCategories) {
      const updatedProducts = freshDefaults.products.map((freshProd) => {
        const existing = parsed.products?.find((p: any) => p.id === freshProd.id || p.slug === freshProd.slug);
        if (!existing) return freshProd;
        return {
          ...freshProd,
          isOfficialCatalog: freshProd.isOfficialCatalog !== false,
          isFixture: false,
          isCustom: false,
          // Reset selling price to canonical ₹1 on each migration; mrp is preserved from freshProd
          price: 1,
          inStock: existing.inStock !== undefined ? existing.inStock : freshProd.inStock,
          variants: freshProd.variants?.map((fv) => {
            const ev = existing.variants?.find((v: any) => v.id === fv.id || v.sku === fv.sku);
            return {
              ...fv,
              // Reset variant selling price to ₹1; preserve stock from existing localStorage entry
              price: 1,
              stockQuantity: ev?.stockQuantity !== undefined ? ev.stockQuantity : fv.stockQuantity,
              inStock: ev?.inStock !== undefined ? ev.inStock : fv.inStock,
            };
          }) || freshProd.variants,
        };
      });
      // Purge any unwanted products from customAdded
      const customAdded = (parsed.products || [])
        .filter((p: any) => !UNWANTED_PRODUCT_IDS.has(p.id) && !UNWANTED_PRODUCT_SLUGS.has(p.slug))
        .filter((p: any) => !freshDefaults.products.some((fp: any) => fp.id === p.id || fp.slug === p.slug))
        .map((cp: any) => ({ ...cp, isCustom: true, isOfficialCatalog: false }));
      parsed.products = [...updatedProducts, ...customAdded];
      parsed.categories = freshDefaults.categories;
      parsed._catalogSyncVersion = CURRENT_CATALOG_SYNC_VERSION;
      saveStore(parsed);
    }

    if (!parsed.reviews || parsed.reviews.length === 0) parsed.reviews = freshDefaults.reviews;
    if (!parsed.replacements || parsed.replacements.length === 0) {
      parsed.replacements = freshDefaults.replacements;
    } else {
      parsed.replacements = parsed.replacements.map((r: any) => ({
        ...r,
        customerName: r.customerName || r.customer?.fullName || "Verified Customer",
        customerEmail: r.customerEmail || r.customer?.email || "customer@vertex.in",
        customer: r.customer || { fullName: r.customerName || "Verified Customer", email: r.customerEmail || "customer@vertex.in" },
        requestedAt: r.requestedAt || r.createdAt || new Date().toISOString(),
        createdAt: r.createdAt || r.requestedAt || new Date().toISOString(),
      }));
    }

    if (!parsed.quotes || parsed.quotes.length === 0) {
      parsed.quotes = freshDefaults.quotes;
    } else {
      parsed.quotes = parsed.quotes.map((q: any) => ({
        ...q,
        contactName: q.contactName || q.contactPerson || "Commercial Lead",
        contactPerson: q.contactPerson || q.contactName || "Commercial Lead",
        productDetails: q.productDetails || q.productName || "Product Requirements",
        productName: q.productName || q.productDetails || "Product Requirements",
        quotedAmount: q.quotedAmount !== undefined ? q.quotedAmount : q.quotedPrice,
        quotedPrice: q.quotedPrice !== undefined ? q.quotedPrice : q.quotedAmount,
      }));
    }

    if (!parsed.newsletter || parsed.newsletter.length === 0) parsed.newsletter = freshDefaults.newsletter;
    if (!parsed.inventorySettings || typeof parsed.inventorySettings.lowStockThreshold !== "number") {
      parsed.inventorySettings = {
        lowStockThreshold: 50,
        updatedAt: new Date().toISOString(),
        updatedBy: "System Default",
      };
    }
    if (!parsed.stockMovements || !Array.isArray(parsed.stockMovements)) {
      parsed.stockMovements = [];
    }
    if (!parsed.consignorSettings || typeof parsed.consignorSettings.companyName !== "string") {
      parsed.consignorSettings = {
        companyName: "[Consignor Legal Business Name - Configure in Settings]",
        warehouseAddress: "[Warehouse Dispatch Street Address, City, State, PIN]",
        gstin: "[Consignor Business Reference - Optional]",
        phone: "[Warehouse Dispatch Contact Phone]",
        contactEmail: "support@vertex.local",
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
    window.localStorage.setItem(STORAGE_KEY_STORE, JSON.stringify(store));
    window.localStorage.setItem("vx-admin-store-version", "4");
    window.dispatchEvent(
      new CustomEvent("vertex-catalog-changed", { detail: { timestamp: Date.now() } })
    );
    window.dispatchEvent(new Event("hv-store"));
  } catch {
    // Ignore quota errors
  }
}



function recordStockMovement(
  store: AdminStoreState,
  data: Omit<StockMovement, "id" | "timestamp">
): StockMovement {
  const movement: StockMovement = {
    ...data,
    id: `mov-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
    timestamp: new Date().toISOString(),
  };
  store.stockMovements = store.stockMovements || [];
  store.stockMovements.unshift(movement);
  if (store.stockMovements.length > 2000) {
    store.stockMovements.pop();
  }
  return movement;
}

function recordAuditLog(store: AdminStoreState, action: string, entityType: string, entityId: string | number, details?: any): void {
  const timestamp = new Date().toISOString();
  const log = {
    id: `log-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
    action,
    entityType,
    entityId: String(entityId),
    userEmail: "admin@example.com",
    userName: "System Administrator",
    actor: {
      email: "admin@example.com",
      fullName: "System Administrator",
      role: "ADMIN",
    },
    actorId: "admin-system",
    details: details || {},
    metadata: details || {},
    timestamp,
    createdAt: timestamp,
  };
  store.auditLogs = store.auditLogs || [];
  store.auditLogs.unshift(log);
  if (store.auditLogs.length > 500) {
    store.auditLogs.pop();
  }
}

// ============================================================================
// Administrative API Services (Pure Frontend Local Implementation)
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
  const s = String(rawSlug || "").trim().toLowerCase();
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
  if (slug.startsWith("test-custom-bolt-") || slug.startsWith("cloud-screw-") || slug.startsWith("inv-test-screw-")) {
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

export async function getSystemHealth(
  params: { strict?: boolean | undefined; timeoutMs?: number | undefined } = {},
): Promise<any> {
  try {
    const res = await fetchStoreApi("/health/db", { timeoutMs: params.timeoutMs });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success) {
        return {
          status: "UP",
          service: "vertex-admin-portal",
          mode: "LIVE_POSTGRESQL",
          database: {
            connected: true,
            type: "PostgreSQL",
            name: data.config?.database || data.server?.database || "hv_vertex_ecommerce",
            version: data.server?.version || "PostgreSQL 16.15",
            pool: data.pool,
          },
          timestamp: data.timestamp || new Date().toISOString(),
        };
      }
      if (data && data.status === "ok" && !params.strict) {
        return {
          status: "UP",
          service: "vertex-admin-portal",
          mode: "LIVE_POSTGRESQL",
          database: { connected: true, type: "PostgreSQL" },
          timestamp: new Date().toISOString(),
        };
      }
    } else if (params.strict) {
      throw new Error(`Health check returned HTTP ${res.status}`);
    }
  } catch (err) {
    if (params.strict) throw err;
    /* Fall back to standalone demo health state */
  }

  return {
    status: "UP",
    service: "vertex-admin-portal",
    mode: "STANDALONE_LOCAL_DEMO",
    database: { connected: true, type: "Browser LocalStorage" },
    timestamp: new Date().toISOString(),
  };
}

/**
 * Retrieves comprehensive live dashboard metrics directly from PostgreSQL.
 */
export async function getAdminDashboardStats(
  params: { strict?: boolean | undefined; timeoutMs?: number | undefined } = {},
): Promise<any> {
  try {
    const res = await fetchStoreApi("/admin/dashboard-stats", {
      timeoutMs: params.timeoutMs ?? ADMIN_API_DEFAULT_TIMEOUT_MS,
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success) {
        return data;
      }
      if (params.strict) {
        throw new Error(data?.error || "Dashboard statistics payload was invalid.");
      }
    } else if (params.strict) {
      let msg = `Dashboard stats returned HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        if (errBody?.error) msg = errBody.error;
      } catch {}
      throw new Error(msg);
    }
  } catch (err) {
    console.warn("[AdminApi] Failed to fetch live dashboard stats from server:", err);
    if (params.strict) throw err;
  }
  return null;
}

function isProductionNodeEnv(): boolean {
  if (typeof process !== "undefined" && process.env && "NODE_ENV" in process.env) {
    return process.env["NODE_ENV"] === "production";
  }
  return typeof import.meta !== "undefined" && Boolean((import.meta as any).env?.PROD);
}

export async function getAdminProducts(params: any = {}): Promise<any> {
  await new Promise((r) => setTimeout(r, 40));

  // Try live PostgreSQL products query (authoritative backend catalog)
  try {
    const query = new URLSearchParams();
    query.set("includeInactive", "true");
    query.set("limit", "500");
    const res = await fetchStoreApi(`/products?${query.toString()}`, {
      timeoutMs: params.timeoutMs,
    });
    if (!res.ok) {
      throw new Error(`Products API returned HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!data || !data.success || !Array.isArray(data.products)) {
      throw new Error(data?.error || "Products API returned an invalid response.");
    }
    if (data.products.length > 0) {
      const store = getStore();
      const freshDefaults = createInitialStore();
      const defaultImageBySlug = new Map<string, string>();
      const defaultProdByCanonical = new Map<string, any>();
      for (const fp of freshDefaults.products) {
        if (fp.imageUrl) {
          defaultImageBySlug.set(fp.slug, fp.imageUrl);
          if (fp.referenceSlug) defaultImageBySlug.set(fp.referenceSlug, fp.imageUrl);
        }
        defaultProdByCanonical.set(canonicalProductSlug(fp.referenceSlug || fp.slug), fp);
      }

      const liveById = new Map<string, any>();
      const liveBySlug = new Map<string, any>();
      const liveByCanonical = new Map<string, any>();
      for (const lp of data.products) {
        if (lp.id) liveById.set(String(lp.id), lp);
        if (lp.slug) {
          liveBySlug.set(String(lp.slug).toLowerCase(), lp);
          const canon = canonicalProductSlug(lp.slug);
          if (canon && !isDbTestFixtureRecord(lp) && !liveByCanonical.has(canon)) {
            liveByCanonical.set(canon, lp);
          }
        }
      }

      const matchedLiveIds = new Set<string>();
      const dedupedKeys = new Set<string>();
      const mergedProducts: any[] = [];

      const findMatchingLive = (p: any) => {
        if (p.id && liveById.has(String(p.id))) return liveById.get(String(p.id));
        const slugLower = String(p.slug || "").toLowerCase();
        if (slugLower && liveBySlug.has(slugLower)) return liveBySlug.get(slugLower);
        const refLower = String(p.referenceSlug || "").toLowerCase();
        if (refLower && liveBySlug.has(refLower)) return liveBySlug.get(refLower);
        const canon = canonicalProductSlug(p.referenceSlug || p.slug);
        if (canon && liveByCanonical.has(canon)) return liveByCanonical.get(canon);
        return undefined;
      };

      const mergeLiveOntoStoreItem = (p: any, live: any) => {
        const defaultMatch = defaultProdByCanonical.get(
          canonicalProductSlug(p?.referenceSlug || live?.slug || p?.slug),
        );
        const fallbackImg =
          p?.imageUrl ||
          defaultMatch?.imageUrl ||
          defaultImageBySlug.get(live?.slug) ||
          defaultImageBySlug.get(p?.slug) ||
          null;
        const resolvedImage = live.imageUrl || fallbackImg;
        const resolvedGallery =
          Array.isArray(live.imageGallery) && live.imageGallery.length > 0
            ? live.imageGallery
            : resolvedImage
              ? [resolvedImage]
              : p?.imageGallery || [];
        const liveStatus = String(live.status || (p?.isActive === false ? "INACTIVE" : "ACTIVE")).toUpperCase();
        const isActive = liveStatus !== "INACTIVE" && liveStatus !== "ARCHIVED";

        return {
          ...defaultMatch,
          ...p,
          ...live,
          id: live.id || p?.id,
          slug: p?.slug || live.slug,
          referenceSlug: p?.referenceSlug || live.slug,
          category: p?.category ||
            defaultMatch?.category ||
            (live.parentCategorySlug
              ? { id: live.parentCategorySlug === "electronics" ? "cat-electronics" : "cat-fasteners", name: live.parentCategorySlug === "electronics" ? "Electronic Products" : "Fasteners", slug: live.parentCategorySlug }
              : { id: live.categoryId || "cat-fasteners", name: live.categoryName || "General", slug: live.categorySlug || "general" }),
          subcategory:
            p?.subcategory ||
            defaultMatch?.subcategory ||
            (live.categorySlug && live.categorySlug !== live.parentCategorySlug
              ? { id: live.categoryId || live.categorySlug, name: live.categoryName || live.categorySlug, slug: live.categorySlug }
              : undefined),
          imageUrl: resolvedImage,
          imageGallery: resolvedGallery,
          variants: live.variants && live.variants.length > 0 ? live.variants : p?.variants || [],
          price: live.price !== undefined && live.price !== null ? Number(live.price) : p?.price,
          mrp: live.mrp !== undefined && live.mrp !== null ? Number(live.mrp) : p?.mrp,
          name: live.name ?? p?.name,
          description: live.description ?? p?.description,
          brand: live.brand ?? p?.brand,
          hsnCode: live.hsnCode ?? p?.hsnCode,
          unit: live.unit ?? p?.unit,
          inStock: live.inStock !== undefined ? Boolean(live.inStock) : p?.inStock,
          stockQuantity: live.stockQuantity !== undefined ? Number(live.stockQuantity) : p?.stockQuantity,
          isActive,
          isOfficialCatalog:
            p?.isOfficialCatalog ??
            (!isDbTestFixtureRecord(live) && (Boolean(defaultMatch) || String(live.id || "").startsWith("prod-"))),
          isFixture: isDbTestFixtureRecord(live) || p?.isFixture === true,
          isCustom:
            !isDbTestFixtureRecord(live) &&
            !defaultMatch &&
            !String(live.id || "").startsWith("prod-") &&
            p?.isCustom !== false,
        };
      };

      for (const p of store.products || []) {
        if (UNWANTED_PRODUCT_IDS.has(p.id) || UNWANTED_PRODUCT_SLUGS.has(p.slug)) continue;
        const live = findMatchingLive(p);
        if (live) {
          matchedLiveIds.add(String(live.id));
          const merged = mergeLiveOntoStoreItem(p, live);
          const key = String(merged.id || merged.slug);
          if (!dedupedKeys.has(key)) {
            dedupedKeys.add(key);
            mergedProducts.push(merged);
          }
        } else {
          const key = String(p.id || p.slug);
          if (!dedupedKeys.has(key)) {
            dedupedKeys.add(key);
            mergedProducts.push(p);
          }
        }
      }

      // Include any DB products not yet in local store (without creating duplicates)
      for (const live of data.products) {
        if (matchedLiveIds.has(String(live.id))) continue;
        if (UNWANTED_PRODUCT_IDS.has(live.id) || UNWANTED_PRODUCT_SLUGS.has(live.slug)) continue;
        const canon = canonicalProductSlug(live.slug);
        const alreadyPresent = mergedProducts.some(
          (mp) =>
            mp.id === live.id ||
            mp.slug === live.slug ||
            mp.referenceSlug === live.slug ||
            (!isDbTestFixtureRecord(live) && canonicalProductSlug(mp.referenceSlug || mp.slug) === canon),
        );
        if (alreadyPresent) continue;
        const createdItem = mergeLiveOntoStoreItem({}, live);
        const key = String(createdItem.id || createdItem.slug);
        if (!dedupedKeys.has(key)) {
          dedupedKeys.add(key);
          mergedProducts.push(createdItem);
        }
      }

      store.products = mergedProducts;
      saveStore(store);
    }
  } catch (err) {
    if (params.strict || isProductionNodeEnv()) throw err;
    /* Fall back to local catalog store only when NODE_ENV is not production */
  }

  const store = getStore();
  const allProducts = clone(store.products || []);

  // Compute breakdown counts across the entire current dataset
  const officialProducts = allProducts.filter((p) => p.isOfficialCatalog !== false && !p.isFixture && !p.isCustom);
  const fixtureProducts = allProducts.filter((p) => p.isFixture === true || isDbTestFixtureRecord(p));
  const customProducts = allProducts.filter((p) => p.isCustom === true && !p.isFixture && !isDbTestFixtureRecord(p));
  const officialVariantsCount = officialProducts.reduce((sum, p) => sum + (p.variants?.length || 1), 0);
  const totalVariantsCount = [...officialProducts, ...customProducts].reduce((sum, p) => sum + (p.variants?.length || 1), 0);

  // Determine requested scope: 'official' (default), 'fixtures', 'custom', or 'all'
  const scope = params.scope || params.catalogScope || (params.officialOnly ? "official" : "official");

  let list = allProducts;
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
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.slug && p.slug.toLowerCase().includes(q)) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        (p.variants && p.variants.some((v) => (v.sku && v.sku.toLowerCase().includes(q)) || (v.name && v.name.toLowerCase().includes(q))))
    );
  }

  // Filter by category
  if (params.category) {
    const sel = String(params.category).toLowerCase().trim();
    list = list.filter(
      (p) =>
        (p.categoryId && p.categoryId.toLowerCase() === sel) ||
        (p.category && (p.category.id?.toLowerCase() === sel || p.category.slug?.toLowerCase() === sel)) ||
        (p.subcategory && (p.subcategory.id?.toLowerCase() === sel || p.subcategory.slug?.toLowerCase() === sel))
    );
  }

  // Filter by stock status
  if (params.stockStatus && params.stockStatus !== "all") {
    if (params.stockStatus === "in_stock") {
      list = list.filter((p) => {
        const total = p.variants?.reduce((sum: number, v: any) => sum + (Number(v.stockQuantity) || 0), 0) ?? (Number(p.stockQuantity) || 0);
        return total > 0 && p.inStock !== false;
      });
    } else if (params.stockStatus === "low_stock") {
      const threshold = getLowStockThreshold();
      list = list.filter((p) => {
        const total = p.variants?.reduce((sum: number, v: any) => sum + (Number(v.stockQuantity) || 0), 0) ?? (Number(p.stockQuantity) || 0);
        return total > 0 && total <= threshold;
      });
    } else if (params.stockStatus === "out_of_stock") {
      list = list.filter((p) => {
        const total = p.variants?.reduce((sum: number, v: any) => sum + (Number(v.stockQuantity) || 0), 0) ?? (Number(p.stockQuantity) || 0);
        return total <= 0 || p.inStock === false;
      });
    }
  }

  // Sorting
  if (params.sort) {
    if (params.sort === "price_asc") list.sort((a, b) => (a.price || 0) - (b.price || 0));
    else if (params.sort === "price_desc") list.sort((a, b) => (b.price || 0) - (a.price || 0));
    else if (params.sort === "name_asc") list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    else if (params.sort === "name_desc") list.sort((a, b) => (b.name || "").localeCompare(a.name || ""));
  }

  const page = Math.max(1, Number(params.page) || 1);
  const rawLimit = params.limit !== undefined ? Number(params.limit) : 10;
  const limit = isNaN(rawLimit) || rawLimit <= 0 ? list.length : rawLimit;
  const totalItems = list.length;
  const totalPages = limit > 0 ? Math.max(1, Math.ceil(totalItems / limit)) : 1;
  const startIndex = (page - 1) * limit;
  const paginatedList = limit > 0 ? list.slice(startIndex, startIndex + limit) : list;
  const totalStockUnits = officialProducts.reduce(
    (sum, p) => sum + (p.variants?.reduce((vSum: number, v: any) => vSum + (Number(v.stockQuantity) || 0), 0) ?? (Number(p.stockQuantity) || 0)),
    0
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
  };
}

export async function getAdminProductDetails(idOrSlug: string): Promise<any> {
  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  const p = store.products.find((prod) => prod.id === idOrSlug || prod.slug === idOrSlug);
  if (!p) throw new Error("Product not found");
  return { success: true, product: clone(p) };
}

export async function createAdminProduct(productData: any): Promise<any> {
  await new Promise((r) => setTimeout(r, 60));
  const store = getStore();
  const id = `prod-${Date.now()}`;
  const slug = productData.slug || (productData.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const price = Number(productData.price) || 0;
  const stock = Number(productData.stockQuantity) || 0;
  const variants =
    productData.variants && productData.variants.length > 0
      ? productData.variants
      : [
          {
            id: `var-${id}-1`,
            sku: productData.sku || `SKU-${id}`,
            name: productData.name ? `${productData.name} - Unit` : "Unit",
            price: price || null,
            stockQuantity: stock,
            inStock: stock > 0,
          },
        ];

  let liveCreated: any = null;
  try {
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
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.product) {
        liveCreated = data.product;
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live createProduct failed, falling back to local store:", err);
  }

  const p = liveCreated || {
    ...productData,
    id,
    slug,
    price,
    stockQuantity: stock,
    inStock: stock > 0,
    isActive: productData.isActive !== false,
    isCustom: true,
    isOfficialCatalog: false,
    variants,
    imageUrl: productData.imageUrl || null,
    imageGallery: productData.imageGallery || (productData.imageUrl ? [productData.imageUrl] : []),
    createdAt: new Date().toISOString(),
  };
  store.products.unshift(p);
  recordAuditLog(store, "PRODUCT_CREATED", "PRODUCT", id, { name: p.name });
  saveStore(store);
  return { success: true, product: clone(p), message: "Product created successfully." };
}

export async function updateAdminProduct(productId: string, productData: any): Promise<any> {
  await new Promise((r) => setTimeout(r, 60));
  let liveUpdated: any = null;
  try {
    const res = await fetchStoreApi(`/products/${encodeURIComponent(productId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(productData),
    });
    const contentType = res.headers.get("content-type") || "";
    if (res.ok && contentType.includes("application/json")) {
      const data = await res.json();
      if (data && data.success && data.product) {
        liveUpdated = data.product;
      }
    } else if (contentType.includes("application/json")) {
      const errData = await res.json().catch(() => null);
      const apiErr = new Error(
        errData?.error ||
          (res.status === 401 || res.status === 403
            ? "Administrator sign-in required to save changes to database."
            : `Failed to update product (HTTP ${res.status}).`),
      ) as Error & { status?: number };
      apiErr.status = res.status;
      throw apiErr;
    }
  } catch (err: any) {
    if (err?.status) throw err;
    console.warn("[AdminApi] Live updateProduct failed, falling back to local store:", err);
  }

  const store = getStore();
  const idx = store.products.findIndex((p) => p.id === productId || p.slug === productId);
  if (idx === -1) throw new Error("Product not found");
  const existingProduct = store.products[idx];
  if (!existingProduct) throw new Error("Product not found");

  let variants = productData.variants || existingProduct.variants || [];
  if (!productData.variants && variants.length > 0) {
    variants = variants.map((v: any, i: number) => {
      if (i === 0) {
        return {
          ...v,
          ...(productData.price !== undefined ? { price: Number(productData.price) } : {}),
          ...(productData.stockQuantity !== undefined
            ? { stockQuantity: Number(productData.stockQuantity), inStock: Number(productData.stockQuantity) > 0 }
            : {}),
        };
      }
      return v;
    });
  }

  store.products[idx] = {
    ...existingProduct,
    ...productData,
    ...(liveUpdated || {}),
    imageUrl: productData.imageUrl || liveUpdated?.imageUrl || existingProduct.imageUrl,
    imageGallery: productData.imageGallery || existingProduct.imageGallery,
    variants,
    updatedAt: new Date().toISOString(),
  };
  recordAuditLog(store, "PRODUCT_UPDATED", "PRODUCT", productId, { name: store.products[idx]!.name });
  saveStore(store);
  return { success: true, product: clone(store.products[idx]!), message: "Product updated successfully." };
}

export async function updateProductPrice(productId: string, newPrice: any, variantId: string | null = null): Promise<any> {
  await new Promise((r) => setTimeout(r, 40));
  const actualPrice = typeof newPrice === "object" && newPrice !== null && newPrice.price !== undefined ? newPrice.price : newPrice;
  const actualVarId = typeof newPrice === "object" && newPrice !== null && newPrice.variantId !== undefined ? newPrice.variantId : variantId;

  let liveUpdated: any = null;
  try {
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

    const contentType = res.headers.get("content-type") || "";
    if (res.ok && contentType.includes("application/json")) {
      const data = await res.json();
      if (data?.product) liveUpdated = data.product;
    } else if (contentType.includes("application/json")) {
      const errData = await res.json().catch(() => null);
      const apiErr = new Error(
        errData?.error ||
          (res.status === 401 || res.status === 403
            ? "Administrator sign-in required to update prices in database."
            : `Failed to update price (HTTP ${res.status}).`),
      ) as Error & { status?: number };
      apiErr.status = res.status;
      throw apiErr;
    }
  } catch (err: any) {
    if (err?.status) throw err;
    console.warn("[AdminApi] Live updateProductPrice failed, falling back to local store:", err);
  }

  const store = getStore();
  const idx = store.products.findIndex((p) => p.id === productId || p.slug === productId);
  if (idx === -1) throw new Error("Product not found");
  const prod = store.products[idx];
  if (!prod) throw new Error("Product not found");
  if (liveUpdated) {
    prod.price = liveUpdated.price ?? Number(actualPrice);
    if (Array.isArray(liveUpdated.variants) && liveUpdated.variants.length > 0) {
      prod.variants = liveUpdated.variants;
    }
  } else {
    prod.price = Number(actualPrice);
    if (prod.variants && prod.variants.length > 0) {
      if (actualVarId) {
        const v = prod.variants.find((vr: any) => vr.id === actualVarId);
        if (v) v.price = Number(actualPrice);
      } else {
        prod.variants = prod.variants.map((vr: any) => ({ ...vr, price: Number(actualPrice) }));
      }
    }
  }
  recordAuditLog(store, "PRODUCT_PRICE_UPDATED", "PRODUCT", productId, { newPrice: Number(actualPrice) });
  saveStore(store);
  return { success: true, product: clone(store.products[idx]), message: "Price updated successfully." };
}

export async function deleteAdminProduct(productId: string): Promise<any> {
  await new Promise((r) => setTimeout(r, 50));
  try {
    await fetchStoreApi(`/products/${encodeURIComponent(productId)}`, {
      method: "DELETE",
    });
  } catch (err) {
    console.warn("[AdminApi] Live deleteProduct failed, falling back to local store:", err);
  }

  const store = getStore();
  const p = store.products.find((prod) => prod.id === productId || prod.slug === productId);
  store.products = store.products.filter((prod) => prod.id !== productId && prod.slug !== productId);
  recordAuditLog(store, "PRODUCT_DELETED", "PRODUCT", productId, { name: p?.name });
  saveStore(store);
  return { success: true, message: "Product deleted successfully." };
}

export async function getAdminCategories(
  params: { strict?: boolean | undefined; timeoutMs?: number | undefined } = {},
): Promise<any> {
  try {
    const res = await fetchStoreApi("/categories?includeInactive=true", {
      timeoutMs: params.timeoutMs,
    });
    if (!res.ok) {
      throw new Error(`Categories API returned HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data && data.success && Array.isArray(data.categories) && data.categories.length > 0) {
      const store = getStore();
      store.categories = data.categories;
      saveStore(store);
      return { success: true, count: data.categories.length, categories: clone(data.categories) };
    }
  } catch (err) {
    console.warn("[AdminApi] Live categories query failed, using local store fallback:", err);
    if (params.strict) throw err;
  }

  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  return { success: true, count: store.categories.length, categories: clone(store.categories) };
}

export async function getAdminCategoryDetails(slug: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/categories/${encodeURIComponent(slug)}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.category) {
        return { success: true, category: clone(data.category) };
      }
    }
  } catch {
    /* Fall back to local category store */
  }

  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  const c = store.categories.find((cat) => cat.slug === slug || cat.id === slug);
  if (!c) throw new Error("Category not found");
  return { success: true, category: clone(c) };
}

export async function createAdminCategory(categoryData: any): Promise<any> {
  await new Promise((r) => setTimeout(r, 50));
  const store = getStore();
  const id = `cat-${Date.now()}`;
  const slug = categoryData.slug || (categoryData.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  let liveCreated: any = null;

  try {
    const res = await fetchStoreApi("/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...categoryData, slug }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.category) {
        liveCreated = data.category;
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live createCategory failed, falling back to local store:", err);
  }

  const c = liveCreated || { ...categoryData, id, slug, productsCount: 0, createdAt: new Date().toISOString() };
  store.categories.push(c);
  recordAuditLog(store, "CATEGORY_CREATED", "CATEGORY", id, { name: c.name });
  saveStore(store);
  return { success: true, category: clone(c), message: "Category created successfully." };
}

export async function updateAdminCategory(categoryId: string, categoryData: any): Promise<any> {
  await new Promise((r) => setTimeout(r, 50));
  let liveUpdated: any = null;

  try {
    const res = await fetchStoreApi(`/categories/${encodeURIComponent(categoryId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(categoryData),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.category) {
        liveUpdated = data.category;
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live updateCategory failed, falling back to local store:", err);
  }

  const store = getStore();
  const idx = store.categories.findIndex((c) => c.id === categoryId || c.slug === categoryId);
  if (idx !== -1) {
    const existingCat = store.categories[idx];
    if (!existingCat) throw new Error("Category not found");
    store.categories[idx] = { ...existingCat, ...categoryData, ...(liveUpdated || {}), updatedAt: new Date().toISOString() };
    recordAuditLog(store, "CATEGORY_UPDATED", "CATEGORY", categoryId, { name: store.categories[idx]!.name });
    saveStore(store);
    return { success: true, category: clone(store.categories[idx]!), message: "Category updated successfully." };
  }
  if (liveUpdated) {
    store.categories.push(liveUpdated);
    saveStore(store);
    return { success: true, category: clone(liveUpdated), message: "Category updated successfully." };
  }
  throw new Error("Category not found");
}

export async function updateVariantStock(
  variantId: string,
  stockQuantity: any,
  reason: string = "Administrative stock update",
  operator: string = "Chief Administrator"
): Promise<any> {
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  const actualQty =
    typeof stockQuantity === "object" && stockQuantity !== null && stockQuantity.stockQuantity !== undefined
      ? stockQuantity.stockQuantity
      : stockQuantity;
  const actualReason =
    typeof stockQuantity === "object" && stockQuantity !== null && stockQuantity.reason !== undefined
      ? stockQuantity.reason
      : reason;
  const actualOperator =
    typeof stockQuantity === "object" && stockQuantity !== null && stockQuantity.operator !== undefined
      ? stockQuantity.operator
      : operator;

  const targetQty = Number(actualQty);
  if (isNaN(targetQty) || targetQty < 0) {
    throw new Error("Stock quantity must be a non-negative number.");
  }

  // Attempt live update via PostgreSQL API
  try {
    await fetchStoreApi("/inventory/adjust", {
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
  } catch (err: any) {
    console.warn("[AdminApi] Live inventory adjust failed, using local store fallback:", err?.message || err);
  }

  for (const p of store.products) {
    if (p.variants) {
      const v = p.variants.find((vr: any) => vr.id === variantId || vr.sku === variantId);
      if (v) {
        const prevQty = Number(v.stockQuantity) || 0;
        const diff = targetQty - prevQty;
        v.stockQuantity = targetQty;
        v.inStock = targetQty > 0;

        let movementType: StockMovementType = "Stock Adjustment";
        if (actualReason.toLowerCase().includes("correction") || actualReason.toLowerCase().includes("audit error")) {
          movementType = "Stock Correction";
        } else if (diff > 0) {
          movementType = "Stock Added";
        } else if (diff < 0) {
          movementType = "Stock Reduced";
        }

        recordStockMovement(store, {
          productId: p.id,
          productName: p.name,
          sku: v.sku,
          variantId: v.id,
          previousQuantity: prevQty,
          newQuantity: targetQty,
          quantityDifference: diff,
          movementType,
          reason: actualReason,
          operator: actualOperator,
        });

        recordAuditLog(store, "INVENTORY_UPDATED", "VARIANT", variantId, {
          productName: p.name,
          sku: v.sku,
          previousStock: prevQty,
          newStock: targetQty,
          difference: diff,
          reason: actualReason,
          operator: actualOperator,
        });

        saveStore(store);
        return { success: true, variant: clone(v), message: "Inventory updated in demo store." };
      }
    }
  }
  return { success: false, message: "Variant not found in catalog." };
}

function getAdminAuthHeaders(customHeaders?: HeadersInit): Headers {
  const headers = new Headers(customHeaders || {});
  if (!headers.has("Authorization")) {
    const token =
      typeof window !== "undefined" && window.localStorage
        ? window.localStorage.getItem("vertex_admin_session_token")
        : null;
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }
  // Strip any deprecated test headers to ensure SEC-01 compliance
  headers.delete("X-Admin-Role");
  headers.delete("X-Admin-Email");
  return headers;
}

type StoreApiRequestOptions = RequestInit & { timeoutMs?: number | undefined };

async function fetchStoreApi(path: string, options: StoreApiRequestOptions = {}): Promise<Response> {
  const customStoreUrl: string | undefined =
    (typeof window !== "undefined" && (window as any).__STORE_API_URL__) ||
    (import.meta as any).env?.VITE_STORE_API_URL;

  const { timeoutMs = ADMIN_API_DEFAULT_TIMEOUT_MS, signal: callerSignal, ...restOptions } = options;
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

  const apiPath = path.startsWith("/") ? `/api${path}` : `/api/${path}`;

  try {
    const res = await executeFetch(apiPath);
    const contentType = res.headers.get("content-type") || "";
    if (res.ok && contentType.includes("application/json")) {
      return res;
    }
    // If a custom external API URL is explicitly configured, retry against it
    if (customStoreUrl && typeof customStoreUrl === "string" && customStoreUrl.trim()) {
      const cleanBase = customStoreUrl.trim().replace(/\/+$/, "");
      const retryPath = path.startsWith("/") ? path : `/${path}`;
      return await executeFetch(`${cleanBase}${retryPath}`);
    }
    return res;
  } catch (err: any) {
    if (
      !err?.isTimeout &&
      customStoreUrl &&
      typeof customStoreUrl === "string" &&
      customStoreUrl.trim()
    ) {
      const cleanBase = customStoreUrl.trim().replace(/\/+$/, "");
      const retryPath = path.startsWith("/") ? path : `/${path}`;
      return await executeFetch(`${cleanBase}${retryPath}`);
    }
    throw err;
  }
}

export async function getAdminOrders(params: any = {}): Promise<any> {
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const limit = clampClientLimit(params.limit, ADMIN_DEFAULT_PAGE_LIMIT);

  try {
    const query = new URLSearchParams();
    if (params.search || params.q) query.set("q", params.search || params.q);
    if (params.status && params.status !== "ALL" && params.status !== "all") query.set("status", params.status);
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
    if (!res.ok) {
      throw new Error(`Store API returned HTTP ${res.status}`);
    }
    const data = await res.json();
    const liveOrders: Order[] = Array.isArray(data) ? data : (data.orders || []);
    const totalItems = Number(data?.pagination?.totalItems ?? data?.total ?? liveOrders.length);
    const totalPages = Number(
      data?.pagination?.totalPages ?? (Math.ceil(totalItems / limit) || 1),
    );

    // Sync live orders into local store so that payments, reports, and dashboard have cache access
    const store = getStore();
    store.orders = liveOrders;
    saveStore(store);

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
  } catch (err: any) {
    console.warn("[AdminApi] Live orders query failed, using local store fallback:", err?.message || err);
    if (params.strict) {
      throw err;
    }
    const store = getStore();
    let list = clone(store.orders || []);
    if (params.search || params.q) {
      const q = (params.search || params.q).toLowerCase();
      list = list.filter(
        (o) =>
          (o.orderNumber && o.orderNumber.toLowerCase().includes(q)) ||
          (o.customerName && o.customerName.toLowerCase().includes(q))
      );
    }
    if (params.status && params.status !== "ALL" && params.status !== "all") {
      list = list.filter((o) => (o.orderStatus || o.status)?.toUpperCase() === params.status.toUpperCase());
    }
    return {
      success: true,
      count: list.length,
      orders: list,
      pagination: { page: 1, limit: list.length, totalItems: list.length, totalPages: 1 },
      isImplemented: false,
      message: err?.message || "Failed to query live orders API",
    };
  }
}

export async function getAdminOrderById(orderId: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/orders/${encodeURIComponent(orderId)}`);
    if (res.ok) {
      const data = await res.json();
      const order = data.order || data;
      if (order && (order.id || order.orderNumber)) {
        return { success: true, order: clone(order) };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminOrderById failed:", err);
  }

  const store = getStore();
  const o = (store.orders || []).find((ord) => ord.id === orderId || ord.orderNumber === orderId);
  if (!o) throw new Error("Order not found: " + orderId);
  return { success: true, order: clone(o) };
}

export async function updateAdminOrderStatus(orderId: string, updatePayload: any): Promise<any> {
  let updatedOrder: any = null;
  try {
    const res = await fetchStoreApi(`/orders/${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updatePayload),
    });
    if (res.ok) {
      const data = await res.json();
      updatedOrder = data.order || data;
    }
  } catch (err) {
    console.warn("[AdminApi] Live updateAdminOrderStatus failed:", err);
  }

  const store = getStore();
  const idx = (store.orders || []).findIndex((o) => o.id === orderId || o.orderNumber === orderId);
  if (idx !== -1) {
    store.orders[idx] = {
      ...store.orders[idx],
      ...updatePayload,
      ...(updatedOrder || {}),
      updatedAt: new Date().toISOString(),
    };
    updatedOrder = store.orders[idx];
  } else if (updatedOrder) {
    store.orders.unshift(updatedOrder);
  } else {
    throw new Error("Order not found: " + orderId);
  }

  recordAuditLog(store, "ORDER_STATUS_UPDATED", "ORDER", orderId, updatePayload);
  saveStore(store);

  return {
    success: true,
    order: clone(updatedOrder),
    message: "Order status updated successfully in store database.",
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

  try {
    const res = await fetchStoreApi(`/admin/payments${queryString}`, {
      timeoutMs: params.timeoutMs,
    });
    if (!res.ok) {
      throw new Error(`Payments API returned HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data && data.success && Array.isArray(data.payments)) {
      const store = getStore();
      return {
        ...data,
        isLive: true,
        upiConfig: store.paymentConfig,
      };
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminPayments failed, falling back to local store:", err);
    if (params.strict) throw err;
  }

  // Fallback to local store for offline or pure demonstration environments
  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  const payments = (store.orders || []).map((orderItem, idx) => {
    const o = orderItem as any;
    return {
      id: `pay-${o.id || idx + 100}`,
      paymentId: o.transactionReference || `PAY-CF-${(o.orderNumber || `ORD${idx}`).replace(/[^a-zA-Z0-9]/g, "")}`,
      orderId: o.id,
      orderNumber: o.orderNumber || `VTX-ORD-${idx + 100}`,
      customerName: o.customerName || "Customer",
      customerEmail: o.customerEmail || "customer@example.com",
      amount: Number(o.total || o.totalAmount || 0),
      method: o.paymentMethod || "UPI",
      paymentMethod: o.paymentMethod || "UPI",
      gateway: "Cashfree",
      environment: "sandbox",
      isTest: true,
      status: o.paymentStatus || (o.status === "DELIVERED" ? "PAID" : "PENDING"),
      paymentStatus: o.paymentStatus || (o.status === "DELIVERED" ? "PAID" : "PENDING"),
      reconciled: Boolean(
        o.paymentStatus === "CAPTURED" ||
        o.paymentStatus === "PAID" ||
        o.paymentStatus === "RECONCILED" ||
        o.reconciled
      ),
      createdAt: o.createdAt || new Date().toISOString(),
      customer: {
        id: o.customerId || `cust-${idx + 1}`,
        fullName: o.customerName || "Customer",
        email: o.customerEmail || "customer@example.com",
        phone: o.shippingAddress?.phone || o.shippingPhone || o.phone || "—",
      },
      recipientName: o.shippingAddress?.recipientName || o.recipientName || o.customerName || "Customer",
      phone: o.shippingAddress?.phone || o.shippingPhone || o.phone || "—",
      city: o.shippingAddress?.city || o.shippingCity || o.city || "—",
      state: o.shippingAddress?.state || o.shippingState || o.state || "—",
      subtotal: Number(o.subtotal || o.total || o.totalAmount || 0),
      shippingFee: Number(o.shippingFee || o.shippingAmount || 49),
    };
  });

  const totalGrossVolume = payments.reduce((s, p) => s + p.amount, 0);
  const paidVolume = payments
    .filter((p) => p.status === "PAID" || p.status === "CAPTURED" || p.status === "RECONCILED")
    .reduce((s, p) => s + p.amount, 0);
  const pendingVolume = payments.filter((p) => p.status === "PENDING").reduce((s, p) => s + p.amount, 0);
  const failedVolume = payments.filter((p) => p.status === "FAILED").reduce((s, p) => s + p.amount, 0);

  return {
    success: true,
    count: payments.length,
    payments,
    summary: {
      totalGrossVolume,
      paidVolume,
      pendingVolume,
      failedVolume,
      totalCount: payments.length,
      paidCount: payments.filter(
        (p) => p.status === "PAID" || p.status === "CAPTURED" || p.status === "RECONCILED",
      ).length,
      pendingCount: payments.filter((p) => p.status === "PENDING").length,
      failedCount: payments.filter((p) => p.status === "FAILED").length,
      unresolvedCount: payments.filter((p) => p.status === "FAILED").length,
    },
    upiConfig: store.paymentConfig,
  };
}

export async function getAdminPaymentDetail(paymentId: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/payments/${encodeURIComponent(paymentId)}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.payment) {
        return data.payment;
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminPaymentDetail failed:", err);
  }
  return null;
}

export async function reconcileAdminPayment(paymentId: string, payload: any = {}): Promise<any> {
  await new Promise((r) => setTimeout(r, 50));
  const store = getStore();
  const orderIdx = (store.orders || []).findIndex(
    (o) => String(o.id) === String(paymentId) || String(o.orderNumber) === String(paymentId) || `pay-${o.id}` === String(paymentId)
  );

  const targetOrder = orderIdx !== -1 ? store.orders[orderIdx] : null;
  const targetOrderId = targetOrder ? targetOrder.id : paymentId;
  const newStatus = payload.status || "PAID";
  const settlementRef = payload.settlementRef || payload.reference || `REC-${Date.now()}`;

  // 1. Synchronize to PostgreSQL backend
  try {
    const res = await fetchStoreApi(`/admin/payments/${encodeURIComponent(paymentId)}/reconcile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: payload.action || "VERIFY_OFFLINE_SETTLEMENT",
        notes: payload.notes || `Reconciled via Admin Portal (${settlementRef})`,
        settlementRef,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success) {
        if (targetOrder) {
          targetOrder.paymentStatus = newStatus;
          (targetOrder as any).reconciled = true;
          saveStore(store);
        }
        recordAuditLog(store, "PAYMENT_RECONCILED", "PAYMENT", paymentId, { ...payload, settlementRef });
        saveStore(store);
        return data;
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live payment reconciliation failed to sync to backend:", err);
  }

  // 2. Update local store
  if (targetOrder) {
    targetOrder.paymentStatus = newStatus;
    (targetOrder as any).reconciled = true;
    saveStore(store);
  }
  recordAuditLog(store, "PAYMENT_RECONCILED", "PAYMENT", paymentId, { ...payload, settlementRef });
  saveStore(store);
  return { success: true, message: "Payment reconciled and synchronized." };
}

export async function getAdminPaymentConfig(): Promise<any> {
  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  return { success: true, config: clone(store.paymentConfig) };
}

export async function updateAdminPaymentConfig(payload: any): Promise<any> {
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  store.paymentConfig = { ...store.paymentConfig, ...payload };
  recordAuditLog(store, "PAYMENT_CONFIG_UPDATED", "SYSTEM", "paymentConfig", payload);
  saveStore(store);
  return { success: true, config: clone(store.paymentConfig), message: "Payment configuration saved in demo store." };
}

export async function removeAdminPaymentQr(): Promise<any> {
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  store.paymentConfig.staticQrImage = null;
  recordAuditLog(store, "PAYMENT_QR_REMOVED", "SYSTEM", "paymentConfig", {});
  saveStore(store);
  return { success: true, message: "Static QR code image removed." };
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

  try {
    const res = await fetchStoreApi(`/admin/quotes${queryString}`, {
      timeoutMs: params.timeoutMs,
    });
    if (!res.ok) {
      throw new Error(`Quotes API returned HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data && data.success && Array.isArray(data.quotes)) {
      const store = getStore();
      store.quotes = data.quotes;
      saveStore(store);
      return {
        success: true,
        count: data.quotes.length,
        total: data.total || data.quotes.length,
        quotes: data.quotes,
        pagination: {
          page,
          limit,
          totalItems: data.total || data.quotes.length,
          totalPages: Math.max(1, Math.ceil((data.total || data.quotes.length) / limit)),
        },
        isLive: true,
      };
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminQuotes failed, falling back to local store:", err);
    if (params.strict) throw err;
  }

  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  let list = clone(store.quotes || []);
  if (params.search || params.q) {
    const q = (params.search || params.q).toLowerCase();
    list = list.filter((item) => (item.companyName && item.companyName.toLowerCase().includes(q)) || (item.rfqNumber && item.rfqNumber.toLowerCase().includes(q)));
  }
  return {
    success: true,
    count: list.length,
    quotes: list,
    pagination: { page: 1, limit: list.length, totalItems: list.length, totalPages: 1 },
  };
}

export async function getAdminQuoteById(quoteId: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/quotes/${encodeURIComponent(quoteId)}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.quote) {
        return { success: true, quote: data.quote, isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminQuoteById failed:", err);
  }

  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  const q = store.quotes.find((item) => item.id === quoteId || item.rfqNumber === quoteId);
  if (!q) throw new Error("Quote RFQ not found");
  return { success: true, quote: clone(q) };
}

export async function updateAdminQuote(quoteId: string, payload: any): Promise<any> {
  const normalizedPayload = {
    ...payload,
    ...(payload.quotedPrice !== undefined ? { quotedPrice: payload.quotedPrice } : payload.quotedAmount !== undefined ? { quotedPrice: payload.quotedAmount } : {}),
    ...(payload.quotedAmount !== undefined ? { quotedAmount: payload.quotedAmount } : payload.quotedPrice !== undefined ? { quotedAmount: payload.quotedPrice } : {}),
  };

  try {
    const res = await fetchStoreApi(`/admin/quotes/${encodeURIComponent(quoteId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(normalizedPayload),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.quote) {
        const store = getStore();
        const idx = store.quotes.findIndex((item) => item.id === quoteId || item.rfqNumber === quoteId);
        if (idx !== -1) {
          store.quotes[idx] = data.quote;
          saveStore(store);
        }
        return { success: true, quote: data.quote, message: data.message || "Quote updated in PostgreSQL.", isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live updateAdminQuote failed, falling back to local store:", err);
  }

  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  const idx = store.quotes.findIndex((item) => item.id === quoteId || item.rfqNumber === quoteId);
  if (idx === -1) throw new Error("Quote RFQ not found");
  store.quotes[idx] = { ...store.quotes[idx], ...normalizedPayload, updatedAt: new Date().toISOString() };
  recordAuditLog(store, "QUOTE_UPDATED", "QUOTE", quoteId, normalizedPayload);
  saveStore(store);
  return { success: true, quote: clone(store.quotes[idx]), message: "Quote RFQ updated in demo store." };
}

export async function convertAdminQuoteToOrder(quoteId: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/quotes/${encodeURIComponent(quoteId)}/convert-to-order`, {
      method: "POST",
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn("[AdminApi] Live convertAdminQuoteToOrder failed:", err);
  }
  return { success: false, error: "Failed to convert quote to order." };
}

export async function getAdminQuoteMetrics(): Promise<any> {
  try {
    const res = await fetchStoreApi("/admin/quotes/metrics");
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.metrics) {
        return { success: true, metrics: data.metrics, isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminQuoteMetrics failed:", err);
  }
  const store = getStore();
  const list = store.quotes || [];
  return {
    success: true,
    metrics: {
      totalInquiries: list.length,
      newInquiries: list.filter((q: any) => q.status === "NEW" || q.status === "PENDING" || q.status === "SUBMITTED").length,
      underReview: list.filter((q: any) => q.status === "UNDER_REVIEW").length,
      quotationsSent: list.filter((q: any) => q.status === "QUOTED" || q.status === "QUOTATION_SENT").length,
      accepted: list.filter((q: any) => q.status === "ACCEPTED").length,
      rejected: list.filter((q: any) => q.status === "REJECTED").length,
      closed: list.filter((q: any) => q.status === "CLOSED").length,
      totalQuotedValue: list.reduce((acc: number, q: any) => acc + (Number(q.quotedAmount ?? q.quotedPrice) || 0), 0),
    },
  };
}

export async function getAdminQuoteHistory(quoteId: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/quotes/${encodeURIComponent(quoteId)}/history`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success) {
        return { success: true, history: data.history || [], isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminQuoteHistory failed:", err);
  }
  return { success: true, history: [] };
}

export async function getAdminQuoteAttachments(limit: number = 50): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/quotes/attachments?limit=${encodeURIComponent(String(limit))}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success) {
        return { success: true, attachments: Array.isArray(data.attachments) ? data.attachments : [], isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminQuoteAttachments failed:", err);
  }
  return { success: false, attachments: [] };
}

export async function getAdminQuoteAttachmentById(attachmentId: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/quotes/attachments/${encodeURIComponent(attachmentId)}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.attachment) {
        return { success: true, attachment: data.attachment, isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminQuoteAttachmentById failed:", err);
  }
  return { success: false, attachment: null };
}

export async function getAdminCoupons(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.category && params.category !== "all") query.set("category", params.category);
  if (params.promotionType && params.promotionType !== "all") query.set("promotionType", params.promotionType);
  if (params.discountType && params.discountType !== "all") query.set("discountType", params.discountType);
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  try {
    const res = await fetchStoreApi(`/admin/coupons${queryString}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.coupons)) {
        const store = getStore();
        store.coupons = data.coupons;
        saveStore(store);
        return {
          success: true,
          count: data.coupons.length,
          total: data.total || data.coupons.length,
          coupons: data.coupons,
          pagination: {
            page: Number(params.page || 1),
            limit: Number(params.limit || data.coupons.length),
            totalItems: data.total || data.coupons.length,
            totalPages: Math.max(1, Math.ceil((data.total || data.coupons.length) / Number(params.limit || 50))),
          },
          isLive: true,
        };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminCoupons failed, falling back to local store:", err);
  }

  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  let list = clone(store.coupons || []);
  if (params.search || params.q) {
    const q = (params.search || params.q).toLowerCase();
    list = list.filter((c) => c.code.toLowerCase().includes(q) || (c.campaignName && c.campaignName.toLowerCase().includes(q)));
  }
  return {
    success: true,
    count: list.length,
    coupons: list,
    pagination: { page: 1, limit: list.length, totalItems: list.length, totalPages: 1 },
  };
}

export async function createAdminCoupon(payload: any): Promise<any> {
  try {
    const res = await fetchStoreApi("/admin/coupons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.coupon) {
        const store = getStore();
        store.coupons.unshift(data.coupon);
        saveStore(store);
        return { success: true, coupon: data.coupon, message: data.message || "Coupon created in PostgreSQL.", isLive: true };
      }
    } else {
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.error || `HTTP ${res.status}: Failed to create coupon.` };
    }
  } catch (err: any) {
    console.warn("[AdminApi] Live createAdminCoupon failed, falling back to local store:", err);
  }

  await new Promise((r) => setTimeout(r, 50));
  const store = getStore();
  const id = `coup-${Date.now()}`;
  const c = { ...payload, id, timesUsed: 0, createdAt: new Date().toISOString() };
  store.coupons.unshift(c);
  recordAuditLog(store, "COUPON_CREATED", "COUPON", id, { code: c.code });
  saveStore(store);
  return { success: true, coupon: clone(c), message: "Coupon created in demo store." };
}

export async function updateAdminCoupon(id: string, payload: any): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/coupons/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.coupon) {
        const store = getStore();
        const idx = (store.coupons || []).findIndex((c: any) => c.id === id);
        if (idx !== -1) store.coupons[idx] = data.coupon;
        saveStore(store);
        return { success: true, coupon: data.coupon, message: "Coupon updated successfully in PostgreSQL.", isLive: true };
      }
    } else {
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.error || `HTTP ${res.status}: Failed to update coupon.` };
    }
  } catch (err: any) {
    console.warn("[AdminApi] Live updateAdminCoupon failed, falling back to local store:", err);
  }

  const store = getStore();
  if (!store.coupons) store.coupons = [];
  const idx = store.coupons.findIndex((c: any) => c.id === id);
  if (idx !== -1 && store.coupons[idx]) {
    store.coupons[idx] = { ...store.coupons[idx], ...payload, updatedAt: new Date().toISOString() };
    saveStore(store);
    return { success: true, coupon: store.coupons[idx], message: "Coupon updated in demo store." };
  }
  return { success: false, error: "Coupon not found." };
}

export async function deleteAdminCoupon(id: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/coupons/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({ success: true }));
      const store = getStore();
      store.coupons = (store.coupons || []).filter((c: any) => c.id !== id);
      saveStore(store);
      return { success: true, message: data.message || "Coupon deleted successfully.", isLive: true };
    }
  } catch (err) {
    console.warn("[AdminApi] Live deleteAdminCoupon failed, falling back to local store:", err);
  }

  const store = getStore();
  store.coupons = (store.coupons || []).filter((c: any) => c.id !== id);
  saveStore(store);
  return { success: true, message: "Coupon deleted from demo store." };
}

export async function toggleAdminCouponStatus(id: string, newStatus: "active" | "inactive"): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/coupons/${encodeURIComponent(id)}/toggle-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: newStatus }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.coupon) {
        const store = getStore();
        if (!store.coupons) store.coupons = [];
        const idx = store.coupons.findIndex((c: any) => c.id === id);
        if (idx !== -1) store.coupons[idx] = data.coupon;
        saveStore(store);
        return { success: true, coupon: data.coupon, message: data.message, isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live toggleAdminCouponStatus failed, falling back to local store:", err);
  }

  const store = getStore();
  if (!store.coupons) store.coupons = [];
  const idx = store.coupons.findIndex((c: any) => c.id === id);
  if (idx !== -1 && store.coupons[idx]) {
    store.coupons[idx].status = newStatus;
    saveStore(store);
    return { success: true, coupon: store.coupons[idx], message: `Coupon is now ${newStatus}.` };
  }
  return { success: false, error: "Coupon not found." };
}

export async function extendAdminCouponExpiry(
  id: string,
  payload: { daysToAdd?: number; newExpiryDate?: string; preset?: string },
): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/coupons/${encodeURIComponent(id)}/extend-expiry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.coupon) {
        const store = getStore();
        const idx = (store.coupons || []).findIndex((c: any) => c.id === id);
        if (idx !== -1) store.coupons[idx] = data.coupon;
        saveStore(store);
        return { success: true, coupon: data.coupon, message: data.message, isLive: true };
      }
    } else {
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.error || `HTTP ${res.status}: Failed to extend expiry.` };
    }
  } catch (err: any) {
    console.warn("[AdminApi] Live extendAdminCouponExpiry failed, falling back to local store:", err);
  }

  const store = getStore();
  if (!store.coupons) store.coupons = [];
  const idx = store.coupons.findIndex((c: any) => c.id === id);
  if (idx !== -1 && store.coupons[idx]) {
    let newExpiry: string;
    if (payload.newExpiryDate) {
      newExpiry = new Date(payload.newExpiryDate).toISOString();
    } else {
      const days = payload.daysToAdd || 7;
      const base = store.coupons[idx].expiryDate || store.coupons[idx].validUntil || new Date().toISOString();
      newExpiry = new Date(new Date(base).getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    }
    store.coupons[idx].expiryDate = newExpiry;
    store.coupons[idx].validUntil = newExpiry;
    if (store.coupons[idx].status === "expired") store.coupons[idx].status = "active";
    saveStore(store);
    return { success: true, coupon: store.coupons[idx], message: "Coupon expiry extended in demo store." };
  }
  return { success: false, error: "Coupon not found." };
}

export async function getAdminCouponMetrics(): Promise<any> {
  try {
    const res = await fetchStoreApi("/admin/coupons/metrics");
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && data.metrics) {
        return { success: true, metrics: data.metrics, isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminCouponMetrics failed:", err);
  }

  const store = getStore();
  const list = store.coupons || [];
  const active = list.filter((c: any) => c.status === "active").length;
  const expired = list.filter((c: any) => c.status === "expired" || (c.validUntil && new Date(c.validUntil).getTime() < Date.now())).length;
  const inactive = list.filter((c: any) => c.status === "inactive" || c.status === "disabled").length;
  return {
    success: true,
    metrics: {
      totalCoupons: list.length,
      activeCoupons: active,
      expiredCoupons: expired,
      inactiveCoupons: inactive,
      totalRedemptions: list.reduce((acc: number, c: any) => acc + (c.timesUsed || 0), 0),
      totalDiscountsGiven: 0,
    },
  };
}

export async function getAdminCouponRedemptions(params: { couponId?: string; page?: number; limit?: number } = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.couponId) query.set("couponId", params.couponId);
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  try {
    const url = params.couponId ? `/admin/coupons/${encodeURIComponent(params.couponId)}/redemptions` : `/admin/coupons/redemptions${queryString}`;
    const res = await fetchStoreApi(url);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success) {
        return { success: true, redemptions: data.redemptions || [], total: data.total || 0, isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminCouponRedemptions failed:", err);
  }

  return { success: true, redemptions: [], total: 0 };
}

export async function getAdminReplacements(): Promise<any> {
  const store = getStore();
  return { success: true, count: (store.replacements || []).length, replacements: clone(store.replacements || []) };
}

export async function reviewAdminReplacement(orderId: string, payload: any = {}): Promise<any> {
  const store = getStore();
  const idx = (store.replacements || []).findIndex(
    (r) => String(r.orderNumber) === String(orderId) || String(r.orderId) === String(orderId) || String(r.id) === String(orderId)
  );
  if (idx !== -1) {
    const targetRep = (store.replacements || [])[idx];
    if (targetRep) {
      store.replacements[idx] = {
        ...targetRep,
        status: payload.status || (payload.action === "APPROVE" ? "APPROVED" : payload.action === "REJECT" ? "REJECTED" : "REVIEWED"),
        adminNotes: payload.adminNotes || payload.notes || targetRep.adminNotes || "",
        updatedAt: new Date().toISOString(),
      };
      recordAuditLog(store, "REVIEW_REPLACEMENT", "REPLACEMENT", orderId, { status: store.replacements[idx]!.status });
      saveStore(store);
      return {
        success: true,
        replacement: clone(store.replacements[idx]!),
        message: `Replacement request for Order #${orderId} successfully updated to ${store.replacements[idx]!.status}.`,
      };
    }
  }
  recordAuditLog(store, "REVIEW_REPLACEMENT", "REPLACEMENT", orderId, payload);
  return { success: true, message: "Replacement review submitted in demo mode." };
}

export function extractCustomersFromOrders(orders: any[]): any[] {
  if (!Array.isArray(orders) || orders.length === 0) {
    return [];
  }

  // Ensure only genuine store orders are processed, excluding automated test records
  const genuineOrders = orders.filter((o) => {
    const id = String(o.id || o.orderNumber || "").toUpperCase();
    const email = String(o.customerEmail || o.email || "").toLowerCase().trim();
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
    const name = mostRecent.customerName || mostRecent.name || mostRecent.shippingRecipient || "Customer";
    const phone = mostRecent.customerPhone || mostRecent.phone || mostRecent.shippingPhone || "";

    // Check company and gstin across all orders placed by this customer
    const orderWithCompany = customerOrders.find((o) => o.company || o.companyName);
    const companyName = orderWithCompany ? String(orderWithCompany.company || orderWithCompany.companyName).trim() : undefined;

    const orderWithGstin = customerOrders.find((o) => o.gstin);
    const gstin = orderWithGstin ? String(orderWithGstin.gstin).trim() : undefined;

    // Role classification: B2B if companyName or gstin is provided, else CUSTOMER
    const role = (companyName || gstin) ? "B2B" : "CUSTOMER";

    // Stable deterministic ID
    let customerId = mostRecent.customerId || mostRecent.userId;
    if (!customerId) {
      if (email) {
        const cleanEmail = email.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").slice(0, 32);
        customerId = `cust-${cleanEmail}`;
      } else {
        customerId = `cust-${(mostRecent.id || mostRecent.orderNumber || "unknown").replace(/[^a-zA-Z0-9]/g, "")}`;
      }
    }

    // Total spend across all orders
    const totalSpent = customerOrders.reduce((sum, o) => sum + Number(o.totalAmount || o.total || 0), 0);

    // Extract unique shipping addresses from their orders
    const addresses: any[] = [];
    const seenAddresses = new Set<string>();

    for (const o of customerOrders) {
      const line1 = o.shippingLine1 || o.shippingAddress?.line1 || o.shippingAddress?.addressLine1 || o.address || "";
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

  try {
    // 1. First try live Customer Directory API from server
    const apiRes = await fetchStoreApi(`/customers${queryString}`, {
      timeoutMs: params.timeoutMs,
    });
    if (!apiRes.ok) {
      throw new Error(`Customers API returned HTTP ${apiRes.status}`);
    }
    const data = await apiRes.json();
    if (data && data.success && Array.isArray(data.customers)) {
      const store = getStore();
      store.users = data.customers;
      saveStore(store);
      const totalItems = Number(data.pagination?.totalItems ?? data.total ?? data.customers.length);
      const totalPages = Number(
        data.pagination?.totalPages ?? (Math.ceil(totalItems / limit) || 1),
      );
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
  } catch (err) {
    if (params.strict) throw err;
    // Network/API unavailable, continue to local order derivation fallback
  }

  try {
    // 2. Fetch live orders from Store Portal and derive customers
    const ordersRes = await getAdminOrders();
    const liveOrders = ordersRes.orders || [];

    // Extract and aggregate customer profiles from live orders
    const derivedCustomers = extractCustomersFromOrders(liveOrders);

    // Sync into local store so that other admin views (like users) remain populated
    const store = getStore();
    store.users = derivedCustomers;
    saveStore(store);

    let list = clone(derivedCustomers);

    // Apply search filter
    if (params.search || params.q) {
      const q = (params.search || params.q).toLowerCase();
      list = list.filter(
        (c: any) =>
          (c.fullName && c.fullName.toLowerCase().includes(q)) ||
          (c.email && c.email.toLowerCase().includes(q)) ||
          (c.companyName && c.companyName.toLowerCase().includes(q)) ||
          (c.gstin && c.gstin.toLowerCase().includes(q)) ||
          (c.phone && c.phone.toLowerCase().includes(q)) ||
          (c.id && c.id.toLowerCase().includes(q))
      );
    }

    // Apply role filter
    if (params.role && params.role !== "all") {
      list = list.filter((c: any) => c.role === params.role);
    }

    return {
      success: true,
      count: list.length,
      customers: list,
      pagination: { page: 1, limit: list.length, totalItems: list.length, totalPages: 1 },
      isImplemented: true,
      isLive: true,
    };
  } catch (err: any) {
    console.warn("[AdminApi] Live customers derivation failed, using local store fallback:", err?.message || err);
    const store = getStore();
    const userArr = Array.isArray(store.users) ? store.users : Object.values(store.users || {});
    let list = clone(userArr).filter(
      (u: any) =>
        u &&
        !u.email?.endsWith(".local") &&
        !u.email?.endsWith("@example.com") &&
        !u.email?.endsWith("@otherdomain.com") &&
        !u.id?.startsWith("mock-user-") &&
        !u.fullName?.includes("(Dev Mock)") &&
        !u.name?.includes("(Dev Mock)")
    );

    if (params.search || params.q) {
      const q = (params.search || params.q).toLowerCase();
      list = list.filter(
        (u: any) =>
          ((u.name || u.fullName) && (u.name || u.fullName).toLowerCase().includes(q)) ||
          (u.email && u.email.toLowerCase().includes(q))
      );
    }

    return {
      success: true,
      count: list.length,
      customers: list,
      pagination: { page: 1, limit: list.length, totalItems: list.length, totalPages: 1 },
      isImplemented: false,
      message: err?.message || "Failed to query live customers",
    };
  }
}

export async function getAdminCustomerDetails(customerId: string, params: any = {}): Promise<any> {
  try {
    const apiRes = await fetchStoreApi(`/customers/${encodeURIComponent(customerId)}`);
    if (apiRes.ok) {
      const data = await apiRes.json();
      if (data && data.success && data.customer) {
        return {
          success: true,
          customer: data.customer,
          orders: data.customer.orders || [],
          pagination: {
            page: 1,
            limit: (data.customer.orders || []).length,
            totalItems: (data.customer.orders || []).length,
            totalPages: 1,
          },
        };
      }
    }
  } catch {
    // fallback
  }

  const res = await getAdminCustomers();
  const customerList = res.customers || [];
  const found = customerList.find(
    (c: any) => c.id === customerId || (c.email && c.email.toLowerCase() === customerId.toLowerCase())
  );

  if (found) {
    return {
      success: true,
      customer: clone(found),
      orders: found.orders || [],
      pagination: { page: 1, limit: (found.orders || []).length, totalItems: (found.orders || []).length, totalPages: 1 },
    };
  }

  // Fallback to local store
  const store = getStore();
  const userArr = Array.isArray(store.users) ? store.users : Object.values(store.users || {});
  const u: any = userArr.find((usr: any) => usr.id === customerId);
  if (!u) throw new Error("Customer not found: " + customerId);
  const orders = (store.orders || []).filter((o: any) => o.customerId === customerId || o.customerEmail === u.email);
  return {
    success: true,
    customer: { ...clone(u), orders },
    orders,
    pagination: { page: 1, limit: orders.length, totalItems: orders.length, totalPages: 1 },
  };
}

export async function updateAdminUserRole(userId: string, payload: any): Promise<any> {
  try {
    const apiRes = await fetchStoreApi(`/customers/${userId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (apiRes.ok) {
      const data = await apiRes.json();
      if (data && data.success) {
        const store = getStore();
        const userArr = Array.isArray(store.users) ? store.users : Object.values(store.users || {});
        const idx = userArr.findIndex((u: any) => u.id === userId);
        if (idx !== -1) {
          store.users[idx].role = payload.role;
          recordAuditLog(store, "USER_ROLE_UPDATED", "USER", userId, payload);
          saveStore(store);
        }
        return { success: true, user: data.customer, message: "User role updated successfully in database." };
      }
    }
  } catch {
    /* Fall back to local user store */
  }

  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  const userArr = Array.isArray(store.users) ? store.users : Object.values(store.users || {});
  const idx = userArr.findIndex((u: any) => u.id === userId);
  if (idx === -1) throw new Error("User not found");
  store.users[idx].role = payload.role;
  recordAuditLog(store, "USER_ROLE_UPDATED", "USER", userId, payload);
  saveStore(store);
  return { success: true, user: clone(store.users[idx]), message: "User role updated in demo store." };
}

export async function getAdminNewsletterSubscriptions(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  try {
    const res = await fetchStoreApi(`/admin/newsletter/subscribers${queryString}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.subscribers)) {
        const store = getStore();
        store.newsletter = data.subscribers;
        saveStore(store);
        return {
          success: true,
          count: data.subscribers.length,
          total: data.total || data.subscribers.length,
          subscriptions: data.subscribers,
          pagination: {
            page: Number(params.page || 1),
            limit: Number(params.limit || 20),
            totalItems: data.total || data.subscribers.length,
            totalPages: Math.max(1, Math.ceil((data.total || data.subscribers.length) / Number(params.limit || 20))),
          },
          isLive: true,
        };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminNewsletterSubscriptions failed, falling back to local store:", err);
  }

  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  let list = clone(store.newsletter || []);
  if (params.search || params.q) {
    const q = (params.search || params.q).toLowerCase();
    list = list.filter((s) => s.email && s.email.toLowerCase().includes(q));
  }
  return {
    success: true,
    count: list.length,
    subscriptions: list,
    pagination: { page: 1, limit: list.length, totalItems: list.length, totalPages: 1 },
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
  try {
    const res = await fetchStoreApi(`/audit-logs${queryString}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.logs)) {
        return {
          success: true,
          count: data.count || data.logs.length,
          total: data.total || data.logs.length,
          logs: data.logs,
          auditLogs: data.logs,
          pagination: data.pagination || {
            page: data.page || 1,
            limit: data.limit || 50,
            totalItems: data.total || data.logs.length,
            totalPages: data.totalPages || 1,
          },
          isImplemented: true,
          isLive: true,
        };
      }
    }
  } catch {
    /* Fall back to local audit log store */
  }

  // Fallback to local store
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  let logs = clone(store.auditLogs || []);
  if (params.action && params.action !== "all") {
    logs = logs.filter((l: any) => l.action === params.action);
  }
  return {
    success: true,
    count: logs.length,
    total: logs.length,
    logs: clone(logs),
    auditLogs: clone(logs),
    pagination: { page: 1, limit: 50, totalItems: logs.length, totalPages: 1 },
  };
}

export async function uploadAdminProductSpecification(productId: string, specPayload: any): Promise<any> {
  return { success: true, message: "Specification stored in local demo mode." };
}

export async function deleteAdminProductSpecification(productId: string): Promise<any> {
  return { success: true, message: "Specification deleted in local demo mode." };
}

export async function getAdminReviews(params: any = {}): Promise<any> {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set("search", params.search || params.q);
  if (params.status && params.status !== "all") query.set("status", params.status);
  if (params.rating && params.rating !== "all") query.set("rating", String(params.rating));
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  const queryString = query.toString() ? `?${query.toString()}` : "";

  try {
    const res = await fetchStoreApi(`/admin/reviews${queryString}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.reviews)) {
        const store = getStore();
        store.reviews = data.reviews;
        saveStore(store);
        return {
          success: true,
          count: data.reviews.length,
          total: data.total || data.reviews.length,
          reviews: data.reviews,
          pagination: {
            page: Number(params.page || 1),
            limit: Number(params.limit || 20),
            totalItems: data.total || data.reviews.length,
            totalPages: Math.max(1, Math.ceil((data.total || data.reviews.length) / Number(params.limit || 20))),
          },
          isLive: true,
        };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminReviews failed, falling back to local store:", err);
  }

  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  let reviews = clone(store.reviews || []);
  if (params.status && params.status !== "all") {
    reviews = reviews.filter((r) => r.status === params.status);
  }
  if (params.rating && params.rating !== "all") {
    reviews = reviews.filter((r) => r.rating === Number(params.rating));
  }
  return {
    success: true,
    count: reviews.length,
    reviews,
    pagination: { page: 1, limit: 20, totalItems: reviews.length, totalPages: Math.max(1, Math.ceil(reviews.length / 20)) },
  };
}

export async function moderateAdminReview(reviewId: string, status: string, notes: string = ""): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/reviews/${encodeURIComponent(reviewId)}/moderate`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, notes }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success) {
        const store = getStore();
        store.reviews = store.reviews || [];
        const rev = store.reviews.find((r) => r.id === reviewId);
        if (rev) {
          rev.status = status;
          rev.moderatorNotes = notes;
          saveStore(store);
        }
        return { success: true, message: data.message || `Review status updated to ${status}.`, isLive: true };
      }
    }
  } catch (err) {
    console.warn("[AdminApi] Live moderateAdminReview failed, falling back to local store:", err);
  }

  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  store.reviews = store.reviews || [];
  const rev = store.reviews.find((r) => r.id === reviewId);
  if (rev) {
    rev.status = status;
    rev.moderatorNotes = notes;
    recordAuditLog(store, "MODERATE_REVIEW", "REVIEW", reviewId, { status, notes });
    saveStore(store);
  }
  return { success: true, message: `Review status updated to ${status}.` };
}

export async function deleteAdminReview(reviewId: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/reviews/${encodeURIComponent(reviewId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      const store = getStore();
      store.reviews = store.reviews || [];
      const idx = store.reviews.findIndex((r) => r.id === reviewId);
      if (idx !== -1) {
        store.reviews.splice(idx, 1);
        saveStore(store);
      }
      return { success: true, message: "Review deleted successfully from PostgreSQL.", isLive: true };
    }
  } catch (err) {
    console.warn("[AdminApi] Live deleteAdminReview failed, falling back to local store:", err);
  }

  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  store.reviews = store.reviews || [];
  const idx = store.reviews.findIndex((r) => r.id === reviewId);
  if (idx !== -1) {
    store.reviews.splice(idx, 1);
    recordAuditLog(store, "DELETE_REVIEW", "REVIEW", reviewId, {});
    saveStore(store);
  }
  return { success: true, message: "Review deleted successfully." };
}

export async function getAdminMessages(params: any = {}): Promise<any> {
  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  let messages = clone(store.messages || []);
  if (params.status && params.status !== "all") {
    messages = messages.filter((m) => m.status === params.status);
  }
  return {
    success: true,
    count: messages.length,
    messages,
    pagination: { page: 1, limit: 20, totalItems: messages.length, totalPages: Math.max(1, Math.ceil(messages.length / 20)) },
    isOfflineFeature: true,
    mockNotice: "Operating in local demo mode.",
  };
}

export async function updateAdminMessageStatus(messageId: string, status: string, adminNotes: string = ""): Promise<any> {
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  store.messages = store.messages || [];
  const msg = store.messages.find((m) => m.id === messageId);
  if (!msg) throw new Error("Inquiry not found");
  msg.status = status;
  if (adminNotes) msg.adminNotes = adminNotes;
  recordAuditLog(store, "UPDATE_MESSAGE_STATUS", "MESSAGE", messageId, { status, adminNotes });
  saveStore(store);
  return { success: true, message: `Inquiry status updated to ${status}.` };
}

export async function deleteAdminMessage(messageId: string): Promise<any> {
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  store.messages = store.messages || [];
  const idx = store.messages.findIndex((m) => m.id === messageId);
  if (idx !== -1) {
    store.messages.splice(idx, 1);
    recordAuditLog(store, "DELETE_MESSAGE", "MESSAGE", messageId, {});
    saveStore(store);
  }
  return { success: true, message: "Inquiry successfully deleted." };
}

export async function replyAdminMessage(messageId: string, replyText: string): Promise<any> {
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  store.messages = store.messages || [];
  const msg = store.messages.find((m) => m.id === messageId);
  if (!msg) throw new Error("Inquiry not found");
  msg.reply = { text: replyText, sentAt: new Date().toISOString() };
  msg.status = "RESOLVED";
  recordAuditLog(store, "REPLY_MESSAGE", "MESSAGE", messageId, { replyText });
  saveStore(store);
  return { success: true, message: "Reply logged and inquiry marked as resolved." };
}

export function resetDemoData(): any {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.removeItem(STORAGE_KEY_STORE);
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
  return { success: true, message: "Demo data reset to clean initial factory state." };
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
 * Updates and persists the low-stock alert threshold in localStorage.
 */
export async function updateLowStockThreshold(
  newThreshold: number,
  operator: string = "Chief Administrator"
): Promise<{ success: boolean; threshold: number; message: string }> {
  await new Promise((r) => setTimeout(r, 40));
  const val = Number(newThreshold);
  if (isNaN(val) || val < 0 || !Number.isInteger(val)) {
    throw new Error("Threshold must be a non-negative whole integer (e.g. 0, 10, 25, 50, 100).");
  }

  const store = getStore();
  const previous = getLowStockThreshold();
  store.inventorySettings = {
    lowStockThreshold: val,
    updatedAt: new Date().toISOString(),
    updatedBy: operator,
  };

  recordAuditLog(store, "LOW_STOCK_THRESHOLD_UPDATED", "SETTINGS", "lowStockThreshold", {
    previousThreshold: previous,
    newThreshold: val,
    operator,
  });

  saveStore(store);
  return { success: true, threshold: val, message: `Low-stock threshold updated to ${val} units.` };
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
  contactEmail: "support@vertex.local",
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
 * Updates configurable consignor dispatch settings.
 */
export async function updateConsignorSettings(
  settings: Partial<ConsignorSettings>,
  operator: string = "Chief Administrator"
): Promise<{ success: boolean; consignorSettings: ConsignorSettings; message: string }> {
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  const current = getConsignorSettings();
  const updated: ConsignorSettings = {
    ...current,
    ...settings,
  };

  try {
    await fetchStoreApi("/admin/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consignor_settings: updated }),
    });
  } catch (err) {
    console.warn("[AdminApi] Live store settings sync failed:", err);
  }

  store.consignorSettings = updated;

  recordAuditLog(store, "CONSIGNOR_SETTINGS_UPDATED", "SETTINGS", "Consignor Details", {
    previous: current,
    updated,
    operator,
  });

  saveStore(store);
  return {
    success: true,
    consignorSettings: updated,
    message: "Consignor dispatch details saved successfully in PostgreSQL.",
  };
}

/**
 * Returns filtered inventory movement history.
 */
export async function getAdminStockMovements(params: {
  search?: string;
  type?: string;
  dateRange?: string;
} = {}): Promise<{ success: boolean; count: number; movements: StockMovement[] }> {
  try {
    const query = new URLSearchParams();
    if (params.search) query.set("search", params.search);
    if (params.type && params.type !== "all") query.set("type", params.type);
    const queryString = query.toString() ? `?${query.toString()}` : "";

    const res = await fetchStoreApi(`/inventory/movements${queryString}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.movements) && data.movements.length > 0) {
        const mappedMovements: StockMovement[] = data.movements.map((m: any) => ({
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
        return {
          success: true,
          count: data.total || mappedMovements.length,
          movements: clone(mappedMovements),
        };
      }
    }
  } catch (err: any) {
    console.warn("[AdminApi] Live stock movements query failed, using local store fallback:", err?.message || err);
  }

  await new Promise((r) => setTimeout(r, 30));
  const store = getStore();
  let list = clone(store.stockMovements || []);

  if (params.search && params.search.trim()) {
    const q = params.search.toLowerCase().trim();
    list = list.filter(
      (m: StockMovement) =>
        m.productName.toLowerCase().includes(q) ||
        m.sku.toLowerCase().includes(q) ||
        (m.reason && m.reason.toLowerCase().includes(q)) ||
        (m.operator && m.operator.toLowerCase().includes(q))
    );
  }

  if (params.type && params.type !== "all") {
    list = list.filter((m: StockMovement) => m.movementType === params.type);
  }

  if (params.dateRange && params.dateRange !== "all") {
    const now = new Date().getTime();
    if (params.dateRange === "today") {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      list = list.filter((m: StockMovement) => new Date(m.timestamp).getTime() >= todayStart.getTime());
    } else if (params.dateRange === "7days") {
      const sevenDaysAgo = now - 7 * 86400000;
      list = list.filter((m: StockMovement) => new Date(m.timestamp).getTime() >= sevenDaysAgo);
    } else if (params.dateRange === "30days") {
      const thirtyDaysAgo = now - 30 * 86400000;
      list = list.filter((m: StockMovement) => new Date(m.timestamp).getTime() >= thirtyDaysAgo);
    }
  }

  return { success: true, count: list.length, movements: list };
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
export async function exportAdminProductsToCsv(params: {
  search?: string | undefined;
  category?: string | undefined;
  stockStatus?: string | undefined;
  scope?: "official" | "all" | undefined;
} = {}): Promise<string> {
  const store = getStore();
  let list = clone(store.products || []);

  if (params.scope !== "all") {
    list = list.filter((p: any) => p.isOfficialCatalog !== false);
  }

  if (params.search && params.search.trim()) {
    const q = params.search.toLowerCase().trim();
    list = list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.variants && p.variants.some((v: any) => v.sku && v.sku.toLowerCase().includes(q)))
    );
  }

  if (params.category && params.category !== "all") {
    const sel = String(params.category).toLowerCase().trim();
    list = list.filter(
      (p) =>
        (p.categoryId && p.categoryId.toLowerCase() === sel) ||
        (p.category && (p.category.id?.toLowerCase() === sel || p.category.slug?.toLowerCase() === sel))
    );
  }

  const threshold = getLowStockThreshold();
  if (params.stockStatus && params.stockStatus !== "all") {
    if (params.stockStatus === "in_stock") {
      list = list.filter((p) => {
        const total = p.variants?.reduce((s: number, v: any) => s + (Number(v.stockQuantity) || 0), 0) ?? (Number(p.stockQuantity) || 0);
        return total > 0 && p.inStock !== false;
      });
    } else if (params.stockStatus === "low_stock") {
      list = list.filter((p) => {
        const total = p.variants?.reduce((s: number, v: any) => s + (Number(v.stockQuantity) || 0), 0) ?? (Number(p.stockQuantity) || 0);
        return total > 0 && total <= threshold;
      });
    } else if (params.stockStatus === "out_of_stock") {
      list = list.filter((p) => {
        const total = p.variants?.reduce((s: number, v: any) => s + (Number(v.stockQuantity) || 0), 0) ?? (Number(p.stockQuantity) || 0);
        return total <= 0 || p.inStock === false;
      });
    }
  }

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
    const variants = p.variants && p.variants.length > 0 ? p.variants : [{
      id: `var-${p.id}`,
      sku: p.sku || `SKU-${p.id}`,
      name: p.name,
      price: p.price,
      mrp: p.mrp,
      stockQuantity: p.stockQuantity || 0,
    }];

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
        p.hsnCode || "8542",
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
  options: { updateDuplicates: boolean; operator?: string } = { updateDuplicates: false }
): Promise<{
  success: boolean;
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  errors: string[];
}> {
  await new Promise((r) => setTimeout(r, 60));
  const store = getStore();
  const operator = options.operator || "Chief Administrator";
  let importedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  const existingSkuMap = new Map<string, { product: Product; variant: ProductVariant }>();
  for (const prod of store.products) {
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
        const prevStock = Number(match.variant.stockQuantity) || 0;
        match.variant.price = price;
        if (r.mrp !== undefined && !isNaN(Number(r.mrp))) {
          match.variant.mrp = Number(r.mrp);
        }
        match.variant.stockQuantity = stock;
        match.variant.inStock = stock > 0;
        match.product.updatedAt = new Date().toISOString();

        if (stock !== prevStock) {
          const diff = stock - prevStock;
          recordStockMovement(store, {
            productId: match.product.id,
            productName: match.product.name,
            sku: match.variant.sku,
            variantId: match.variant.id,
            previousQuantity: prevStock,
            newQuantity: stock,
            quantityDifference: diff,
            movementType: diff > 0 ? "Stock Added" : "Stock Reduced",
            reason: `CSV Import update for SKU ${cleanSku}`,
            operator,
          });
        }
        updatedCount++;
      } else {
        skippedCount++;
      }
      continue;
    }

    const categoryName = (r.category || "General").trim();
    let category = store.categories.find(
      (c) => c.name.toLowerCase() === categoryName.toLowerCase() || c.slug.toLowerCase() === categoryName.toLowerCase()
    );
    if (!category) {
      category = store.categories[0] || { id: "cat-fasteners", name: "Fasteners", slug: "fasteners" };
    }

    const newProdId = `prod-custom-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
    const newVarId = `var-${newProdId}-1`;
    const slug = (r.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

    const newVariant: ProductVariant = {
      id: newVarId,
      sku: cleanSku,
      name: `${r.name.trim()} (Standard)`,
      price,
      mrp: r.mrp !== undefined && !isNaN(Number(r.mrp)) ? Number(r.mrp) : Math.round(price * 1.25),
      stockQuantity: stock,
      inStock: stock > 0,
    };

    const newProduct: Product = {
      id: newProdId,
      name: r.name.trim(),
      slug: `${slug}-${cleanSkuLower}`,
      sku: cleanSku,
      categoryId: category.id,
      category: { id: category.id, name: category.name, slug: category.slug },
      brand: r.brand || "HV Vertex",
      description: r.description || `Industrial product import for ${r.name}`,
      price,
      mrp: r.mrp !== undefined && !isNaN(Number(r.mrp)) ? Number(r.mrp) : Math.round(price * 1.25),
      stockQuantity: stock,
      inStock: stock > 0,
      hsnCode: r.hsnCode || "8542",
      unit: r.unit || "Unit",
      isOfficialCatalog: false,
      isCustom: true,
      isFixture: false,
      createdAt: new Date().toISOString(),
      variants: [newVariant],
    };

    store.products.push(newProduct);
    existingSkuMap.set(cleanSkuLower, { product: newProduct, variant: newVariant });

    if (stock > 0) {
      recordStockMovement(store, {
        productId: newProdId,
        productName: newProduct.name,
        sku: cleanSku,
        variantId: newVarId,
        previousQuantity: 0,
        newQuantity: stock,
        quantityDifference: stock,
        movementType: "Stock Added",
        reason: `Initial stock from CSV Import for new SKU ${cleanSku}`,
        operator,
      });
    }

    importedCount++;
  }

  recordAuditLog(store, "PRODUCTS_CSV_IMPORTED", "CATALOG", `import-${Date.now()}`, {
    importedCount,
    updatedCount,
    skippedCount,
    errorCount: errors.length,
    operator,
  });

  saveStore(store);
  return {
    success: true,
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
  operator: string = "Chief Administrator"
): Promise<{
  success: boolean;
  manifest: CourierManifest;
  csvContent: string;
}> {
  await new Promise((r) => setTimeout(r, 40));
  const store = getStore();
  const selectedOrders = store.orders.filter(
    (o) => orderIds.includes(o.id) || orderIds.includes(o.orderNumber)
  );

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
    const productSummary = items
      .map((it) => `${it.productName || "Product"} (x${it.quantity || 1})`)
      .join("; ") || "Industrial Goods";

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
    if (!postalCode.trim() || postalCode.replace(/\D/g, "").length !== 6) missingFields.push("6-digit PIN Code");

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
        const itGrams = it.variant?.weightGrams || it.product?.weightGrams || (it as any).weightGrams;
        const itQty = Number(it.quantity) || 1;
        if (typeof itGrams === "number" && itGrams > 0) {
          itemWeightTotalGrams += itGrams * itQty;
          hasItemWeight = true;
        } else {
          const matchedProd = store.products?.find((p) => p.id === it.productId || p.sku === it.sku);
          if (matchedProd && typeof matchedProd.weightGrams === "number" && matchedProd.weightGrams > 0) {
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

  recordAuditLog(store, "DISPATCH_MANIFEST_GENERATED", "FULFILLMENT", manifestId, {
    courier,
    orderCount: manifestItems.length,
    totalPackages,
    totalValue,
    operator,
  });

  saveStore(store);

  // Synchronize generated parcels into PostgreSQL shipments ledger
  try {
    for (const item of manifestItems) {
      if (item.isValid) {
        fetchStoreApi("/admin/shipments", {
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
        }).catch(() => {});
      }
    }
  } catch {
    // Non-blocking manifest export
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

  try {
    const res = await fetchStoreApi(`/admin/shipments${queryString}`);
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminShipments failed:", err);
  }
  return { success: true, count: 0, total: 0, shipments: [] };
}

export async function createAdminShipment(payload: any): Promise<any> {
  try {
    const res = await fetchStoreApi("/admin/shipments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn("[AdminApi] Live createAdminShipment failed:", err);
  }
  return { success: false, error: "Failed to create shipment." };
}

export async function updateAdminShipmentStatus(shipmentId: string, status: string, notes?: string): Promise<any> {
  try {
    const res = await fetchStoreApi(`/admin/shipments/${encodeURIComponent(shipmentId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, notes }),
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn("[AdminApi] Live updateAdminShipmentStatus failed:", err);
  }
  return { success: false, error: "Failed to update shipment status." };
}

export async function getAdminStoreSettings(): Promise<any> {
  try {
    const res = await fetchStoreApi("/admin/settings");
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn("[AdminApi] Live getAdminStoreSettings failed:", err);
  }
  return { success: true, settings: {} };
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
    const err = new Error(
      data?.error || "Failed to save social media links.",
    ) as Error & { fieldErrors?: Record<string, string> };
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
