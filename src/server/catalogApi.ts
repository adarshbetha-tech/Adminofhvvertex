import * as catalogRepo from "./db/repositories/catalogRepository";
import { safeDecodeURIComponent } from "../lib/urlSafety";
import {
  requireAdmin,
  createAuthErrorResponse,
  getCorsHeaders,
  CORS_HEADERS,
  createOptionsPreflightResponse,
  logAndSanitizeError,
} from "./middleware/authMiddleware";
import { getEnvVar } from "./db/config";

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
 * Validates whether the incoming HTTP request is from an authorized Administrator.
 */
export async function verifyAdminRequest(request: Request): Promise<{
  authorized: boolean;
  userId?: string;
  email?: string;
  role?: string;
  error?: string;
}> {
  const auth = await requireAdmin(request);
  if (auth.authenticated) {
    return {
      authorized: true,
      userId: auth.user.id,
      email: auth.user.email,
      role: auth.user.role,
    };
  }
  return { authorized: false, error: "Access denied. Administrator privileges required." };
}

/**
 * Handles HTTP requests for /api/categories, /api/products, /api/variants
 */
export async function handleCatalogFetchApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const jsonResponse = (status: number, data: unknown) => buildJsonResponse(status, data, request);

  if (request.method === "OPTIONS") {
    return createOptionsPreflightResponse(request);
  }

  // ----------------------------------------------------
  // /api/categories
  // ----------------------------------------------------
  if (pathname.startsWith("/api/categories")) {
    const parts = pathname
      .replace(/^\/api\/categories\/?/, "")
      .split("/")
      .filter(Boolean);
    const categoryIdOrSlug = parts[0] ? safeDecodeURIComponent(parts[0]) : null;
    if (parts[0] && categoryIdOrSlug === null) {
      return jsonResponse(400, { success: false, error: "Invalid category parameter encoding." });
    }

    // GET /api/categories or /api/categories/:idOrSlug (Admin only)
    if (request.method === "GET") {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }

      try {
        if (categoryIdOrSlug) {
          let cat = await catalogRepo.findCategoryById(categoryIdOrSlug);
          if (!cat) {
            cat = await catalogRepo.findCategoryBySlug(categoryIdOrSlug);
          }
          if (!cat) {
            return jsonResponse(404, {
              success: false,
              error: `Category '${categoryIdOrSlug}' not found.`,
            });
          }
          const catProducts = await catalogRepo.getAllProducts({
            category: cat.slug,
            includeInactive: true,
            limit: 200,
          });
          return jsonResponse(200, {
            success: true,
            category: cat,
            products: catProducts.products,
          });
        }

        const includeInactive = url.searchParams.get("includeInactive") === "true";
        const categories = await catalogRepo.getAllCategories(includeInactive);
        return jsonResponse(200, { success: true, count: categories.length, categories });
      } catch (err: unknown) {
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to retrieve categories."),
        });
      }
    }

    // POST /api/categories (Admin only)
    if (request.method === "POST" && !categoryIdOrSlug) {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const body = await request.json();
        if (!body.name || !body.slug) {
          return jsonResponse(400, {
            success: false,
            error: "Category name and slug are required.",
          });
        }
        const created = await catalogRepo.createCategory(body);
        return jsonResponse(201, { success: true, category: created });
      } catch (err: unknown) {
        return jsonResponse(400, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to process catalog request."),
        });
      }
    }

    // PATCH /api/categories/:id (Admin only)
    if (request.method === "PATCH" && categoryIdOrSlug) {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const body = await request.json();
        const updated = await catalogRepo.updateCategory(categoryIdOrSlug, body);
        if (!updated) {
          return jsonResponse(404, {
            success: false,
            error: `Category '${categoryIdOrSlug}' not found.`,
          });
        }
        return jsonResponse(200, { success: true, category: updated });
      } catch (err: unknown) {
        return jsonResponse(400, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to process catalog request."),
        });
      }
    }

    // DELETE /api/categories/:id (Admin only)
    if (request.method === "DELETE" && categoryIdOrSlug) {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const deleted = await catalogRepo.deleteCategory(categoryIdOrSlug);
        return jsonResponse(deleted ? 200 : 404, { success: deleted, deleted });
      } catch (err: any) {
        if (err?.code === "23503") {
          return jsonResponse(409, {
            success: false,
            error: "Cannot delete category because it is referenced by existing products.",
          });
        }
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to delete category."),
        });
      }
    }

    return jsonResponse(405, { success: false, error: "Method not allowed on /api/categories" });
  }

  // ----------------------------------------------------
  // /api/products
  // ----------------------------------------------------
  if (pathname.startsWith("/api/products")) {
    const parts = pathname
      .replace(/^\/api\/products\/?/, "")
      .split("/")
      .filter(Boolean);
    const productIdOrSlug = parts[0] ? safeDecodeURIComponent(parts[0]) : null;
    const subResource = parts[1] ? safeDecodeURIComponent(parts[1]) : null;
    if ((parts[0] && productIdOrSlug === null) || (parts[1] && subResource === null)) {
      return jsonResponse(400, { success: false, error: "Invalid product parameter encoding." });
    }

    if (subResource === "reviews") {
      return null;
    }

    // GET /api/products or /api/products/:slugOrId or /api/products/:id/variants (Admin only)
    if (request.method === "GET") {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }

      try {
        if (productIdOrSlug) {
          if (subResource === "variants") {
            const variants = await catalogRepo.getVariantsByProductId(productIdOrSlug);
            return jsonResponse(200, { success: true, count: variants.length, variants });
          }

          let product = await catalogRepo.findProductBySlug(productIdOrSlug);
          if (!product) {
            product = await catalogRepo.findProductById(productIdOrSlug);
          }
          if (!product) {
            return jsonResponse(404, {
              success: false,
              error: `Product '${productIdOrSlug}' not found.`,
            });
          }
          return jsonResponse(200, { success: true, product });
        }

        // Query products
        const category = url.searchParams.get("category") || undefined;
        const search = url.searchParams.get("q") || url.searchParams.get("search") || undefined;
        const material = url.searchParams.get("material") || undefined;
        const status = url.searchParams.get("status") || undefined;
        const includeInactive = url.searchParams.get("includeInactive") === "true";
        const page = url.searchParams.get("page") ? parseInt(url.searchParams.get("page")!, 10) : 1;
        const limit = url.searchParams.get("limit")
          ? parseInt(url.searchParams.get("limit")!, 10)
          : 50;

        const result = await catalogRepo.getAllProducts({
          category,
          search,
          material,
          status,
          includeInactive,
          page,
          limit,
        });

        return jsonResponse(200, {
          success: true,
          count: result.products.length,
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: Math.ceil(result.total / result.limit) || 1,
          products: result.products,
        });
      } catch (err: unknown) {
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to retrieve products."),
        });
      }
    }

    // POST /api/products (Admin only)
    if (request.method === "POST" && !productIdOrSlug) {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const body = await request.json();
        if (!body.name || !body.slug) {
          return jsonResponse(400, {
            success: false,
            error: "Product name and slug are required.",
          });
        }
        const created = await catalogRepo.createProduct(body);
        return jsonResponse(201, { success: true, product: created });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const isConflict = msg.includes("already exists");
        return jsonResponse(isConflict ? 409 : 400, {
          success: false,
          error: isConflict
            ? "A product with this slug or SKU already exists."
            : logAndSanitizeError("CatalogApi", err, "Failed to create product."),
        });
      }
    }

    // POST /api/products/:id/variants (Admin only)
    if (request.method === "POST" && productIdOrSlug && subResource === "variants") {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const body = await request.json();
        if (!body.name || !body.sku || body.price === undefined) {
          return jsonResponse(400, {
            success: false,
            error: "Variant name, sku and price are required.",
          });
        }
        const created = await catalogRepo.createVariant({
          ...body,
          productId: productIdOrSlug,
        });
        return jsonResponse(201, { success: true, variant: created });
      } catch (err: unknown) {
        return jsonResponse(400, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to process catalog request."),
        });
      }
    }

    // PATCH /api/products/:id (Admin only)
    if (request.method === "PATCH" && productIdOrSlug && !subResource) {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const body = await request.json();
        const updated = await catalogRepo.updateProduct(productIdOrSlug, body);
        if (!updated) {
          return jsonResponse(404, {
            success: false,
            error: `Product '${productIdOrSlug}' not found.`,
          });
        }
        return jsonResponse(200, { success: true, product: updated });
      } catch (err: unknown) {
        return jsonResponse(400, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to process catalog request."),
        });
      }
    }

    // DELETE /api/products/:id (Admin only)
    if (request.method === "DELETE" && productIdOrSlug && !subResource) {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const deleted = await catalogRepo.deleteProduct(productIdOrSlug);
        return jsonResponse(deleted ? 200 : 404, { success: deleted, deleted });
      } catch (err: any) {
        if (err?.code === "PRODUCT_IN_USE" || err?.code === "23503") {
          return jsonResponse(409, {
            success: false,
            code: "PRODUCT_IN_USE",
            error:
              "Cannot hard-delete product because it is referenced by order history. Archive it (status='INACTIVE') instead.",
          });
        }
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to delete product."),
        });
      }
    }

    return jsonResponse(405, { success: false, error: "Method not allowed on /api/products" });
  }

  // ----------------------------------------------------
  // /api/variants/:idOrSku/price
  // ----------------------------------------------------
  if (pathname.startsWith("/api/variants")) {
    const parts = pathname
      .replace(/^\/api\/variants\/?/, "")
      .split("/")
      .filter(Boolean);
    const variantIdOrSku = parts[0] ? safeDecodeURIComponent(parts[0]) : null;
    const action = parts[1] ? safeDecodeURIComponent(parts[1]) : null;
    if ((parts[0] && variantIdOrSku === null) || (parts[1] && action === null)) {
      return jsonResponse(400, { success: false, error: "Invalid variant parameter encoding." });
    }

    if (request.method === "GET" && variantIdOrSku) {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }

      try {
        let v = await catalogRepo.findVariantById(variantIdOrSku);
        if (!v) {
          v = await catalogRepo.findVariantBySku(variantIdOrSku);
        }
        if (!v) {
          return jsonResponse(404, {
            success: false,
            error: `Variant '${variantIdOrSku}' not found.`,
          });
        }
        return jsonResponse(200, { success: true, variant: v });
      } catch (err: unknown) {
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to retrieve variant."),
        });
      }
    }

    // PATCH /api/variants/:idOrSku/price (Admin only)
    if (request.method === "PATCH" && variantIdOrSku && action === "price") {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const body = await request.json();
        if (body.price === undefined) {
          return jsonResponse(400, { success: false, error: "New price is required." });
        }
        const updated = await catalogRepo.updateVariantPrice(
          variantIdOrSku,
          Number(body.price),
          body.mrp ? Number(body.mrp) : undefined,
        );
        if (!updated) {
          return jsonResponse(404, {
            success: false,
            error: `Variant '${variantIdOrSku}' not found.`,
          });
        }
        return jsonResponse(200, { success: true, variant: updated });
      } catch (err: unknown) {
        return jsonResponse(400, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to process catalog request."),
        });
      }
    }

    // DELETE /api/variants/:id (Admin only)
    if (request.method === "DELETE" && variantIdOrSku) {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(403, { success: false, error: auth.error });
      }

      try {
        const deleted = await catalogRepo.deleteVariant(variantIdOrSku);
        return jsonResponse(deleted ? 200 : 404, { success: deleted, deleted });
      } catch (err: any) {
        if (err?.code === "23503") {
          return jsonResponse(409, {
            success: false,
            error: "Cannot delete variant because it is referenced by existing orders or records.",
          });
        }
        return jsonResponse(500, {
          success: false,
          error: logAndSanitizeError("CatalogApi", err, "Failed to delete variant."),
        });
      }
    }

    return jsonResponse(405, { success: false, error: "Method not allowed on /api/variants" });
  }

  return null;
}
