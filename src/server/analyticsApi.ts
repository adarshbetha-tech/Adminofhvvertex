import {
  requireAdmin,
  createAuthErrorResponse,
  getCorsHeaders,
  logAndSanitizeError,
} from "./middleware/authMiddleware";
import { normalizeAdminPagination } from "./db";
import * as analyticsRepo from "./db/repositories/analyticsRepository";

export async function handleAnalyticsFetchApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (!pathname.startsWith("/api/admin/analytics")) {
    return null;
  }

  const jsonResponse = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        ...getCorsHeaders(request),
        "Content-Type": "application/json; charset=utf-8",
      },
    });

  // Always enforce Admin authentication + ADMIN role on all /api/admin/analytics/* endpoints
  const auth = await requireAdmin(request);
  if (!auth.authenticated) {
    return createAuthErrorResponse(auth, request);
  }

  if (request.method !== "GET") {
    return jsonResponse(405, {
      success: false,
      error: "Method not allowed on /api/admin/analytics.",
    });
  }

  let dateWindow: analyticsRepo.AnalyticsDateWindow;
  try {
    dateWindow = analyticsRepo.resolveAnalyticsDateWindow({
      preset: url.searchParams.get("preset") || undefined,
      startDate: url.searchParams.get("startDate") || undefined,
      endDate: url.searchParams.get("endDate") || undefined,
    });
  } catch (err: unknown) {
    if (err instanceof analyticsRepo.AnalyticsValidationError) {
      return jsonResponse(400, { success: false, error: err.message });
    }
    return jsonResponse(400, { success: false, error: "Invalid analytics date range parameters." });
  }

  // GET /api/admin/analytics/overview | /api/admin/analytics/reports | /api/admin/analytics/summary
  if (
    pathname === "/api/admin/analytics/overview" ||
    pathname === "/api/admin/analytics/reports" ||
    pathname === "/api/admin/analytics/summary"
  ) {
    try {
      const overview = await analyticsRepo.getAdminAnalyticsOverview(dateWindow);
      return jsonResponse(200, {
        success: true,
        ...overview,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError(
          "AnalyticsApi",
          err,
          "Failed to load reports and analytics overview.",
        ),
      });
    }
  }

  // GET /api/admin/analytics/sales
  if (pathname === "/api/admin/analytics/sales") {
    let granularity: analyticsRepo.AnalyticsGranularity;
    try {
      granularity = analyticsRepo.normalizeAnalyticsGranularity(
        url.searchParams.get("granularity"),
      );
    } catch (err: unknown) {
      if (err instanceof analyticsRepo.AnalyticsValidationError) {
        return jsonResponse(400, { success: false, error: err.message });
      }
      return jsonResponse(400, { success: false, error: "Invalid granularity parameter." });
    }

    const search =
      url.searchParams.get("productSearch") || url.searchParams.get("search") || undefined;
    const category = url.searchParams.get("category") || undefined;
    const sortBy = url.searchParams.get("sortBy") || undefined;
    const sortOrder = url.searchParams.get("sortOrder") || undefined;
    const { page, limit } = normalizeAdminPagination(
      {
        page: url.searchParams.get("page"),
        limit: url.searchParams.get("limit"),
      },
      20,
      200,
    );

    try {
      const analytics = await analyticsRepo.getAdminSalesAnalytics({
        window: dateWindow,
        granularity,
        productSearch: search,
        category,
        sortBy,
        sortOrder,
        page,
        limit,
      });
      return jsonResponse(200, {
        success: true,
        ...analytics,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AnalyticsApi", err, "Failed to load sales analytics."),
      });
    }
  }

  // GET /api/admin/analytics/products
  if (pathname === "/api/admin/analytics/products") {
    const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
    const category = url.searchParams.get("category") || undefined;
    const sortBy = url.searchParams.get("sortBy") || undefined;
    const sortOrder = url.searchParams.get("sortOrder") || undefined;
    const { page, limit } = normalizeAdminPagination(
      {
        page: url.searchParams.get("page"),
        limit: url.searchParams.get("limit"),
      },
      20,
      200,
    );

    try {
      const productAnalytics = await analyticsRepo.queryProductAndCategorySales(dateWindow, {
        search,
        category,
        sortBy,
        sortOrder,
        page,
        limit,
      });
      return jsonResponse(200, {
        success: true,
        currency: "INR",
        dateRange: dateWindow,
        ...productAnalytics,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AnalyticsApi", err, "Failed to load product sales analytics."),
      });
    }
  }

  return jsonResponse(404, { success: false, error: "Not found" });
}
