import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import React from "react";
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
import SalesAnalytics from "@/admin/pages/SalesAnalytics";
import Payments from "@/admin/pages/Payments";
import Quotes from "@/admin/pages/Quotes";
import Replacements from "@/admin/pages/Replacements";
import Discounts from "@/admin/pages/Discounts";
import Reviews from "@/admin/pages/Reviews";
import Customers from "@/admin/pages/Customers";
import Messages from "@/admin/pages/Messages";
import Newsletter from "@/admin/pages/Newsletter";
import Reports from "@/admin/pages/Reports";
import Products from "@/admin/pages/Products";
import Inventory from "@/admin/pages/Inventory";
import Categories from "@/admin/pages/Categories";
import Users from "@/admin/pages/Users";
import Settings from "@/admin/pages/Settings";
import AuditLogs from "@/admin/pages/AuditLogs";
import Login from "@/admin/pages/Login";

const ALL_PAGES: Array<{ name: string; renderPage: () => React.ReactNode }> = [
  { name: "Dashboard", renderPage: () => <Dashboard /> },
  { name: "Orders", renderPage: () => <Orders /> },
  { name: "SalesAnalytics", renderPage: () => <SalesAnalytics /> },
  { name: "Payments", renderPage: () => <Payments /> },
  { name: "Quotes", renderPage: () => <Quotes /> },
  { name: "Replacements", renderPage: () => <Replacements /> },
  { name: "Discounts", renderPage: () => <Discounts /> },
  { name: "Reviews", renderPage: () => <Reviews /> },
  { name: "Customers", renderPage: () => <Customers /> },
  { name: "Messages", renderPage: () => <Messages /> },
  { name: "Newsletter", renderPage: () => <Newsletter /> },
  { name: "Reports", renderPage: () => <Reports /> },
  { name: "Products", renderPage: () => <Products /> },
  { name: "Inventory", renderPage: () => <Inventory /> },
  { name: "Categories", renderPage: () => <Categories /> },
  {
    name: "Users",
    renderPage: () => <Users currentAdminUser={TEST_ADMIN_USER} />,
  },
  {
    name: "Settings",
    renderPage: () => (
      <Settings healthStatus={{ status: "UP" }} currentAdminUser={TEST_ADMIN_USER} />
    ),
  },
  { name: "AuditLogs", renderPage: () => <AuditLogs /> },
  { name: "Login", renderPage: () => <Login /> },
];

describe("HV VERTEX — Admin Pages Smoke Test (Light & Dark Themes)", () => {
  beforeEach(() => {
    localStorage.clear();
    setStoredSession(TEST_ADMIN_USER);

    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as any;
    }

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            status: "UP",
            products: [],
            categories: [],
            orders: [],
            customers: [],
            payments: [],
            quotes: [],
            coupons: [],
            redemptions: [],
            replacements: [],
            reviews: [],
            messages: [],
            subscriptions: [],
            logs: [],
            metrics: {},
            stats: { payments: { successful: 0, pending: 0, failed: 0, refunded: 0 } },
            pagination: { page: 1, limit: 10, totalItems: 0, totalPages: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setStoredSession(null);
    localStorage.clear();
  });

  it.each(ALL_PAGES)(
    "renders $name without crashing in both light and dark themes",
    async ({ renderPage }) => {
      for (const theme of ["light", "dark"] as const) {
        let rendered!: ReturnType<typeof render>;
        await act(async () => {
          rendered = render(
            <div data-admin-theme={theme}>
              <ToastProvider>{renderPage()}</ToastProvider>
            </div>,
          );
        });
        expect(rendered.container.firstChild).not.toBeNull();
        expect(rendered.container.textContent?.trim().length).toBeGreaterThan(0);
        rendered.unmount();
      }
    },
  );
});
