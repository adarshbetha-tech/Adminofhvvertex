import * as inventoryRepo from "./db/repositories/inventoryRepository";
import { safeDecodeURIComponent } from "../lib/urlSafety";
import { verifyAdminRequest } from "./catalogApi";
import {
  requireAdmin,
  createAuthErrorResponse,
  getCorsHeaders,
  CORS_HEADERS,
  createOptionsPreflightResponse,
  logAndSanitizeError,
} from "./middleware/authMiddleware";

export function jsonResponse(status: number, data: unknown, request?: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...(request ? getCorsHeaders(request) : CORS_HEADERS),
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

const buildJsonResponse = jsonResponse;

/**
 * Handles HTTP requests for /api/inventory and /api/inventory/movements
 */
export async function handleInventoryFetchApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const jsonResponse = (status: number, data: unknown) => buildJsonResponse(status, data, request);

  if (request.method === "OPTIONS") {
    return createOptionsPreflightResponse(request);
  }

  if (!pathname.startsWith("/api/inventory")) {
    return null;
  }

  const parts = pathname
    .replace(/^\/api\/inventory\/?/, "")
    .split("/")
    .filter(Boolean);
  const resourceOrId = parts[0] ? safeDecodeURIComponent(parts[0]) : null;
  if (parts[0] && resourceOrId === null) {
    return jsonResponse(400, { success: false, error: "Invalid inventory parameter encoding." });
  }

  // ----------------------------------------------------
  // 1. /api/inventory/movements (Stock Movement Audit Ledger)
  // ----------------------------------------------------
  if (resourceOrId === "movements") {
    if (request.method !== "GET") {
      return jsonResponse(405, { success: false, error: "Method not allowed on movements" });
    }
    const auth = await verifyAdminRequest(request);
    if (!auth.authorized) {
      return jsonResponse(403, { success: false, error: auth.error });
    }

    const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
    const sku = url.searchParams.get("sku") || undefined;
    const variantId = url.searchParams.get("variantId") || undefined;
    const type = url.searchParams.get("type") || url.searchParams.get("movementType") || undefined;
    const orderId = url.searchParams.get("orderId") || undefined;
    const startDate = url.searchParams.get("startDate") || undefined;
    const endDate = url.searchParams.get("endDate") || undefined;
    const page = url.searchParams.get("page") ? parseInt(url.searchParams.get("page")!, 10) : 1;
    const limit = url.searchParams.get("limit") ? parseInt(url.searchParams.get("limit")!, 10) : 50;

    try {
      const res = await inventoryRepo.getStockMovements({
        search,
        sku,
        variantId,
        movementType: type,
        orderId,
        startDate,
        endDate,
        page,
        limit,
      });

      return jsonResponse(200, {
        success: true,
        count: res.movements.length,
        total: res.total,
        page: res.page,
        limit: res.limit,
        totalPages: Math.ceil(res.total / res.limit) || 1,
        movements: res.movements,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("InventoryApi", err, "Failed to retrieve stock movements."),
      });
    }
  }

  // ----------------------------------------------------
  // 2. /api/inventory/low-stock (Low stock identification)
  // ----------------------------------------------------
  if (resourceOrId === "low-stock") {
    if (request.method !== "GET") {
      return jsonResponse(405, { success: false, error: "Method not allowed on low-stock" });
    }
    const auth = await verifyAdminRequest(request);
    if (!auth.authorized) {
      return jsonResponse(403, { success: false, error: auth.error });
    }

    const thresholdParam =
      url.searchParams.get("threshold") || url.searchParams.get("lowStockThreshold");
    const customThreshold = thresholdParam ? parseInt(thresholdParam, 10) : undefined;

    try {
      const lowStockItems = await inventoryRepo.getLowStockProducts(customThreshold);
      return jsonResponse(200, {
        success: true,
        count: lowStockItems.length,
        items: lowStockItems,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("InventoryApi", err, "Failed to retrieve low-stock items."),
      });
    }
  }

  // ----------------------------------------------------
  // 3. /api/inventory/adjust (Admin Stock Adjustment)
  // ----------------------------------------------------
  if (resourceOrId === "adjust") {
    if (request.method !== "POST") {
      return jsonResponse(405, { success: false, error: "Method not allowed on adjust" });
    }

    const auth = await verifyAdminRequest(request);
    if (!auth.authorized) {
      return jsonResponse(403, { success: false, error: auth.error });
    }

    try {
      const body = await request.json();
      const variantId = body.variantId || body.id;
      const sku = body.sku;
      const newQuantity =
        body.newQuantity !== undefined ? Number(body.newQuantity) : Number(body.stockQuantity);
      const reason = body.reason || "Manual administrative adjustment";
      const actorId = auth.userId || auth.email || "ADMIN";

      if (!variantId && !sku) {
        return jsonResponse(400, { success: false, error: "variantId or sku is required." });
      }

      if (isNaN(newQuantity) || newQuantity < 0) {
        return jsonResponse(400, {
          success: false,
          error: "newQuantity must be a non-negative number.",
        });
      }

      const res = await inventoryRepo.adjustStock({
        variantId,
        sku,
        newQuantity,
        reason,
        actorId,
      });

      if (!res.success) {
        return jsonResponse(400, res);
      }

      return jsonResponse(200, res);
    } catch (err: unknown) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("InventoryApi", err, "Invalid request payload."),
      });
    }
  }

  // ----------------------------------------------------
  // 4. /api/inventory/add-stock (Admin Stock Addition)
  // ----------------------------------------------------
  if (resourceOrId === "add-stock") {
    if (request.method !== "POST") {
      return jsonResponse(405, { success: false, error: "Method not allowed on add-stock" });
    }

    const auth = await verifyAdminRequest(request);
    if (!auth.authorized) {
      return jsonResponse(403, { success: false, error: auth.error });
    }

    try {
      const body = await request.json();
      const variantId = body.variantId || body.id;
      const sku = body.sku;
      const quantity = Number(body.quantity || body.quantityToAdd);
      const reason = body.reason || "Administrative stock replenishment";
      const actorId = auth.userId || auth.email || "ADMIN";

      if (!variantId && !sku) {
        return jsonResponse(400, { success: false, error: "variantId or sku is required." });
      }

      if (isNaN(quantity) || quantity <= 0) {
        return jsonResponse(400, { success: false, error: "quantity must be a positive number." });
      }

      const res = await inventoryRepo.addStock({
        variantId,
        sku,
        quantity,
        reason,
        actorId,
      });

      if (!res.success) {
        return jsonResponse(400, res);
      }

      return jsonResponse(200, res);
    } catch (err: unknown) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("InventoryApi", err, "Invalid request payload."),
      });
    }
  }

  // ----------------------------------------------------
  // 5. /api/inventory/remove-stock (Admin Stock Reduction)
  // ----------------------------------------------------
  if (resourceOrId === "remove-stock") {
    if (request.method !== "POST") {
      return jsonResponse(405, { success: false, error: "Method not allowed on remove-stock" });
    }

    const auth = await verifyAdminRequest(request);
    if (!auth.authorized) {
      return jsonResponse(403, { success: false, error: auth.error });
    }

    try {
      const body = await request.json();
      const variantId = body.variantId || body.id;
      const sku = body.sku;
      const quantity = Number(body.quantity || body.quantityToRemove);
      const reason = body.reason || "Administrative stock reduction";
      const actorId = auth.userId || auth.email || "ADMIN";

      if (!variantId && !sku) {
        return jsonResponse(400, { success: false, error: "variantId or sku is required." });
      }

      if (isNaN(quantity) || quantity <= 0) {
        return jsonResponse(400, { success: false, error: "quantity must be a positive number." });
      }

      const res = await inventoryRepo.removeStock({
        variantId,
        sku,
        quantity,
        reason,
        actorId,
      });

      if (!res.success) {
        return jsonResponse(400, res);
      }

      return jsonResponse(200, res);
    } catch (err: unknown) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("InventoryApi", err, "Invalid request payload."),
      });
    }
  }

  // ----------------------------------------------------
  // 6. /api/inventory or /api/inventory/:skuOrId (Stock Queries)
  // ----------------------------------------------------
  if (request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      if (resourceOrId) {
        let record = await inventoryRepo.getStockBySku(resourceOrId);
        if (!record) {
          record = await inventoryRepo.getStockByVariantId(resourceOrId);
        }
        if (!record) {
          return jsonResponse(404, {
            success: false,
            error: `Inventory for '${resourceOrId}' not found.`,
          });
        }
        return jsonResponse(200, { success: true, item: record });
      }

      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const category = url.searchParams.get("category") || undefined;
      const thresholdParam =
        url.searchParams.get("lowStockThreshold") || url.searchParams.get("threshold");
      const lowStockThreshold = thresholdParam ? parseInt(thresholdParam, 10) : undefined;
      const page = url.searchParams.get("page") ? parseInt(url.searchParams.get("page")!, 10) : 1;
      const limit = url.searchParams.get("limit")
        ? parseInt(url.searchParams.get("limit")!, 10)
        : 50;

      const result = await inventoryRepo.getAllInventory({
        search,
        status,
        category,
        lowStockThreshold,
        page,
        limit,
      });

      return jsonResponse(200, {
        success: true,
        count: result.inventory.length,
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: Math.ceil(result.total / result.limit) || 1,
        items: result.inventory,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("InventoryApi", err, "Failed to retrieve inventory."),
      });
    }
  }

  return jsonResponse(405, { success: false, error: "Method not allowed on /api/inventory" });
}
