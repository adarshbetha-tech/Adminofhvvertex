import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, act, waitFor } from "@testing-library/react";
import React from "react";
import { getLowStockThreshold } from "@/admin/services/adminApi";
import { ToastProvider } from "@/admin/context/ToastContext";
import { setStoredSession } from "@/admin/services/authApi";
import type { AdminUser } from "@/admin/types";

const TEST_ADMIN_USER: AdminUser = {
  id: "admin-test-01",
  fullName: "Test Administrator",
  email: "admin-test@example.com",
  role: "ADMIN",
  status: "ACTIVE",
  createdAt: "2026-01-01T00:00:00.000Z",
};

import Dashboard from "@/admin/pages/Dashboard";
import Orders from "@/admin/pages/Orders";
import Payments from "@/admin/pages/Payments";
import Customers from "@/admin/pages/Customers";
import Replacements from "@/admin/pages/Replacements";
import SalesAnalytics from "@/admin/pages/SalesAnalytics";
import Reports from "@/admin/pages/Reports";

const EMPTY_TARGET_PAGES: Array<{
  name: string;
  renderPage: () => React.ReactNode;
}> = [
  { name: "Dashboard", renderPage: () => <Dashboard /> },
  { name: "Orders", renderPage: () => <Orders /> },
  { name: "Payments", renderPage: () => <Payments /> },
  { name: "Customers", renderPage: () => <Customers /> },
  { name: "Replacements", renderPage: () => <Replacements /> },
  { name: "SalesAnalytics", renderPage: () => <SalesAnalytics /> },
  { name: "Reports", renderPage: () => <Reports /> },
];

describe("HV VERTEX Admin — Storage Version Migration & Admin Empty States", () => {
  beforeEach(() => {
    localStorage.clear();
    setStoredSession(TEST_ADMIN_USER);

    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
    }

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);

      if (url.includes("/api/admin/products")) {
        return new Response(
          JSON.stringify({
            success: true,
            products: [
              {
                id: "prod-keep-1",
                slug: "hex-nut",
                name: "Hex Nut",
                category: "nuts",
                price: 10,
                mrp: 15,
                stock: 50,
                variants: [{ id: "var-1", name: "M3 Pack", price: 10, stock: 50 }],
              },
            ],
            pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/api/admin/categories")) {
        return new Response(
          JSON.stringify({
            success: true,
            categories: [{ id: "nuts", name: "Nuts", slug: "nuts" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          status: "UP",
          orders: [],
          customers: [],
          payments: [],
          quotes: [],
          replacements: [],
          cancellations: [],
          damageClaims: [],
          coupons: [],
          reviews: [],
          messages: [],
          subscribers: [],
          logs: [],
          data: [],
          summary: {
            totalOrders: 0,
            totalRevenue: 0,
            averageOrderValue: 0,
            pendingOrders: 0,
            cancelledOrders: 0,
            refundedAmount: 0,
          },
          metrics: {
            totalOrders: 0,
            totalRevenue: 0,
            averageOrderValue: 0,
            pendingOrders: 0,
            totalCustomers: 0,
            activeCustomers: 0,
          },
          stats: {
            payments: { successful: 0, pending: 0, failed: 0, refunded: 0, totalAmount: 0 },
            orders: { total: 0, pending: 0, delivered: 0, cancelled: 0 },
            customers: { total: 0, verified: 0 },
          },
          pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 1 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setStoredSession(null);
    localStorage.clear();
  });

  it("purges stale admin store in adminApi getStore() when version is older than 4", () => {
    localStorage.setItem("vx-admin-store-version", "3");
    localStorage.setItem(
      "vertex_standalone_admin_store",
      JSON.stringify({ orders: [{ id: "STALE-ORDER" }] }),
    );

    getLowStockThreshold();
    expect(localStorage.getItem("vx-admin-store-version")).toBe("4");
    const migrated = JSON.parse(
      localStorage.getItem("vertex_standalone_admin_store") || "{}",
    );
    expect(
      Array.isArray(migrated.orders) &&
        migrated.orders.some((o: { id?: string }) => o.id === "STALE-ORDER"),
    ).toBe(false);
  });

  it.each(EMPTY_TARGET_PAGES)(
    "renders $name with zero business records and no NaN/Infinity/undefined artifacts",
    async ({ renderPage }) => {
      let rendered!: ReturnType<typeof render>;
      await act(async () => {
        rendered = render(<ToastProvider>{renderPage()}</ToastProvider>);
      });

      await waitFor(() => {
        expect(rendered.container.textContent?.trim().length).toBeGreaterThan(0);
      });

      const text = rendered.container.textContent ?? "";
      expect(text).not.toMatch(/\bNaN\b/);
      expect(text).not.toMatch(/\bInfinity\b/);
      expect(text).not.toMatch(/\bundefined\b/);
      rendered.unmount();
    },
  );
});
