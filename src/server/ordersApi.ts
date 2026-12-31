import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  handleLoginStep1,
  handleVerify2Fa,
  handleResend2Fa,
  handleLogout,
  handleForgotPassword,
  handleResetPassword,
  handleChangePassword,
  handleDirectLogin,
  sanitizeUser,
  SESSION_TTL_SECONDS,
} from "./authServerApi";
import { sendOrderNotificationEmail, getEmailProviderStatus } from "./email/emailService";
import { calculateOrderTotals, isSandboxPaymentOption } from "./orderPricing";
import {
  getCustomerDirectory,
  getCustomerDetails,
  getCustomerDirectoryAsync,
  getCustomerDetailsAsync,
} from "./customersServerApi";
import * as userRepo from "./db/repositories/userRepository";
import * as sessionRepo from "./db/repositories/sessionRepository";
import * as auditLogRepo from "./db/repositories/auditLogRepository";
import {
  requireAdmin,
  extractToken,
  createAuthErrorResponse,
  getCorsHeaders,
  CORS_HEADERS,
  SECURITY_HEADERS,
  isAllowedOrigin,
  createOptionsPreflightResponse,
  validateCookieCsrfRequest,
  isTrustProxyEnabled,
  buildStandardRequestFromNode as buildSharedStandardRequestFromNode,
  resolveNodeRequestProtocol,
  getClientIp,
  logAndSanitizeError,
} from "./middleware/authMiddleware";
import { normalizeAdminPagination, testConnection } from "./db";
import {
  checkAndConsumeRateLimit,
  checkAndConsumeRateLimitAsync,
  createRateLimitResponse,
} from "./middleware/rateLimit";
import * as orderRepo from "./db/repositories/orderRepository";
import * as paymentRepo from "./db/repositories/paymentRepository";
import { handleCatalogFetchApi } from "./catalogApi";
import { handleInventoryFetchApi } from "./inventoryApi";
import { safeDecodeURIComponent } from "../lib/urlSafety";
import { handleAddressAuditFetchApi } from "./addressAuditApi";
import { handlePaymentsFetchApi } from "./paymentsApi";

function sanitizeSessionInfo(session: any) {
  if (!session) return undefined;
  return {
    id: session.id,
    userId: session.userId,
    role: session.role,
    expiresAt: session.expiresAt,
    createdAt: session.createdAt,
    lastActiveAt: session.lastActiveAt,
  };
}
import { handleAdminModulesFetchApi } from "./adminModulesApi";
import { handleAnalyticsFetchApi } from "./analyticsApi";
import { setRuntimeEnv, getEnvVar } from "./db/config";
import { verifyAdminDatabaseStartup } from "./db/startupCheck";
import { isAbortError } from "../lib/error-capture";

export interface OrderLineItem {
  id: string;
  orderId?: string | undefined;
  productId?: string | undefined;
  slug?: string | undefined;
  category?: string | undefined;
  productName: string;
  name?: string | undefined;
  sku: string;
  variantId?: string | undefined;
  variantName?: string | undefined;
  packSize?: string | undefined;
  variant?: string | undefined;
  quantity: number;
  unitPrice: number;
  price: number;
  lineTotal: number;
  total?: number | undefined;
}

export interface StoredOrder {
  id: string;
  orderNumber: string;
  createdAt: string;
  date: string;
  updatedAt?: string | undefined;
  userId?: string | undefined;
  customerId?: string | undefined;
  customerName: string;
  name?: string | undefined;
  customerEmail: string;
  email?: string | undefined;
  customerPhone: string;
  phone?: string | undefined;
  company?: string | undefined;
  gstin?: string | undefined;
  shippingAddress: {
    recipientName?: string | undefined;
    fullName?: string | undefined;
    company?: string | undefined;
    addressLine1?: string | undefined;
    line1?: string | undefined;
    addressLine2?: string | undefined;
    line2?: string | undefined;
    city: string;
    state: string;
    postalCode: string;
    phone?: string | undefined;
    country?: string | undefined;
  };
  billingAddress?: Record<string, unknown> | undefined;
  shippingCity: string;
  shippingState: string;
  shippingPostalCode: string;
  shippingRecipient: string;
  shippingPhone: string;
  shippingLine1: string;
  shippingLine2?: string | undefined;
  shippingCountry?: string | undefined;
  items: OrderLineItem[];
  lines: Record<string, unknown>[];
  subtotal: number;
  shippingFee: number;
  shippingAmount: number;
  shipping: number;
  taxAmount: number;
  taxTotal: number;
  discountAmount: number;
  discount: number;
  couponCode?: string | undefined;
  coupon?: string | undefined;
  totalAmount: number;
  total: number;
  paymentMethod: string;
  payment: string;
  paymentStatus: string;
  transactionReference?: string | undefined;
  orderStatus: string;
  status: string;
  carrier?: string | undefined;
  trackingNumber?: string | undefined;
  tracking?: string | undefined;
  notes?: string | undefined;
  adminNotes?: string | undefined;
  refundAmount?: number | undefined;
  replacement?: string | undefined;
  deliveredAt?: string | undefined;
  cancellationReason?: string | undefined;
}

export interface RawOrderItemInput {
  id?: string;
  key?: string;
  orderId?: string;
  productId?: string;
  slug?: string;
  category?: string;
  productName?: string;
  name?: string;
  sku?: string;
  variantId?: string;
  variantName?: string;
  packSize?: string;
  variant?: string;
  quantity?: number;
  unitPrice?: number;
  price?: number;
  lineTotal?: number;
  total?: number;
}

export interface RawOrderInput {
  id?: string;
  orderNumber?: string;
  userId?: string;
  customerId?: string;
  customerName?: string;
  name?: string;
  customerEmail?: string;
  email?: string;
  customerPhone?: string;
  phone?: string;
  company?: string;
  gstin?: string;
  addressLine1?: string;
  line1?: string;
  street?: string;
  addressLine2?: string;
  line2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  pin?: string;
  country?: string;
  address?: string;
  shippingAddress?: any;
  shippingRecipient?: string;
  shippingPhone?: string;
  shippingCountry?: string;
  items?: RawOrderItemInput[];
  lines?: RawOrderItemInput[];
  subtotal?: number;
  shippingFee?: number;
  shippingAmount?: number;
  shipping?: number;
  taxAmount?: number;
  taxTotal?: number;
  discountAmount?: number;
  discount?: number;
  couponCode?: string;
  coupon?: string;
  totalAmount?: number;
  total?: number;
  paymentMethod?: string;
  payment?: string;
  paymentStatus?: string;
  transactionReference?: string;
  orderStatus?: string;
  status?: string;
  carrier?: string;
  trackingNumber?: string;
  tracking?: string;
  notes?: string;
  adminNotes?: string;
  replacement?: string;
  deliveredAt?: string;
  cancellationReason?: string;
  refundAmount?: number;
  createdAt?: string;
  date?: string;
}

export interface OrderStatusUpdates {
  orderStatus?: string;
  status?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  transactionReference?: string;
  carrier?: string;
  trackingNumber?: string;
  tracking?: string;
  notes?: string;
  adminNotes?: string;
  refundAmount?: number | string;
  cancellationReason?: string | undefined;
}

const DATA_DIR = path.resolve(process.cwd(), "data");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");

function ensureDataStorage(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(ORDERS_FILE)) {
      fs.writeFileSync(ORDERS_FILE, JSON.stringify([], null, 2), "utf-8");
    }
  } catch (err) {
    console.error("[OrdersAPI] Error ensuring data directory/file:", err);
  }
}

export function readAllOrders(): StoredOrder[] {
  ensureDataStorage();
  try {
    const raw = fs.readFileSync(ORDERS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("[OrdersAPI] Error reading orders file:", err);
    return [];
  }
}

export function writeAllOrders(orders: StoredOrder[]): void {
  ensureDataStorage();
  const tmpFile = ORDERS_FILE + ".tmp." + Date.now();
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(orders, null, 2), "utf-8");
    fs.renameSync(tmpFile, ORDERS_FILE);
  } catch (err) {
    console.error("[OrdersAPI] Error atomically writing orders file:", err);
    try {
      fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2), "utf-8");
    } catch (e2) {
      console.error("[OrdersAPI] Fallback direct write failed:", e2);
    }
  }
}

export function createOrder(raw: RawOrderInput): {
  success: boolean;
  order?: StoredOrder;
  error?: string;
} {
  if (!raw) return { success: false, error: "No order data provided" };

  const id = String(
    raw.id || raw.orderNumber || `HV-${randomBytes(4).toString("hex").toUpperCase()}`,
  );
  const orders = readAllOrders();

  // Check duplicate ID
  const existing = orders.find((o) => o.id === id || o.orderNumber === id);
  if (existing) {
    return {
      success: false,
      error: "Duplicate order: order with this ID already exists",
      order: existing,
    };
  }

  // Parse address fields
  let line1 = String(raw.addressLine1 || raw.line1 || raw.street || "");
  let city = String(raw.city || "");
  let state = String(raw.state || "");
  let pin = String(raw.postalCode || raw.pin || "");

  if ((!line1 || !city || !state || !pin) && typeof raw.address === "string") {
    const splitLines = raw.address.split(/\r?\n/);
    const lineZero = splitLines[0];
    const lineOne = splitLines[1];
    if (splitLines.length >= 2 && lineZero !== undefined && lineOne !== undefined) {
      line1 = lineZero.trim();
      const match = lineOne.match(/^([^,]+),\s*([^-–]+)[-–]\s*(\d{6})/);
      const matchCity = match?.[1];
      const matchState = match?.[2];
      const matchPin = match?.[3];
      if (match && matchCity && matchState && matchPin) {
        city = matchCity.trim();
        state = matchState.trim();
        pin = matchPin.trim();
      } else {
        line1 = raw.address;
      }
    } else {
      line1 = raw.address;
    }
  }

  const customerName = String(raw.customerName || raw.name || "Valued Customer");
  const customerEmail = String(raw.customerEmail || raw.email || "");
  const customerPhone = String(raw.customerPhone || raw.phone || "");
  const company = String(raw.company || "");
  const gstin = String(raw.gstin || "");

  // Parse items
  const sourceLines: RawOrderItemInput[] =
    Array.isArray(raw.items) && raw.items.length > 0
      ? raw.items
      : Array.isArray(raw.lines)
        ? raw.lines
        : [];
  const items: OrderLineItem[] = sourceLines.map((it: RawOrderItemInput, idx: number) => {
    const rawQty = Number(it.quantity || 1);
    const qty = Math.min(1000, Math.max(1, isNaN(rawQty) ? 1 : rawQty));
    const unitPrice = Number(it.unitPrice ?? it.price ?? 1);
    const prodName = String(it.productName || it.name || "Industrial Component");
    const sku = String(it.sku || it.slug || "SKU-" + (it.slug || idx + 1));
    const variantName = String(it.variantName || it.variant || it.packSize || "Standard");
    return {
      id: String(it.id || it.key || "item-" + (idx + 1)),
      orderId: id,
      productId: String(it.productId || it.slug || ""),
      productName: prodName,
      name: prodName,
      sku,
      variantId: String(it.variantId || it.variant || ""),
      variantName,
      packSize: variantName,
      variant: variantName,
      quantity: qty,
      unitPrice,
      price: unitPrice,
      lineTotal: unitPrice * qty,
      total: unitPrice * qty,
    };
  });

  const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
  const { shippingFee, discountAmount, taxAmount, totalAmount } = calculateOrderTotals({
    subtotal,
    discountAmount: 0,
  });

  // Determine initial status:
  // Payments: do not mark pending/demo payment as CAPTURED/PAID
  const rawPayStatus = String(raw.paymentStatus || "PENDING");
  let paymentStatus = "PENDING";
  if (rawPayStatus.toUpperCase().includes("CAPTURED") || rawPayStatus.toUpperCase() === "PAID") {
    paymentStatus = "CAPTURED";
  } else if (rawPayStatus.toUpperCase().includes("FAIL")) {
    paymentStatus = "FAILED";
  }

  // Order status
  const rawStatus = String(raw.orderStatus || raw.status || "PENDING").toUpperCase();
  const orderStatus = ["CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED"].includes(
    rawStatus,
  )
    ? rawStatus
    : "PENDING";

  const now = new Date().toISOString();
  const createdAt = String(raw.createdAt || raw.date || now);

  const matchedUser: any = null;
  const resolvedCustomerId =
    (raw.customerId as string) || (raw.userId as string) || matchedUser?.id;
  const resolvedCustomerName = customerName || matchedUser?.name || "Customer";

  const newOrder: StoredOrder = {
    id,
    orderNumber: id,
    createdAt,
    date: createdAt,
    updatedAt: now,
    userId: resolvedCustomerId || undefined,
    customerId: resolvedCustomerId || undefined,
    customerName: resolvedCustomerName,
    name: resolvedCustomerName,
    customerEmail,
    email: customerEmail,
    customerPhone,
    phone: customerPhone,
    company: company || undefined,
    gstin: gstin || undefined,
    shippingAddress: {
      recipientName: customerName,
      fullName: customerName,
      line1,
      addressLine1: line1,
      city: city || "Bengaluru",
      state: state || "Karnataka",
      postalCode: pin || "560100",
      phone: customerPhone,
      country: "India",
      ...(company ? { company } : {}),
    },
    shippingCity: city || "Bengaluru",
    shippingState: state || "Karnataka",
    shippingPostalCode: pin || "560100",
    shippingRecipient: customerName,
    shippingPhone: customerPhone,
    shippingLine1: line1,
    shippingCountry: "India",
    items,
    lines:
      (raw.lines as unknown as Record<string, unknown>[]) ||
      items.map((it) => ({
        key: it.id,
        slug: it.productId,
        name: it.productName,
        variant: it.variantName,
        quantity: it.quantity,
        price: it.price,
        sku: it.sku,
      })),
    subtotal,
    shippingFee,
    shippingAmount: shippingFee,
    shipping: shippingFee,
    taxAmount,
    taxTotal: taxAmount,
    discountAmount,
    discount: discountAmount,
    couponCode: raw.couponCode || raw.coupon || undefined,
    coupon: raw.couponCode || raw.coupon || undefined,
    totalAmount,
    total: totalAmount,
    paymentMethod: String(raw.paymentMethod || raw.payment || "UPI"),
    payment: String(raw.payment || raw.paymentMethod || "UPI"),
    paymentStatus,
    transactionReference: raw.transactionReference ? String(raw.transactionReference) : undefined,
    orderStatus,
    status: orderStatus,
    carrier: raw.carrier ? String(raw.carrier) : undefined,
    trackingNumber:
      raw.trackingNumber || raw.tracking ? String(raw.trackingNumber || raw.tracking) : undefined,
    tracking:
      raw.trackingNumber || raw.tracking ? String(raw.trackingNumber || raw.tracking) : undefined,
    notes: raw.notes ? String(raw.notes) : undefined,
    adminNotes: raw.adminNotes ? String(raw.adminNotes) : undefined,
  };

  orders.unshift(newOrder);
  writeAllOrders(orders);
  return { success: true, order: newOrder };
}

export async function handleCreateOrderAsync(raw: RawOrderInput): Promise<{
  success: boolean;
  order?: StoredOrder;
  error?: string;
}> {
  if (!raw) return { success: false, error: "No order data provided" };

  const currentCashfreeEnv = (getEnvVar("CASHFREE_ENV") || process.env["CASHFREE_ENV"] || "sandbox")
    .toLowerCase()
    .trim();
  if (
    currentCashfreeEnv === "production" &&
    isSandboxPaymentOption(raw.paymentMethod || raw.payment)
  ) {
    return {
      success: false,
      error: "Sandbox payment option is not allowed when CASHFREE_ENV=production.",
    };
  }

  // Parse address fields
  let line1 = String(raw.addressLine1 || raw.line1 || raw.street || "");
  let city = String(raw.city || "");
  let state = String(raw.state || "");
  let pin = String(raw.postalCode || raw.pin || "");

  if ((!line1 || !city || !state || !pin) && typeof raw.address === "string") {
    const splitLines = raw.address.split(/\r?\n/);
    const lineZero = splitLines[0];
    const lineOne = splitLines[1];
    if (splitLines.length >= 2 && lineZero !== undefined && lineOne !== undefined) {
      line1 = lineZero.trim();
      const match = lineOne.match(/^([^,]+),\s*([^-–]+)[-–]\s*(\d{6})/);
      const matchCity = match?.[1];
      const matchState = match?.[2];
      const matchPin = match?.[3];
      if (match && matchCity && matchState && matchPin) {
        city = matchCity.trim();
        state = matchState.trim();
        pin = matchPin.trim();
      } else {
        line1 = raw.address;
      }
    } else {
      line1 = raw.address;
    }
  }

  const customerName = String(raw.customerName || raw.name || "Valued Customer");
  const customerEmail = String(raw.customerEmail || raw.email || "");
  const customerPhone = String(raw.customerPhone || raw.phone || "");

  // Parse items
  const sourceLines: RawOrderItemInput[] =
    Array.isArray(raw.items) && raw.items.length > 0
      ? raw.items
      : Array.isArray(raw.lines)
        ? raw.lines
        : [];

  for (const [idx, it] of sourceLines.entries()) {
    const rawQty = Number(it.quantity);
    if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 1000) {
      return {
        success: false,
        error: `Invalid quantity for item '${String(it.sku || it.productName || idx + 1)}': must be an integer between 1 and 1000.`,
      };
    }
  }

  const items = sourceLines.map((it: RawOrderItemInput, idx: number) => {
    const qty = Number(it.quantity);
    const unitPrice = Number(it.unitPrice ?? it.price ?? 0);
    return {
      productId: it.productId,
      productName: String(it.productName || it.name || "Fastener Product"),
      variantId: it.variantId,
      variantName: it.variantName || it.variant,
      sku: String(it.sku || `SKU-${idx + 1}`),
      packSize: it.packSize || it.variant || "Pack of 100",
      quantity: qty,
      unitPrice,
    };
  });

  const orderId = String(
    raw.id || raw.orderNumber || `HV-${randomBytes(4).toString("hex").toUpperCase()}`,
  );

  try {
    const dbResult = await orderRepo.createOrderInDb({
      id: orderId,
      orderNumber: raw.orderNumber || orderId,
      customerId: raw.customerId || raw.userId,
      customerName,
      customerEmail,
      customerPhone,
      company: raw.company,
      gstin: raw.gstin,
      shippingAddress: {
        recipientName:
          (raw as any).shippingRecipient || raw.shippingAddress?.recipientName || customerName,
        line1: line1 || "Industrial Area",
        line2: raw.addressLine2 || raw.line2 || raw.shippingAddress?.line2,
        city: city || "Bangalore",
        state: state || "Karnataka",
        postalCode: pin || "560058",
        phone: (raw as any).shippingPhone || raw.shippingAddress?.phone || customerPhone,
        country: (raw as any).shippingCountry || raw.shippingAddress?.country || "India",
      },
      items,
      couponCode: raw.couponCode || raw.coupon,
      paymentMethod: raw.paymentMethod || raw.payment || "UPI",
      transactionReference: raw.transactionReference,
      notes: raw.notes || raw.adminNotes,
    });

    if (dbResult.success && dbResult.order) {
      // Asynchronously trigger customer order confirmation email via SMTP
      sendOrderNotificationEmail({
        to: dbResult.order.customerEmail,
        orderNumber: dbResult.order.orderNumber,
        customerName: dbResult.order.customerName,
        totalAmount: Number(dbResult.order.totalAmount || dbResult.order.total || 0),
        status: dbResult.order.orderStatus || dbResult.order.status || "CONFIRMED",
        itemsCount: (dbResult.order.items || []).length,
        paymentMethod: dbResult.order.paymentMethod,
      }).catch((emailErr) => {
        console.warn(
          "[OrdersApi] Order notification email non-fatal dispatch warning:",
          emailErr?.message || emailErr,
        );
      });

      return dbResult;
    }

    if (dbResult.error) {
      return dbResult;
    }
  } catch (dbErr: any) {
    console.error("[OrdersApi] PostgreSQL order creation error:", dbErr?.message || dbErr);
    return {
      success: false,
      error: "Failed to persist order in database.",
    };
  }

  return {
    success: false,
    error: "Failed to persist order in database.",
  };
}

export function updateOrderStatus(
  id: string,
  updates: OrderStatusUpdates,
): { success: boolean; order?: StoredOrder; error?: string } {
  const orders = readAllOrders();
  const idx = orders.findIndex((o) => o.id === id || o.orderNumber === id);
  if (idx === -1) {
    return { success: false, error: "Order not found: " + id };
  }

  const existing = orders[idx];
  if (!existing) {
    return { success: false, error: "Order not found: " + id };
  }
  const nextStatus = updates.orderStatus || updates.status || existing.orderStatus;
  const nextPaymentStatus = updates.paymentStatus || existing.paymentStatus;
  const nextCarrier = updates.carrier !== undefined ? updates.carrier : existing.carrier;
  const nextTracking =
    updates.trackingNumber !== undefined
      ? updates.trackingNumber
      : updates.tracking !== undefined
        ? updates.tracking
        : existing.trackingNumber;
  const nextNotes =
    updates.notes !== undefined
      ? updates.notes
      : updates.adminNotes !== undefined
        ? updates.adminNotes
        : existing.notes;
  const nextRefund =
    updates.refundAmount !== undefined ? Number(updates.refundAmount) : existing.refundAmount;

  const updated: StoredOrder = {
    ...existing,
    orderStatus: nextStatus,
    status: nextStatus,
    paymentStatus: nextPaymentStatus,
    carrier: nextCarrier || undefined,
    trackingNumber: nextTracking || undefined,
    tracking: nextTracking || undefined,
    notes: nextNotes || undefined,
    adminNotes: nextNotes || undefined,
    refundAmount: nextRefund !== undefined ? nextRefund : undefined,
    updatedAt: new Date().toISOString(),
  };

  orders[idx] = updated;
  writeAllOrders(orders);
  return { success: true, order: updated };
}

export function buildSessionCookieHeader(
  token: string,
  reqOrRequest?: Request | IncomingMessage,
): string {
  const isProd = (process.env["NODE_ENV"] || "").toLowerCase().trim() === "production";
  let isHttps = isProd;
  if (!isHttps && reqOrRequest) {
    const trustProxy = isTrustProxyEnabled();
    if (reqOrRequest instanceof Request) {
      isHttps =
        reqOrRequest.url.startsWith("https://") ||
        (trustProxy && reqOrRequest.headers.get("x-forwarded-proto") === "https");
    } else {
      const proto = reqOrRequest.headers?.["x-forwarded-proto"];
      isHttps =
        (trustProxy && proto === "https") || Boolean((reqOrRequest.socket as any)?.encrypted);
    }
  }
  return `vertex_admin_session_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${isHttps ? "; Secure" : ""}`;
}

export function buildClearSessionCookieHeader(reqOrRequest?: Request | IncomingMessage): string {
  const isProd = (process.env["NODE_ENV"] || "").toLowerCase().trim() === "production";
  let isHttps = isProd;
  if (!isHttps && reqOrRequest) {
    const trustProxy = isTrustProxyEnabled();
    if (reqOrRequest instanceof Request) {
      isHttps =
        reqOrRequest.url.startsWith("https://") ||
        (trustProxy && reqOrRequest.headers.get("x-forwarded-proto") === "https");
    } else {
      const proto = reqOrRequest.headers?.["x-forwarded-proto"];
      isHttps =
        (trustProxy && proto === "https") || Boolean((reqOrRequest.socket as any)?.encrypted);
    }
  }
  return `vertex_admin_session_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps ? "; Secure" : ""}`;
}

const CUSTOMER_ROLE_RANK: Record<string, number> = {
  CUSTOMER: 0,
  USER: 0,
  ADMIN: 1,
  SUPER_ADMIN: 2,
};

function sanitizeCustomerPatchPayload(rawBody: any): {
  patch: userRepo.UpdateUserProfileInput;
  error?: string;
} {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { patch: {}, error: "Invalid customer update payload." };
  }
  const patch: userRepo.UpdateUserProfileInput = {};
  if (typeof rawBody.name === "string") patch.name = rawBody.name;
  if (typeof rawBody.fullName === "string") patch.fullName = rawBody.fullName;
  if (typeof rawBody.phone === "string") patch.phone = rawBody.phone;
  if (typeof rawBody.company === "string" || rawBody.company === null)
    patch.company = rawBody.company ?? "";
  if (typeof rawBody.companyName === "string" || rawBody.companyName === null)
    patch.companyName = rawBody.companyName ?? "";
  if (typeof rawBody.gstin === "string" || rawBody.gstin === null)
    patch.gstin = rawBody.gstin ?? "";
  if (rawBody.role !== undefined) {
    const normalizedRole = String(rawBody.role || "")
      .trim()
      .toUpperCase();
    if (!["CUSTOMER", "ADMIN", "SUPER_ADMIN"].includes(normalizedRole)) {
      return { patch: {}, error: "Invalid role value." };
    }
    patch.role = normalizedRole as NonNullable<userRepo.UpdateUserProfileInput["role"]>;
  }
  if (rawBody.status !== undefined) {
    const normalizedStatus = String(rawBody.status || "")
      .trim()
      .toUpperCase();
    if (!["ACTIVE", "INACTIVE", "SUSPENDED"].includes(normalizedStatus)) {
      return { patch: {}, error: "Invalid status value." };
    }
    patch.status = normalizedStatus as NonNullable<userRepo.UpdateUserProfileInput["status"]>;
  }
  if (typeof rawBody.isActive === "boolean") {
    patch.isActive = rawBody.isActive;
  }
  return { patch };
}

async function applyCustomerPatchWithRbac(
  customerId: string,
  body: any,
  auth: { user: { id: string; email: string; role?: string } },
): Promise<{ status: number; payload: Record<string, any> }> {
  const { patch, error } = sanitizeCustomerPatchPayload(body);
  if (error) {
    return { status: 400, payload: { success: false, error } };
  }

  let target = await userRepo.findUserById(customerId);
  if (!target && customerId.includes("@")) {
    target = await userRepo.findUserByEmail(customerId);
  }
  if (!target) {
    return { status: 404, payload: { success: false, error: `Customer not found: ${customerId}` } };
  }

  const actorRole = String(auth.user.role || "").toUpperCase();
  const prevRole = String(target.role || "CUSTOMER").toUpperCase();
  const isRoleChange = patch.role !== undefined && patch.role !== prevRole;

  if (isRoleChange) {
    if (actorRole !== "SUPER_ADMIN") {
      return {
        status: 403,
        payload: { success: false, error: "Only SUPER_ADMIN may change user roles." },
      };
    }
    if (prevRole === "SUPER_ADMIN" && target.id !== auth.user.id) {
      return {
        status: 403,
        payload: { success: false, error: "Cannot change the role of another SUPER_ADMIN." },
      };
    }
  }

  const updated = await userRepo.updateUserProfile(target.id, patch, true);
  if (!updated) {
    return { status: 404, payload: { success: false, error: `Customer not found: ${customerId}` } };
  }

  const nextRole = String(updated.role || prevRole).toUpperCase();
  const isSuspended =
    patch.status === "SUSPENDED" ||
    patch.isActive === false ||
    updated.status === "SUSPENDED" ||
    updated.isActive === false;
  const isRoleDowngrade = (CUSTOMER_ROLE_RANK[nextRole] ?? 0) < (CUSTOMER_ROLE_RANK[prevRole] ?? 0);

  if (isSuspended || isRoleDowngrade) {
    await sessionRepo.deleteUserSessions(target.id).catch(() => {});
  }

  await auditLogRepo
    .recordAuditLog({
      action: isRoleChange
        ? "CUSTOMER_ROLE_CHANGED"
        : patch.status
          ? "CUSTOMER_STATUS_CHANGED"
          : "CUSTOMER_UPDATED",
      entityType: "USER",
      entityId: target.id,
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      details: patch,
    })
    .catch(() => {});

  return {
    status: 200,
    payload: {
      success: true,
      customer: updated,
      message: "Customer updated successfully.",
    },
  };
}

export function handleViteMiddleware(req: IncomingMessage, res: ServerResponse): boolean {
  const rawUrl = req.url || "";
  const [rawPath, searchStr] = rawUrl.split("?");
  const pathname = rawPath || "";

  if (!pathname.startsWith("/api/")) {
    return false;
  }

  const rawOrigin = req.headers["origin"] ?? req.headers["Origin"];
  const originHeader = Array.isArray(rawOrigin) ? (rawOrigin[0] ?? null) : (rawOrigin ?? null);
  const corsHeaders = getCorsHeaders(req);

  // Handle preflight CORS
  if (req.method === "OPTIONS") {
    if (originHeader && !isAllowedOrigin(originHeader)) {
      res.writeHead(403, {
        ...corsHeaders,
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify({ success: false, error: "Origin not allowed." }));
      return true;
    }
    res.writeHead(204, { ...corsHeaders, "Content-Length": "0" });
    res.end();
    return true;
  }

  const csrfCheck = validateCookieCsrfRequest(req);
  if (!csrfCheck.allowed) {
    res.writeHead(csrfCheck.status, {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
    });
    res.end(JSON.stringify({ success: false, error: csrfCheck.error }));
    return true;
  }

  const isClientDisconnected = () => {
    return Boolean(
      res.writableEnded ||
      res.finished ||
      res.destroyed ||
      res.socket?.destroyed ||
      req.socket?.destroyed ||
      (res.socket && !res.socket.writable) ||
      (!req.readableEnded && (req.destroyed || Boolean((req as any).aborted))),
    );
  };

  const sendJson = (status: number, data: unknown) => {
    if (isClientDisconnected()) {
      return;
    }
    try {
      res.writeHead(status, {
        ...corsHeaders,
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(data));
    } catch {
      // Client closed or destroyed socket mid-write; safely ignore
    }
  };

  const readRawBody = (cb: (err: Error | null, rawBody: string) => void) => {
    if (req.destroyed || (req as any).aborted) {
      cb(new Error("aborted"), "");
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      cb(null, "");
      return;
    }

    let bodyStr = "";
    let settled = false;
    const settle = (err: Error | null, str: string) => {
      if (settled) return;
      settled = true;
      cb(err, str);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      bodyStr += chunk;
    });
    req.on("end", () => {
      settle(null, bodyStr);
    });
    req.on("error", (err: any) => {
      settle(err, "");
    });
    req.on("close", () => {
      if (!req.readableEnded) {
        settle(new Error("aborted"), "");
      }
    });
  };

  const readBodyJson = (cb: (err: Error | null, parsed: any) => void) => {
    readRawBody((err, raw) => {
      if (err) {
        if (isAbortError(err) || isClientDisconnected()) {
          return;
        }
        cb(err, null);
        return;
      }
      try {
        const parsed = JSON.parse(raw || "{}");
        cb(null, parsed);
      } catch (jsonErr: unknown) {
        cb(jsonErr instanceof Error ? jsonErr : new Error(String(jsonErr)), null);
      }
    });
  };

  const forwardToWebHandler = (handler: (req: Request) => Promise<Response | null>) => {
    readRawBody(async (err, bodyStr) => {
      if (err) {
        if (!isAbortError(err) && !isClientDisconnected()) {
          sendJson(400, { success: false, error: "Invalid request body." });
        }
        return;
      }
      try {
        const webReq = buildSharedStandardRequestFromNode(req, {
          urlPath: rawUrl || "/",
          defaultHost: "localhost:3001",
          body: req.method !== "GET" && req.method !== "HEAD" && bodyStr ? bodyStr : undefined,
        });
        const resp = await handler(webReq);
        if (isClientDisconnected()) {
          return;
        }
        if (resp) {
          const bodyData = await resp.text();
          if (isClientDisconnected()) {
            return;
          }
          const outHeaders: Record<string, string | string[]> = { ...corsHeaders };
          resp.headers.forEach((value, key) => {
            if (key.toLowerCase() !== "set-cookie") {
              outHeaders[key] = value;
            }
          });
          if (!outHeaders["content-type"] && !outHeaders["Content-Type"]) {
            outHeaders["Content-Type"] = "application/json; charset=utf-8";
          }
          const setCookies =
            typeof (resp.headers as any).getSetCookie === "function"
              ? ((resp.headers as any).getSetCookie() as string[])
              : [];
          if (setCookies.length > 0) {
            outHeaders["Set-Cookie"] = setCookies;
          } else {
            const singleCookie = resp.headers.get("set-cookie");
            if (singleCookie) {
              outHeaders["Set-Cookie"] = singleCookie;
            }
          }
          res.writeHead(resp.status, outHeaders);
          res.end(bodyData);
        } else {
          sendJson(404, { success: false, error: "Not found" });
        }
      } catch (handlerErr: unknown) {
        if (isAbortError(handlerErr) || isClientDisconnected()) {
          return;
        }
        sendJson(500, {
          success: false,
          error: logAndSanitizeError("OrdersApiForward", handlerErr, "Internal server error."),
        });
      }
    });
  };

  // 0. Liveness & Database Health Check (Vite)
  if (pathname === "/api/health" && req.method === "GET") {
    sendJson(200, { status: "ok", service: "admin" });
    return true;
  }
  if (pathname === "/api/health/db" && req.method === "GET") {
    (async () => {
      try {
        const dbHealth = await testConnection();
        sendJson(
          dbHealth.success ? 200 : 503,
          dbHealth.success ? { status: "ok" } : { status: "unavailable" },
        );
      } catch (err) {
        logAndSanitizeError("HealthDb", err, "Health check failed.");
        sendJson(503, { status: "unavailable" });
      }
    })();
    return true;
  }

  // 0a. Email Service Health & Status Check
  if (pathname === "/api/health/email" && req.method === "GET") {
    (async () => {
      try {
        const standardReq = buildSharedStandardRequestFromNode(req, {
          defaultHost: "localhost:3001",
        });
        const auth = await requireAdmin(standardReq);
        const status = getEmailProviderStatus();
        const ready = Boolean(
          (status.smtpConfigured && !status.smtpQuotaCircuitBreakerActive) ||
          status.resendConfigured,
        );
        if (!auth.authenticated) {
          sendJson(ready ? 200 : 503, { status: ready ? "ok" : "unavailable" });
          return;
        }
        sendJson(ready ? 200 : 503, { success: ready, ...status });
      } catch {
        sendJson(503, { status: "unavailable" });
      }
    })();
    return true;
  }

  // 0a1. Admin Dashboard Live Statistics (/api/admin/dashboard-stats)
  if (pathname === "/api/admin/dashboard-stats" && req.method === "GET") {
    (async () => {
      try {
        const standardReq = buildSharedStandardRequestFromNode(req, {
          defaultHost: "localhost:3001",
        });
        const auth = await requireAdmin(standardReq);
        if (!auth.authenticated) {
          sendJson(auth.status, { success: false, error: auth.error });
          return;
        }
        const stats = await orderRepo.getDashboardStatsAdmin();
        sendJson(200, { success: true, ...stats });
      } catch (err: any) {
        sendJson(500, {
          success: false,
          error: logAndSanitizeError("OrdersApi", err, "Failed to load dashboard statistics."),
        });
      }
    })();
    return true;
  }

  // 0b. Catalog routes (Vite Middleware: /api/categories, /api/products, /api/variants)
  if (
    pathname.startsWith("/api/categories") ||
    pathname.startsWith("/api/products") ||
    pathname.startsWith("/api/variants")
  ) {
    forwardToWebHandler(handleCatalogFetchApi);
    return true;
  }

  // 0c. Inventory routes (Vite Middleware: /api/inventory)
  if (pathname.startsWith("/api/inventory")) {
    forwardToWebHandler(handleInventoryFetchApi);
    return true;
  }

  // 0d. PostgreSQL Addresses, Profile & Audit routes (/api/addresses, /api/account/profile, /api/profile, /api/audit-logs)
  if (
    pathname.startsWith("/api/addresses") ||
    pathname.startsWith("/api/account/profile") ||
    pathname.startsWith("/api/profile") ||
    pathname.startsWith("/api/audit-logs")
  ) {
    forwardToWebHandler(handleAddressAuditFetchApi);
    return true;
  }

  // 0e. Admin Payments, Cancellations, Claims, Replacements & Refunds routes (no Checkout/Webhooks in Admin)
  if (
    pathname.startsWith("/api/admin/payments") ||
    pathname.startsWith("/api/admin/cancellation") ||
    pathname.startsWith("/api/admin/cancellations") ||
    pathname.startsWith("/api/admin/claims/evidence/") ||
    pathname.startsWith("/api/admin/damage-claims") ||
    pathname.startsWith("/api/admin/replacements") ||
    pathname.startsWith("/api/admin/refunds")
  ) {
    forwardToWebHandler(handlePaymentsFetchApi);
    return true;
  }

  // 0f. Admin & Store Modules (Coupons, Quotes, Reviews, Newsletter, Shipments, Settings, Messages)
  if (
    pathname.startsWith("/api/admin/coupons") ||
    pathname.startsWith("/api/admin/quotes") ||
    pathname.startsWith("/api/admin/reviews") ||
    pathname.startsWith("/api/admin/newsletter") ||
    pathname.startsWith("/api/admin/shipments") ||
    pathname.startsWith("/api/admin/settings") ||
    pathname.startsWith("/api/admin/messages") ||
    pathname === "/api/store-info" ||
    pathname.startsWith("/api/coupons") ||
    pathname.startsWith("/api/quotes") ||
    pathname.startsWith("/api/rfq") ||
    pathname.startsWith("/api/customer/quotes") ||
    pathname.startsWith("/api/newsletter") ||
    Boolean(pathname.match(/^\/api\/products\/[^/]+\/reviews/))
  ) {
    forwardToWebHandler(handleAdminModulesFetchApi);
    return true;
  }

  // 0g. Admin Analytics & Reports routes (/api/admin/analytics/*)
  if (pathname.startsWith("/api/admin/analytics")) {
    forwardToWebHandler(handleAnalyticsFetchApi);
    return true;
  }

  // 1. Admin Auth routes (Vite Middleware) — ADMIN role only, isolated cookie vertex_admin_session_token
  if (pathname.startsWith("/api/auth")) {
    const clientIp = getClientIp(req);
    const userAgent = (req.headers["user-agent"] as string) || "";

    if (pathname === "/api/auth/login" && req.method === "POST") {
      readBodyJson(async (err, body) => {
        if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
        const result = await handleDirectLogin(body, clientIp, userAgent);
        sendJson(403, { success: false, error: result.error });
      });
      return true;
    }

    const buildStandardRequestFromNode = (nodeReq: IncomingMessage, urlPath: string): Request =>
      buildSharedStandardRequestFromNode(nodeReq, {
        urlPath: nodeReq.url || urlPath,
        defaultHost: "localhost:3001",
      });

    if (pathname === "/api/auth/me" && req.method === "GET") {
      (async () => {
        try {
          const standardReq = buildStandardRequestFromNode(req, "/api/auth/me");
          const auth = await requireAdmin(standardReq);
          if (!auth.authenticated) {
            sendJson(auth.status, { success: false, error: auth.error });
            return;
          }
          sendJson(200, {
            success: true,
            user: sanitizeUser(auth.user),
            session: sanitizeSessionInfo(auth.session),
          });
        } catch (err: unknown) {
          sendJson(500, {
            success: false,
            error: logAndSanitizeError("OrdersApi", err, "Internal server error."),
          });
        }
      })();
      return true;
    }

    if (pathname === "/api/auth/login-step1" && req.method === "POST") {
      const rl = checkAndConsumeRateLimit("admin_login_step1", clientIp);
      if (!rl.allowed) {
        res.setHeader?.("Retry-After", String(Math.max(1, rl.retryAfterSeconds ?? 60)));
        sendJson(429, { success: false, error: "Too many requests. Please try again later." });
        return true;
      }
      res.setTimeout?.(60_000);
      readBodyJson(async (err, body) => {
        if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
        const result = await handleLoginStep1(body, clientIp);
        const statusCode = result.success
          ? 200
          : (result as any).statusCode === 503
            ? 503
            : result.error?.includes("Administrator")
              ? 403
              : 401;
        sendJson(statusCode, result);
      });
      return true;
    }

    if (pathname === "/api/auth/verify-2fa" && req.method === "POST") {
      const rl = checkAndConsumeRateLimit("admin_verify_2fa", clientIp);
      if (!rl.allowed) {
        res.setHeader?.("Retry-After", String(Math.max(1, rl.retryAfterSeconds ?? 60)));
        sendJson(429, { success: false, error: "Too many requests. Please try again later." });
        return true;
      }
      readBodyJson(async (err, body) => {
        if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
        const result = await handleVerify2Fa(body);
        if (result.success && result.token) {
          res.setHeader("Set-Cookie", buildSessionCookieHeader(result.token, req));
        }
        const statusCode = result.success
          ? 200
          : (result as any).statusCode === 503
            ? 503
            : result.error?.includes("Administrator")
              ? 403
              : 401;
        sendJson(statusCode, result);
      });
      return true;
    }

    if (pathname === "/api/auth/resend-2fa" && req.method === "POST") {
      const rl = checkAndConsumeRateLimit("admin_resend_2fa", clientIp);
      if (!rl.allowed) {
        res.setHeader?.("Retry-After", String(Math.max(1, rl.retryAfterSeconds ?? 60)));
        sendJson(429, { success: false, error: "Too many requests. Please try again later." });
        return true;
      }
      res.setTimeout?.(60_000);
      readBodyJson(async (err, body) => {
        if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
        const result = await handleResend2Fa(body, clientIp, { skipOuterRateLimit: true });
        const statusCode = result.success
          ? 200
          : [400, 401, 403, 429, 500, 503].includes(Number(result.statusCode))
            ? Number(result.statusCode)
            : 400;
        sendJson(statusCode, result);
      });
      return true;
    }

    if (pathname === "/api/auth/logout" && req.method === "POST") {
      const tokenFromHeaderOrCookie =
        extractToken(buildStandardRequestFromNode(req, "/api/auth/logout")) || "";
      readBodyJson(async (_err, body) => {
        const bodyToken = body?.token || "";
        const result = await handleLogout(tokenFromHeaderOrCookie || bodyToken);
        res.setHeader("Set-Cookie", buildClearSessionCookieHeader(req));
        sendJson(200, result);
      });
      return true;
    }

    if (pathname === "/api/auth/forgot-password" && req.method === "POST") {
      const rl = checkAndConsumeRateLimit("admin_forgot_password", clientIp);
      if (!rl.allowed) {
        res.setHeader?.("Retry-After", String(Math.max(1, rl.retryAfterSeconds ?? 60)));
        sendJson(429, { success: false, error: "Too many requests. Please try again later." });
        return true;
      }
      res.setTimeout?.(60_000);
      readBodyJson(async (err, body) => {
        if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
        const result = await handleForgotPassword(body, clientIp);
        const statusCode = result.success
          ? 200
          : [400, 401, 403, 429, 500, 503].includes(Number((result as any).statusCode))
            ? Number((result as any).statusCode)
            : 400;
        sendJson(statusCode, result);
      });
      return true;
    }

    if (pathname === "/api/auth/reset-password" && req.method === "POST") {
      const rl = checkAndConsumeRateLimit("admin_reset_password", clientIp);
      if (!rl.allowed) {
        res.setHeader?.("Retry-After", String(Math.max(1, rl.retryAfterSeconds ?? 60)));
        sendJson(429, { success: false, error: "Too many requests. Please try again later." });
        return true;
      }
      readBodyJson(async (err, body) => {
        if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
        const result = await handleResetPassword(body);
        const statusCode = result.success ? 200 : (result as any).statusCode === 503 ? 503 : 400;
        sendJson(statusCode, result);
      });
      return true;
    }

    if (pathname === "/api/auth/change-password" && req.method === "POST") {
      (async () => {
        try {
          const standardReq = buildStandardRequestFromNode(req, "/api/auth/change-password");
          const auth = await requireAdmin(standardReq);
          if (!auth.authenticated) {
            sendJson(auth.status, { success: false, error: auth.error });
            return;
          }
          const rl = await checkAndConsumeRateLimitAsync("admin_change_password", clientIp);
          if (!rl.allowed) {
            res.setHeader?.("Retry-After", String(Math.max(1, rl.retryAfterSeconds ?? 60)));
            sendJson(429, { success: false, error: "Too many requests. Please try again later." });
            return;
          }
          readBodyJson(async (err, body) => {
            if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
            try {
              const result = await handleChangePassword({
                userId: auth.user.id,
                currentSessionId: auth.session.id,
                body,
              });
              sendJson(result.statusCode, {
                success: result.success,
                ...(result.message ? { message: result.message } : {}),
                ...(result.error ? { error: result.error } : {}),
              });
            } catch (handlerErr: unknown) {
              sendJson(500, {
                success: false,
                error: logAndSanitizeError(
                  "AuthChangePassword",
                  handlerErr,
                  "Failed to update password.",
                ),
              });
            }
          });
        } catch (authErr: unknown) {
          sendJson(500, {
            success: false,
            error: logAndSanitizeError("AuthChangePassword", authErr, "Internal server error."),
          });
        }
      })();
      return true;
    }

    sendJson(404, { success: false, error: "Auth endpoint not found: " + pathname });
    return true;
  }

  // 2. Customer Directory routes (Administrator Only)
  if (pathname.startsWith("/api/customers")) {
    (async () => {
      try {
        const standardReq = buildSharedStandardRequestFromNode(req, {
          defaultHost: "localhost:3001",
        });
        const auth = await requireAdmin(standardReq);
        if (!auth.authenticated) {
          sendJson(auth.status, { success: false, error: auth.error });
          return;
        }

        const custParts = pathname
          .replace(/^\/api\/customers\/?/, "")
          .split("/")
          .filter(Boolean);
        const customerId = custParts[0] ? safeDecodeURIComponent(custParts[0]) : null;
        if (custParts[0] && customerId === null) {
          sendJson(400, { success: false, error: "Invalid customer ID encoding." });
          return;
        }

        if (req.method === "GET") {
          if (customerId) {
            const details = await getCustomerDetailsAsync(customerId);
            sendJson(details.success ? 200 : 404, details);
            return;
          }
          const query = new URLSearchParams(searchStr || "");
          const search = query.get("q") || query.get("search") || "";
          const role = query.get("role") || "";
          const { page, limit } = normalizeAdminPagination({
            page: query.get("page"),
            limit: query.get("limit"),
          });
          const dir = await getCustomerDirectoryAsync({ search, role, page, limit });
          sendJson(200, dir);
          return;
        }

        if (req.method === "PATCH" && customerId) {
          readBodyJson(async (err, body) => {
            if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
            try {
              const result = await applyCustomerPatchWithRbac(customerId, body, auth);
              sendJson(result.status, result.payload);
            } catch (updateErr: any) {
              sendJson(400, {
                success: false,
                error: logAndSanitizeError("OrdersApi", updateErr, "Failed to update customer."),
              });
            }
          });
          return;
        }

        sendJson(405, { success: false, error: "Method not allowed on /api/customers" });
      } catch (err: unknown) {
        sendJson(500, {
          success: false,
          error: logAndSanitizeError("OrdersApi", err, "Internal server error."),
        });
      }
    })();
    return true;
  }

  // 3. Orders routes
  if (pathname.startsWith("/api/orders")) {
    const parts = pathname
      .replace(/^\/api\/orders\/?/, "")
      .split("/")
      .filter(Boolean);
    const orderId = parts[0] ? safeDecodeURIComponent(parts[0]) : null;
    if (parts[0] && orderId === null) {
      sendJson(400, { success: false, error: "Invalid order ID encoding." });
      return true;
    }

    if (req.method === "GET") {
      (async () => {
        try {
          const standardReq = buildSharedStandardRequestFromNode(req, {
            defaultHost: "localhost:3001",
          });

          const auth = await requireAdmin(standardReq);
          if (!auth.authenticated) {
            sendJson(auth.status, { success: false, error: auth.error });
            return;
          }

          const query = new URLSearchParams(searchStr || "");
          const q = (query.get("q") || query.get("search") || "").toLowerCase();
          const status = query.get("status") || undefined;
          const emailFilter = (query.get("email") || query.get("customerEmail") || "")
            .toLowerCase()
            .trim();

          if (orderId) {
            const dbRes = await orderRepo.findOrderById(orderId);
            if (!dbRes || !dbRes.order) {
              sendJson(404, { success: false, error: "Order not found" });
              return;
            }
            sendJson(200, { success: true, order: dbRes.order });
            return;
          }

          const paymentStatus = query.get("paymentStatus") || undefined;
          const dateRange = query.get("dateRange") || undefined;
          const { page, limit } = normalizeAdminPagination({
            page: query.get("page"),
            limit: query.get("limit"),
          });
          const pgRes = await orderRepo.getAllOrdersAdmin({
            search: q || emailFilter,
            status,
            paymentStatus,
            dateRange,
            page,
            limit,
          });
          sendJson(200, {
            success: true,
            count: pgRes.orders.length,
            total: pgRes.total,
            orders: pgRes.orders,
            pagination: {
              page: pgRes.page,
              limit: pgRes.limit,
              totalItems: pgRes.total,
              totalPages: pgRes.totalPages,
            },
          });
        } catch (err: unknown) {
          sendJson(500, {
            success: false,
            error: logAndSanitizeError("OrdersApi", err, "Failed to retrieve orders."),
          });
        }
      })();
      return true;
    }

    if (req.method === "POST") {
      (async () => {
        const standardReq = buildSharedStandardRequestFromNode(req, {
          defaultHost: "localhost:3001",
        });
        const auth = await requireAdmin(standardReq);
        if (!auth.authenticated) {
          sendJson(auth.status, { success: false, error: auth.error });
          return;
        }
        readBodyJson(async (err, body) => {
          if (err) return sendJson(400, { success: false, error: "Invalid JSON payload." });
          const result = await handleCreateOrderAsync(body);
          if (!result.success) {
            sendJson(result.error?.includes("Duplicate") ? 409 : 400, result);
          } else {
            sendJson(201, result);
          }
        });
      })();
      return true;
    }

    if (req.method === "PATCH" && orderId) {
      (async () => {
        try {
          const standardReq = buildSharedStandardRequestFromNode(req, {
            defaultHost: "localhost:3001",
          });
          const auth = await requireAdmin(standardReq);
          if (!auth.authenticated) {
            sendJson(auth.status, { success: false, error: auth.error });
            return;
          }

          readBodyJson(async (err, body) => {
            if (err)
              return sendJson(400, {
                success: false,
                error: "Invalid JSON payload.",
              });
            try {
              const dbPatch = await orderRepo.updateOrderStatusInDb(orderId, {
                ...body,
                _allowManualPaymentStatus: false,
                _actorEmail: auth.user.email,
              });
              if (dbPatch.success) {
                await auditLogRepo
                  .recordAuditLog({
                    action: "ORDER_STATUS_UPDATED",
                    entityType: "ORDER",
                    entityId: orderId,
                    actorId: auth.user.id,
                    actorEmail: auth.user.email,
                    actorRole: auth.user.role,
                    details: body,
                  })
                  .catch(() => {});
                sendJson(200, dbPatch);
                return;
              }
              if (dbPatch.error && dbPatch.error.includes("Cannot cancel")) {
                sendJson(422, dbPatch);
                return;
              }
              const notFound = dbPatch.error?.toLowerCase().includes("not found");
              sendJson(notFound ? 404 : 400, dbPatch);
              return;
            } catch (dbErr) {
              sendJson(500, {
                success: false,
                error: logAndSanitizeError("OrdersApi", dbErr, "Failed to update order status."),
              });
              return;
            }
          });
        } catch (err: unknown) {
          sendJson(500, {
            success: false,
            error: logAndSanitizeError("OrdersApi", err, "Internal server error."),
          });
        }
      })();
      return true;
    }

    sendJson(405, { success: false, error: "Method not allowed: " + req.method });
    return true;
  }

  if (pathname.startsWith("/api/")) {
    sendJson(404, { success: false, error: "Not found" });
    return true;
  }

  return false;
}

export async function handleFetchApi(request: Request, env?: unknown): Promise<Response | null> {
  const activeEnv =
    (env && typeof env === "object" ? env : null) ||
    (globalThis as any).__env__ ||
    (request as any)?.runtime?.cloudflare?.env;
  if (activeEnv && typeof activeEnv === "object") {
    setRuntimeEnv(activeEnv);
  }
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) {
    return null;
  }

  if (request.method === "OPTIONS") {
    return createOptionsPreflightResponse(request);
  }

  const csrfCheck = validateCookieCsrfRequest(request);
  if (!csrfCheck.allowed) {
    return new Response(JSON.stringify({ success: false, error: csrfCheck.error }), {
      status: csrfCheck.status,
      headers: {
        ...getCorsHeaders(request),
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  }

  void verifyAdminDatabaseStartup({ logOnly: true });

  const jsonResponse = (status: number, data: unknown, extraHeaders?: HeadersInit) => {
    const headers = new Headers(getCorsHeaders(request));
    headers.set("Content-Type", "application/json; charset=utf-8");
    if (extraHeaders) {
      const extra = new Headers(extraHeaders);
      extra.forEach((value, key) => headers.set(key, value));
    }
    return new Response(JSON.stringify(data), {
      status,
      headers,
    });
  };

  // 0. Liveness & Database Health Check (SSR / Nitro)
  if (url.pathname === "/api/health" && request.method === "GET") {
    return jsonResponse(200, { status: "ok", service: "admin" });
  }
  if (url.pathname === "/api/health/db" && request.method === "GET") {
    try {
      const dbHealth = await testConnection();
      return jsonResponse(
        dbHealth.success ? 200 : 503,
        dbHealth.success ? { status: "ok" } : { status: "unavailable" },
      );
    } catch (err) {
      logAndSanitizeError("HealthDb", err, "Health check failed.");
      return jsonResponse(503, { status: "unavailable" });
    }
  }

  // 0a. Email Service Health & Status Check
  if (url.pathname === "/api/health/email" && request.method === "GET") {
    try {
      const auth = await requireAdmin(request);
      const status = getEmailProviderStatus();
      const ready = Boolean(
        (status.smtpConfigured && !status.smtpQuotaCircuitBreakerActive) || status.resendConfigured,
      );
      if (!auth.authenticated) {
        return jsonResponse(ready ? 200 : 503, { status: ready ? "ok" : "unavailable" });
      }
      return jsonResponse(ready ? 200 : 503, { success: ready, ...status });
    } catch {
      return jsonResponse(503, { status: "unavailable" });
    }
  }

  // 0a1. Admin Dashboard Live Statistics (/api/admin/dashboard-stats)
  if (url.pathname === "/api/admin/dashboard-stats" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }
    try {
      const stats = await orderRepo.getDashboardStatsAdmin();
      return jsonResponse(200, { success: true, ...stats });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("OrdersApi", err, "Failed to load dashboard statistics."),
      });
    }
  }

  // 0b. PostgreSQL Catalog routes (/api/categories, /api/products, /api/variants)
  const catalogRes = await handleCatalogFetchApi(request);
  if (catalogRes) {
    return catalogRes;
  }

  // 0c. PostgreSQL Inventory routes (/api/inventory)
  const inventoryRes = await handleInventoryFetchApi(request);
  if (inventoryRes) {
    return inventoryRes;
  }

  // 0d. PostgreSQL Addresses, Profile & Audit routes (/api/addresses, /api/account/profile, /api/profile, /api/audit-logs)
  const addrAuditRes = await handleAddressAuditFetchApi(request);
  if (addrAuditRes) {
    return addrAuditRes;
  }

  // 0e. Cashfree Payment, Refund, Cancellation & Claims routes
  const paymentsRes = await handlePaymentsFetchApi(request);
  if (paymentsRes) {
    return paymentsRes;
  }

  // 0f. Admin & Store Modules (Coupons, Quotes, Reviews, Newsletter, Shipments, Settings)
  const adminModulesRes = await handleAdminModulesFetchApi(request);
  if (adminModulesRes) {
    return adminModulesRes;
  }

  // 0g. Admin Analytics & Reports routes (/api/admin/analytics/*)
  const analyticsRes = await handleAnalyticsFetchApi(request);
  if (analyticsRes) {
    return analyticsRes;
  }

  // 1. Admin Auth routes (SSR) — ADMIN role only, isolated cookie vertex_admin_session_token
  if (url.pathname.startsWith("/api/auth")) {
    const clientIp = getClientIp(request);

    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        const userAgent = request.headers.get("user-agent") || undefined;
        const res = await handleDirectLogin(body, clientIp, userAgent);
        return jsonResponse(403, { success: false, error: res.error });
      } catch (err: unknown) {
        return jsonResponse(400, {
          success: false,
          error: logAndSanitizeError("AuthLogin", err, "Invalid JSON payload."),
        });
      }
    }

    if (url.pathname === "/api/auth/me" && request.method === "GET") {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }
      return jsonResponse(200, {
        success: true,
        user: sanitizeUser(auth.user),
        session: sanitizeSessionInfo(auth.session),
      });
    }

    if (url.pathname === "/api/auth/login-step1" && request.method === "POST") {
      const rl = await checkAndConsumeRateLimitAsync("admin_login_step1", clientIp);
      if (!rl.allowed) {
        if (rl.unavailable) {
          return jsonResponse(503, {
            success: false,
            error: "Authentication service temporarily unavailable. Please try again.",
          });
        }
        return createRateLimitResponse(rl.retryAfterSeconds, getCorsHeaders(request));
      }
      try {
        const body = await request.json();
        const res = await handleLoginStep1(body, clientIp);
        const statusCode = res.success
          ? 200
          : [400, 401, 403, 429, 500, 503].includes(Number((res as any).statusCode))
            ? Number((res as any).statusCode)
            : res.error?.includes("Administrator")
              ? 403
              : 401;
        return jsonResponse(statusCode, res);
      } catch {
        return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
      }
    }

    if (url.pathname === "/api/auth/verify-2fa" && request.method === "POST") {
      const rl = await checkAndConsumeRateLimitAsync("admin_verify_2fa", clientIp);
      if (!rl.allowed) {
        if (rl.unavailable) {
          return jsonResponse(503, {
            success: false,
            error: "Authentication service temporarily unavailable. Please try again.",
          });
        }
        return createRateLimitResponse(rl.retryAfterSeconds, getCorsHeaders(request));
      }
      try {
        const body = await request.json();
        const res = await handleVerify2Fa(body);
        const headers = res.token
          ? {
              "Set-Cookie": buildSessionCookieHeader(res.token, request),
            }
          : undefined;
        const statusCode = res.success
          ? 200
          : (res as any).statusCode === 503
            ? 503
            : res.error?.includes("Administrator")
              ? 403
              : 401;
        return jsonResponse(statusCode, res, headers);
      } catch {
        return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
      }
    }

    if (url.pathname === "/api/auth/resend-2fa" && request.method === "POST") {
      const rl = await checkAndConsumeRateLimitAsync("admin_resend_2fa", clientIp);
      if (!rl.allowed) {
        if (rl.unavailable) {
          return jsonResponse(503, {
            success: false,
            error: "Authentication service temporarily unavailable. Please try again.",
          });
        }
        return createRateLimitResponse(rl.retryAfterSeconds, getCorsHeaders(request));
      }
      try {
        const body = await request.json();
        const res = await handleResend2Fa(body, clientIp, { skipOuterRateLimit: true });
        const statusCode = res.success
          ? 200
          : [400, 401, 403, 429, 500, 503].includes(Number(res.statusCode))
            ? Number(res.statusCode)
            : 400;
        return jsonResponse(statusCode, res);
      } catch {
        return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
      }
    }

    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      const headerOrCookieToken = extractToken(request) || "";
      let bodyToken = "";
      try {
        const body = await request.json();
        bodyToken = body?.token || "";
      } catch {
        // ignore json parse error on logout
      }
      const res = await handleLogout(headerOrCookieToken || bodyToken);
      return jsonResponse(200, res, {
        "Set-Cookie": buildClearSessionCookieHeader(request),
      });
    }

    if (url.pathname === "/api/auth/forgot-password" && request.method === "POST") {
      const rl = await checkAndConsumeRateLimitAsync("admin_forgot_password", clientIp);
      if (!rl.allowed) {
        if (rl.unavailable) {
          return jsonResponse(503, {
            success: false,
            error: "Authentication service temporarily unavailable. Please try again.",
          });
        }
        return createRateLimitResponse(rl.retryAfterSeconds, getCorsHeaders(request));
      }
      try {
        const body = await request.json();
        const res = await handleForgotPassword(body, clientIp);
        const statusCode = res.success
          ? 200
          : [400, 401, 403, 429, 500, 503].includes(Number((res as any).statusCode))
            ? Number((res as any).statusCode)
            : 400;
        return jsonResponse(statusCode, res);
      } catch {
        return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
      }
    }

    if (url.pathname === "/api/auth/reset-password" && request.method === "POST") {
      const rl = await checkAndConsumeRateLimitAsync("admin_reset_password", clientIp);
      if (!rl.allowed) {
        if (rl.unavailable) {
          return jsonResponse(503, {
            success: false,
            error: "Authentication service temporarily unavailable. Please try again.",
          });
        }
        return createRateLimitResponse(rl.retryAfterSeconds, getCorsHeaders(request));
      }
      try {
        const body = await request.json();
        const res = await handleResetPassword(body);
        const statusCode = res.success
          ? 200
          : [400, 401, 403, 429, 500, 503].includes(Number((res as any).statusCode))
            ? Number((res as any).statusCode)
            : 400;
        return jsonResponse(statusCode, res);
      } catch {
        return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
      }
    }

    if (url.pathname === "/api/auth/change-password" && request.method === "POST") {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }
      const rl = await checkAndConsumeRateLimitAsync("admin_change_password", clientIp);
      if (!rl.allowed) {
        return createRateLimitResponse(rl.retryAfterSeconds, getCorsHeaders(request));
      }
      try {
        const body = await request.json();
        const res = await handleChangePassword({
          userId: auth.user.id,
          currentSessionId: auth.session.id,
          body,
        });
        return jsonResponse(res.statusCode, {
          success: res.success,
          ...(res.message ? { message: res.message } : {}),
          ...(res.error ? { error: res.error } : {}),
        });
      } catch (err: unknown) {
        if (err instanceof SyntaxError) {
          return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
        }
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("AuthChangePassword", err, "Failed to update password."),
        });
      }
    }

    return jsonResponse(404, { success: false, error: "Auth endpoint not found: " + url.pathname });
  }

  // 2. Customer Directory routes (Admin only)
  if (url.pathname.startsWith("/api/customers")) {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    const custParts = url.pathname
      .replace(/^\/api\/customers\/?/, "")
      .split("/")
      .filter(Boolean);
    const customerId = custParts[0] ? safeDecodeURIComponent(custParts[0]) : null;
    if (custParts[0] && customerId === null) {
      return jsonResponse(400, { success: false, error: "Invalid customer ID encoding." });
    }

    if (request.method === "GET") {
      try {
        if (customerId) {
          const details = await getCustomerDetailsAsync(customerId);
          return jsonResponse(details.success ? 200 : 404, details);
        }
        const search = url.searchParams.get("q") || url.searchParams.get("search") || "";
        const role = url.searchParams.get("role") || "";
        const { page, limit } = normalizeAdminPagination({
          page: url.searchParams.get("page"),
          limit: url.searchParams.get("limit"),
        });
        const dir = await getCustomerDirectoryAsync({ search, role, page, limit });
        return jsonResponse(200, dir);
      } catch (err: unknown) {
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("OrdersApi", err, "Failed to load customers."),
        });
      }
    }

    if (request.method === "PATCH" && customerId) {
      try {
        const body = await request.json();
        const result = await applyCustomerPatchWithRbac(customerId, body, auth);
        return jsonResponse(result.status, result.payload);
      } catch (err: unknown) {
        if (err instanceof SyntaxError) {
          return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
        }
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("OrdersApi", err, "Failed to update customer."),
        });
      }
    }

    return jsonResponse(405, { success: false, error: "Method not allowed on /api/customers" });
  }

  // 3. Orders routes (Protected by Authentication & Role Guards)
  if (url.pathname.startsWith("/api/orders")) {
    const parts = url.pathname
      .replace(/^\/api\/orders\/?/, "")
      .split("/")
      .filter(Boolean);
    const orderId = parts[0] ? safeDecodeURIComponent(parts[0]) : null;
    if (parts[0] && orderId === null) {
      return jsonResponse(400, { success: false, error: "Invalid order ID encoding." });
    }

    if (request.method === "GET") {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }

      try {
        const q = (url.searchParams.get("q") || url.searchParams.get("search") || "").toLowerCase();
        const status = url.searchParams.get("status") || undefined;
        const emailFilter = (
          url.searchParams.get("email") ||
          url.searchParams.get("customerEmail") ||
          ""
        )
          .toLowerCase()
          .trim();

        if (orderId) {
          const dbRes = await orderRepo.findOrderById(orderId);
          if (!dbRes || !dbRes.order) {
            return jsonResponse(404, { success: false, error: "Order not found" });
          }
          return jsonResponse(200, { success: true, order: dbRes.order });
        }

        const paymentStatus = url.searchParams.get("paymentStatus") || undefined;
        const dateRange = url.searchParams.get("dateRange") || undefined;
        const { page, limit } = normalizeAdminPagination({
          page: url.searchParams.get("page"),
          limit: url.searchParams.get("limit"),
        });
        const pgRes = await orderRepo.getAllOrdersAdmin({
          search: q || emailFilter,
          status,
          paymentStatus,
          dateRange,
          page,
          limit,
        });
        return jsonResponse(200, {
          success: true,
          count: pgRes.orders.length,
          total: pgRes.total,
          orders: pgRes.orders,
          pagination: {
            page: pgRes.page,
            limit: pgRes.limit,
            totalItems: pgRes.total,
            totalPages: pgRes.totalPages,
          },
        });
      } catch (err: unknown) {
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("OrdersApi", err, "Failed to load orders."),
        });
      }
    }

    if (request.method === "POST") {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }
      try {
        const body = await request.json();
        const result = await handleCreateOrderAsync(body);
        if (!result.success) {
          return jsonResponse(result.error?.includes("Duplicate") ? 409 : 400, result);
        }
        return jsonResponse(201, result);
      } catch {
        return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
      }
    }

    if (request.method === "PATCH" && orderId) {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }
      try {
        const body = await request.json();
        const dbPatch = await orderRepo.updateOrderStatusInDb(orderId, {
          ...body,
          _allowManualPaymentStatus: false,
          _actorEmail: auth.user.email,
        });
        if (dbPatch.success) {
          await auditLogRepo
            .recordAuditLog({
              action: "ORDER_STATUS_UPDATED",
              entityType: "ORDER",
              entityId: orderId,
              actorId: auth.user.id,
              actorEmail: auth.user.email,
              actorRole: auth.user.role,
              details: body,
            })
            .catch(() => {});
          return jsonResponse(200, dbPatch);
        }
        if (dbPatch.error && dbPatch.error.includes("Cannot cancel")) {
          return jsonResponse(422, dbPatch);
        }
        if (dbPatch.error && /not found/i.test(dbPatch.error)) {
          return jsonResponse(404, dbPatch);
        }
        return jsonResponse(400, dbPatch);
      } catch (err: unknown) {
        if (err instanceof SyntaxError) {
          return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
        }
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("OrdersApi", err, "Failed to update order status."),
        });
      }
    }

    return jsonResponse(405, { success: false, error: "Method not allowed on /api/orders" });
  }

  return jsonResponse(404, { success: false, error: "Not found" });
}
