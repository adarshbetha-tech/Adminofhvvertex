import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { handleAnalyticsFetchApi } from "@/server/analyticsApi";
import * as db from "@/server/db";
import * as analyticsRepo from "@/server/db/repositories/analyticsRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as userRepo from "@/server/db/repositories/userRepository";
import { sha256 } from "@/server/crypto";
import * as adminApi from "@/admin/services/adminApi";
import AdminReports from "@/admin/pages/Reports";
import SalesAnalytics from "@/admin/pages/SalesAnalytics";
import { ToastProvider } from "@/admin/context/ToastContext";

const ADMIN_TOKEN = "valid_admin_analytics_tok";
const CUST_TOKEN = "valid_cust_analytics_tok";

function setupAuthMocks() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockImplementation(async (hash: string) => {
    if (hash === sha256(ADMIN_TOKEN)) {
      return {
        id: "sess_admin_an_1",
        userId: "admin-1",
        tokenHash: hash,
        role: "ADMIN",
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };
    }
    if (hash === sha256(CUST_TOKEN)) {
      return {
        id: "sess_cust_an_1",
        userId: "cust-1",
        tokenHash: hash,
        role: "CUSTOMER",
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };
    }
    return null;
  });

  vi.spyOn(userRepo, "findUserById").mockImplementation(async (id: string) => {
    if (id === "admin-1") {
      return {
        id: "admin-1",
        name: "HR Admin",
        fullName: "HR Admin",
        email: "hr@hvvertex.in",
        phone: "+919999999999",
        role: "ADMIN" as const,
        status: "ACTIVE" as const,
        isActive: true,
        mfaEnabled: true,
        emailVerified: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        passwordHash: "",
      };
    }
    if (id === "cust-1") {
      return {
        id: "cust-1",
        name: "Customer",
        fullName: "Customer",
        email: "buyer@example.com",
        phone: "+919000000001",
        role: "CUSTOMER" as const,
        status: "ACTIVE" as const,
        isActive: true,
        mfaEnabled: false,
        emailVerified: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        passwordHash: "",
      };
    }
    return null;
  });

  vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
}

describe("Phase 3.4: Reports & Sales Analytics Backend Integration", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("1. Enforces Admin authentication, ADMIN role, HTTP method, and 404 sub-routes under /api/admin/analytics/*", async () => {
    setupAuthMocks();
    const overviewSpy = vi.spyOn(analyticsRepo, "getAdminAnalyticsOverview");

    const paths = [
      "/api/admin/analytics/overview",
      "/api/admin/analytics/reports",
      "/api/admin/analytics/sales",
      "/api/admin/analytics/products",
    ];

    for (const path of paths) {
      const unauth = await handleAnalyticsFetchApi(
        new Request(`https://admin.hvvertex.in${path}`, { method: "GET" }),
      );
      expect(unauth?.status).toBe(401);

      const spoofed = await handleAnalyticsFetchApi(
        new Request(`https://admin.hvvertex.in${path}`, {
          method: "GET",
          headers: { "X-Admin-Role": "ADMIN" },
        }),
      );
      expect(spoofed?.status).toBe(401);

      const cust = await handleAnalyticsFetchApi(
        new Request(`https://admin.hvvertex.in${path}`, {
          method: "GET",
          headers: { Cookie: `vertex_admin_session_token=${CUST_TOKEN}` },
        }),
      );
      expect(cust?.status).toBe(403);
    }

    const postRes = await handleAnalyticsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/analytics/overview", {
        method: "POST",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(postRes?.status).toBe(405);

    const unknownRes = await handleAnalyticsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/analytics/nonexistent", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(unknownRes?.status).toBe(404);
    expect(overviewSpy).not.toHaveBeenCalled();
  });

  it("2. Aggregates across large full datasets (>50 orders, >100 products) accurately in INR without truncation", async () => {
    setupAuthMocks();

    const querySpy = vi.spyOn(db, "query").mockImplementation(async (sql: any) => {
      const text = String(sql);
      if (text.includes("FROM refunds r")) {
        return {
          rows: [
            {
              total_refunds: 91,
              successful_refunds: 88,
              pending_refunds: 2,
              failed_refunds: 1,
              total_refunded_amount: "94598.00",
              pending_refund_amount: "503.00",
              failed_refund_amount: "1330.00",
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("FROM orders o") && text.includes("all_orders_amount")) {
        expect(text).not.toContain("LIMIT 50");
        return {
          rows: [
            {
              total_orders: 652,
              active_orders: 560,
              paid_orders: 188,
              pending_payment_orders: 372,
              delivered_orders: 17,
              shipped_orders: 39,
              pending_orders: 504,
              cancelled_orders: 92,
              refunded_orders: 54,
              gross_revenue: "213393.58",
              all_orders_amount: "306489.58",
              paid_revenue: "116763.88",
              pending_revenue: "96629.70",
              cancelled_amount: "93096.00",
              refunded_order_amount: "78428.00",
              cod_orders: 43,
              cod_revenue: "22150.00",
              prepaid_orders: 517,
              prepaid_revenue: "191243.58",
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("GROUP BY UPPER(COALESCE(o.order_status")) {
        return {
          rows: [
            { status: "PENDING", count: 500, total_amount: "155557.58" },
            { status: "CANCELLED", count: 92, total_amount: "93096.00" },
            { status: "SHIPPED", count: 39, total_amount: "28170.00" },
            { status: "DELIVERED", count: 17, total_amount: "19394.00" },
            { status: "CONFIRMED", count: 4, total_amount: "10272.00" },
          ],
          rowCount: 5,
        } as any;
      }
      if (text.includes("FROM payments p")) {
        return {
          rows: [
            {
              total_payments: 410,
              paid_payments: 296,
              pending_payments: 76,
              failed_payments: 38,
              refunded_payments: 0,
              captured_amount: "209783.38",
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("FROM users u")) {
        return {
          rows: [
            {
              total_registered: 120,
              individual_customers: 116,
              b2b_customers: 4,
              active_customers: 120,
              new_customers_in_range: 15,
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("repeat_customers")) {
        return { rows: [{ ordering_customers: 39, repeat_customers: 17 }], rowCount: 1 } as any;
      }
      if (text.includes("ORDER BY total_spent DESC")) {
        return {
          rows: [
            {
              name: "Apex Industrial",
              email: "proc@apex.in",
              order_count: 12,
              total_spent: "48500.00",
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("FROM products p") && text.includes("total_valuation")) {
        expect(text).not.toContain("LIMIT 100");
        return {
          rows: [
            {
              total_products: 105,
              total_variants: 410,
              total_stock_units: "174140",
              total_valuation: "174140.00",
              out_of_stock_variants: 4,
              low_stock_variants: 12,
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("FROM categories c")) {
        return {
          rows: [
            {
              id: "cat-fasteners",
              name: "Fasteners",
              slug: "fasteners",
              description: "SS304 Fasteners",
              products_count: 80,
              variants_count: 350,
              stock_units: "150000",
              valuation: "150000.00",
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("DATE_TRUNC('year'") || text.includes("DATE_TRUNC('day'")) {
        return {
          rows: [
            {
              bucket_key: "2026",
              revenue: "213393.58",
              paid_revenue: "116763.88",
              order_count: 560,
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("daily_orders")) {
        return {
          rows: [
            {
              daily_orders: 14,
              daily_revenue: "1969.00",
              weekly_orders: 59,
              weekly_revenue: "5218.00",
              monthly_orders: 70,
              monthly_revenue: "6981.00",
              yearly_orders: 560,
              yearly_revenue: "213393.58",
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("GROUP BY p.id, p.name, p.slug, c.name")) {
        return {
          rows: Array.from({ length: 120 }, (_, i) => ({
            id: `prod_${i + 1}`,
            name: `Fastener ${i + 1}`,
            primary_sku: `SKU-${i + 1}`,
            category_name: "Fasteners",
          })),
          rowCount: 120,
        } as any;
      }
      if (text.includes("FROM order_items oi")) {
        return {
          rows: [
            {
              product_key: "prod_1",
              product_name: "Fastener 1",
              sku: "SKU-1",
              category_name: "Fasteners",
              units_sold: "2500",
              revenue: "50000.00",
              order_count: 42,
            },
          ],
          rowCount: 1,
        } as any;
      }
      return { rows: [], rowCount: 0 } as any;
    });

    const ovRes = await handleAnalyticsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/analytics/overview", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(ovRes?.status).toBe(200);
    const ovBody = await ovRes!.json();
    expect(ovBody.currency).toBe("INR");
    expect(ovBody.orders.totalOrders).toBe(652);
    expect(ovBody.orders.grossRevenue).toBe(213393.58);
    expect(ovBody.orders.netRevenue).toBe(118795.58);
    expect(ovBody.orders.averageOrderValue).toBe(381.06);
    expect(ovBody.inventory.totalProducts).toBe(105);
    expect(ovBody.refunds.totalRefundedAmount).toBe(94598);

    const salesRes = await handleAnalyticsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/analytics/sales?granularity=yearly", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(salesRes?.status).toBe(200);
    const salesBody = await salesRes!.json();
    expect(salesBody.kpis.totalOrders).toBe(652);
    expect(salesBody.allProductSalesCount).toBe(120);
    expect(salesBody.topSelling[0].unitsSold).toBe(2500);
    expect(salesBody.timeSeries[0]).toEqual(
      expect.objectContaining({ key: "2026", revenue: 213393.58, orderCount: 560 }),
    );
    expect(querySpy).toHaveBeenCalled();
  });

  it("3. Validates date-range filters and granularity parameters and propagates parameterized SQL dates", async () => {
    setupAuthMocks();

    const invalidPreset = await handleAnalyticsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/analytics/sales?preset=invalid", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(invalidPreset?.status).toBe(400);

    const invalidOrder = await handleAnalyticsFetchApi(
      new Request(
        "https://admin.hvvertex.in/api/admin/analytics/overview?preset=custom&startDate=2026-12-10&endDate=2026-12-01",
        {
          method: "GET",
          headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
        },
      ),
    );
    expect(invalidOrder?.status).toBe(400);

    const invalidGranularity = await handleAnalyticsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/analytics/sales?granularity=hourly", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(invalidGranularity?.status).toBe(400);

    const capturedParams: unknown[][] = [];
    vi.spyOn(db, "query").mockImplementation(async (_sql: any, params?: unknown[]) => {
      if (Array.isArray(params) && params.length > 0) capturedParams.push(params);
      return { rows: [], rowCount: 0 } as any;
    });

    const filteredRes = await handleAnalyticsFetchApi(
      new Request(
        "https://admin.hvvertex.in/api/admin/analytics/overview?preset=custom&startDate=2026-11-01&endDate=2026-11-30",
        {
          method: "GET",
          headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
        },
      ),
    );
    expect(filteredRes?.status).toBe(200);
    const filteredBody = await filteredRes!.json();
    expect(filteredBody.dateRange.startAt).toBe("2026-11-01T00:00:00.000Z");
    expect(filteredBody.dateRange.endAt).toBe("2026-11-30T23:59:59.999Z");
    expect(
      capturedParams.some(
        (p) => p[0] === "2026-11-01T00:00:00.000Z" && p[1] === "2026-11-30T23:59:59.999Z",
      ),
    ).toBe(true);
  });

  it("4. Handles empty datasets cleanly without NaN or Infinity", async () => {
    setupAuthMocks();
    vi.spyOn(db, "query").mockResolvedValue({ rows: [], rowCount: 0 } as any);

    const salesRes = await handleAnalyticsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/analytics/sales", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(salesRes?.status).toBe(200);
    const body = await salesRes!.json();
    expect(body.kpis.totalOrders).toBe(0);
    expect(body.kpis.grossRevenue).toBe(0);
    expect(body.kpis.averageOrderValue).toBe(0);
    expect(body.kpis.cancellationRate).toBe(0);
    expect(body.timeSeries).toEqual([]);
    expect(body.productSales).toEqual([]);
  });

  it("5. Sanitizes database errors on analytics endpoints without leaking raw DB details", async () => {
    setupAuthMocks();
    vi.spyOn(db, "query").mockRejectedValue(
      new Error("FATAL: password authentication failed at aws-0.pooler.supabase.com"),
    );

    const res = await handleAnalyticsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/analytics/sales", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(res?.status).toBe(500);
    const body = await res!.json();
    expect(body.success).toBe(false);
    expect(body.error).not.toContain("FATAL");
    expect(body.error).not.toContain("pooler.supabase.com");
  });

  it("6. adminApi calls real analytics endpoints with credentials and never falls back to localStorage", async () => {
    localStorage.setItem(
      "hv_vertex_admin_store",
      JSON.stringify({ orders: [{ id: "FAKE-ORD", totalAmount: 999999 }] }),
    );

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            currency: "INR",
            orders: { totalOrders: 652, grossRevenue: 213393.58 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    await expect(adminApi.getAdminAnalyticsSales()).rejects.toThrow("Forbidden");

    const ok = await adminApi.getAdminAnalyticsOverview({ preset: "all" });
    expect(ok.orders.totalOrders).toBe(652);
    expect(fetchSpy.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("7. Reports & SalesAnalytics UI render server-aggregated full-DB metrics, filter dates, and show ErrorState on failures", async () => {
    const overviewMock = vi
      .spyOn(adminApi, "getAdminAnalyticsOverview")
      .mockResolvedValueOnce({
        success: true,
        currency: "INR",
        dateRange: { preset: "all", startAt: null, endAt: null, label: "All Time" },
        orders: {
          totalOrders: 652,
          activeOrders: 560,
          paidOrders: 188,
          pendingPaymentOrders: 372,
          cancelledOrders: 92,
          refundedOrders: 54,
          grossRevenue: 213393.58,
          netRevenue: 118795.58,
          averageOrderValue: 381.06,
        },
        refunds: { totalRefunds: 91, successfulRefunds: 88, totalRefundedAmount: 94598 },
        customers: { totalRegisteredCustomers: 120, repeatCustomersInRange: 17 },
        inventory: {
          totalProducts: 105,
          totalVariants: 410,
          totalStockUnits: 174140,
          totalInventoryValuation: 174140,
          lowStockVariants: 12,
          outOfStockVariants: 4,
          categoryShare: [
            {
              id: "cat-fasteners",
              name: "Fasteners",
              slug: "fasteners",
              productsCount: 80,
              variantsCount: 350,
              stockUnits: 150000,
              valuation: 150000,
              description: "SS304 Fasteners",
            },
          ],
        },
        statusBreakdown: [{ status: "DELIVERED", count: 17, totalAmount: 19394 }],
        periodSummary: {
          daily: { orders: 14, revenue: 1969 },
          weekly: { orders: 59, revenue: 5218 },
          monthly: { orders: 70, revenue: 6981 },
          yearly: { orders: 560, revenue: 213393.58 },
        },
      })
      .mockRejectedValueOnce(new Error("Reports database query failed"));

    render(
      <ToastProvider>
        <AdminReports />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("reports-kpi-orders").textContent).toContain("652 Orders");
      expect(screen.getByTestId("reports-kpi-valuation").textContent).toContain("1,74,140");
    });

    fireEvent.click(screen.getByTestId("reports-date-preset-30d"));
    await waitFor(() => {
      expect(overviewMock).toHaveBeenLastCalledWith(expect.objectContaining({ preset: "30d" }));
      expect(screen.getByTestId("reports-error").textContent).toContain(
        "Reports database query failed",
      );
    });

    cleanup();

    const salesMock = vi.spyOn(adminApi, "getAdminAnalyticsSales").mockResolvedValue({
      success: true,
      currency: "INR",
      dateRange: { preset: "all", startAt: null, endAt: null, label: "All Time" },
      granularity: "daily",
      kpis: {
        totalOrders: 652,
        activeOrders: 560,
        paidOrders: 188,
        pendingPaymentOrders: 372,
        deliveredOrders: 17,
        shippedOrders: 39,
        pendingOrders: 504,
        cancelledOrders: 92,
        refundedOrders: 54,
        grossRevenue: 213393.58,
        netRevenue: 118795.58,
        paidRevenue: 116763.88,
        averageOrderValue: 381.06,
        cancellationRate: 14.11,
        cancelledAmount: 93096,
      },
      timeSeries: [{ key: "2026-12-10", label: "Dec 10", revenue: 1969, orderCount: 14 }],
      paymentBreakdown: {
        prepaidOrders: 517,
        prepaidRevenue: 191243.58,
        prepaidShare: 89.62,
        codOrders: 43,
        codRevenue: 22150,
        codShare: 10.38,
      },
      refunds: {
        totalRefunds: 91,
        successfulRefunds: 88,
        pendingRefunds: 2,
        totalRefundedAmount: 94598,
        pendingRefundAmount: 503,
      },
      customers: {
        totalRegisteredCustomers: 120,
        b2bCustomers: 4,
        orderingCustomersInRange: 39,
        repeatCustomersInRange: 17,
      },
      categorySales: [
        { categoryName: "Fasteners", unitsSold: 1200, revenue: 180000, sharePercent: 84.35 },
      ],
      topSelling: [
        {
          id: "p1",
          name: "M6 Hex Bolt",
          sku: "BLT-M6",
          categoryName: "Fasteners",
          unitsSold: 1200,
          revenue: 180000,
          averagePrice: 150,
          sharePercent: 84.35,
        },
      ],
      leastSelling: [
        {
          id: "p2",
          name: "Spring Washer",
          sku: "WSH-M3",
          categoryName: "Fasteners",
          unitsSold: 0,
          revenue: 0,
          averagePrice: 0,
          sharePercent: 0,
        },
      ],
      productSales: [
        {
          id: "p1",
          name: "M6 Hex Bolt",
          sku: "BLT-M6",
          categoryName: "Fasteners",
          unitsSold: 1200,
          revenue: 180000,
          orderCount: 40,
          averagePrice: 150,
          sharePercent: 84.35,
        },
      ],
      productPagination: { page: 1, limit: 10, totalItems: 127, totalPages: 13 },
      allProductSalesCount: 127,
      categoriesList: ["Fasteners"],
    });

    render(
      <ToastProvider>
        <SalesAnalytics />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("kpi-total-orders").textContent).toContain("652");
      expect(screen.getByText(/Displaying 1 of 127 catalog\/sold products/)).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("granularity-yearly"));
    await waitFor(() => {
      expect(salesMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ granularity: "yearly" }),
      );
    });
  });
});
