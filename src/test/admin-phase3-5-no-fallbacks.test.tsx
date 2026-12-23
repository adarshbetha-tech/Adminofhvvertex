import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import React from "react";
import * as adminApi from "@/admin/services/adminApi";
import AdminProducts from "@/admin/pages/Products";
import AdminCategories from "@/admin/pages/Categories";
import AdminUsers from "@/admin/pages/Users";
import AdminSettings from "@/admin/pages/Settings";
import { ToastProvider } from "@/admin/context/ToastContext";
import { handleCatalogFetchApi } from "@/server/catalogApi";
import { handleInventoryFetchApi } from "@/server/inventoryApi";
import { handleAdminModulesFetchApi } from "@/server/adminModulesApi";
import { handleFetchApi } from "@/server/ordersApi";
import * as catalogRepo from "@/server/db/repositories/catalogRepository";
import * as inventoryRepo from "@/server/db/repositories/inventoryRepository";
import * as orderRepo from "@/server/db/repositories/orderRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as db from "@/server/db";

function mockAdminSession() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
    id: "sess_p35_admin",
    userId: "adm_p35_1",
    tokenHash: "hash",
    role: "ADMIN",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    lastActiveAt: new Date(),
  });
  vi.spyOn(userRepo, "findUserById").mockResolvedValue({
    id: "adm_p35_1",
    name: "HR Admin",
    fullName: "HR Admin",
    email: "hr@hvvertex.in",
    phone: "+919876543210",
    role: "ADMIN",
    status: "ACTIVE",
    isActive: true,
    mfaEnabled: true,
    emailVerified: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    passwordHash: "pbkdf2:sha512:220000:00:00",
  });
  vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
}

describe("Phase 3.5: Remove Remaining Mock Data & Silent Fallbacks", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  describe("1. No fake data or silent fallbacks in adminApi.ts on HTTP 500 / network errors", () => {
    it("all core read operations reject on HTTP 500 instead of returning mock or localStorage data", async () => {
      localStorage.setItem(
        "vertex_standalone_admin_store",
        JSON.stringify({
          products: [{ id: "stale-prod", name: "Stale Product" }],
          orders: [{ id: "stale-ord", orderNumber: "STALE-1" }],
          quotes: [{ id: "stale-rfq", rfqNumber: "RFQ-STALE" }],
          coupons: [{ id: "stale-coup", code: "STALE10" }],
          reviews: [{ id: "stale-rev", rating: 5 }],
          newsletter: [{ id: "stale-nl", email: "stale@example.com" }],
          auditLogs: [{ id: "stale-log", action: "PORTAL_INITIALIZED" }],
          stockMovements: [{ id: "stale-mov", sku: "STALE" }],
        }),
      );
      localStorage.setItem("vx-admin-store-version", "4");

      vi.spyOn(globalThis, "fetch").mockImplementation(
        async () =>
          new Response(
            JSON.stringify({ success: false, error: "Database connection unavailable" }),
            {
              status: 500,
              headers: { "Content-Type": "application/json" },
            },
          ),
      );

      await expect(adminApi.getSystemHealth()).rejects.toThrow(/HTTP 500|Database connection/);
      await expect(adminApi.getAdminDashboardStats()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminProducts()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminProductDetails("prod-1")).rejects.toThrow(
        /Database connection/,
      );
      await expect(adminApi.getAdminCategories()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminCategoryDetails("fasteners")).rejects.toThrow(
        /Database connection/,
      );
      await expect(adminApi.getAdminOrders()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminOrderById("ord-1")).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminPayments()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminPaymentDetail("pay-1")).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminPaymentConfig()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminQuotes()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminQuoteById("q-1")).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminQuoteMetrics()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminQuoteHistory("q-1")).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminQuoteAttachments()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminQuoteAttachmentById("att-1")).rejects.toThrow(
        /Database connection/,
      );
      await expect(adminApi.getAdminCoupons()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminCouponMetrics()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminCouponRedemptions()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminCustomers()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminCustomerDetails("cust-1")).rejects.toThrow(
        /Database connection/,
      );
      await expect(adminApi.getAdminNewsletterSubscriptions()).rejects.toThrow(
        /Database connection/,
      );
      await expect(adminApi.getAdminAuditLogs()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminReviews()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminStockMovements()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminShipments()).rejects.toThrow(/Database connection/);
      await expect(adminApi.getAdminStoreSettings()).rejects.toThrow(/Database connection/);
    });

    it("all write operations reject on HTTP 500 instead of returning fake success", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(
        async () =>
          new Response(JSON.stringify({ success: false, error: "PostgreSQL write rejected" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          }),
      );

      await expect(adminApi.createAdminProduct({ name: "Screw" })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.updateAdminProduct("p-1", { price: 2 })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.updateProductPrice("p-1", 5)).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.deleteAdminProduct("p-1")).rejects.toThrow(/PostgreSQL write rejected/);
      await expect(adminApi.createAdminCategory({ name: "Fasteners" })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.updateAdminCategory("c-1", { name: "Nuts" })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.updateVariantStock("v-1", 25)).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(
        adminApi.updateAdminOrderStatus("o-1", { orderStatus: "SHIPPED" }),
      ).rejects.toThrow(/PostgreSQL write rejected/);
      await expect(adminApi.reconcileAdminPayment("pay-1")).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(
        adminApi.updateAdminPaymentConfig({ merchantUpiId: "test@upi" }),
      ).rejects.toThrow(/PostgreSQL write rejected/);
      await expect(adminApi.updateAdminQuote("q-1", { status: "QUOTED" })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.convertAdminQuoteToOrder("q-1")).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.createAdminCoupon({ code: "TEST10" })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.updateAdminCoupon("cp-1", { discountValue: 5 })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.deleteAdminCoupon("cp-1")).rejects.toThrow(/PostgreSQL write rejected/);
      await expect(adminApi.toggleAdminCouponStatus("cp-1", "inactive")).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.extendAdminCouponExpiry("cp-1", { daysToAdd: 7 })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.updateAdminUserRole("u-1", { role: "CUSTOMER" })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.moderateAdminReview("r-1", "APPROVED")).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.deleteAdminReview("r-1")).rejects.toThrow(/PostgreSQL write rejected/);
      await expect(adminApi.updateLowStockThreshold(75)).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.updateConsignorSettings({ companyName: "Test Co" })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.createAdminShipment({ orderId: "o-1" })).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
      await expect(adminApi.updateAdminShipmentStatus("s-1", "DISPATCHED")).rejects.toThrow(
        /PostgreSQL write rejected/,
      );
    });

    it("returns genuine empty arrays for empty database responses without re-seeding mock items", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any) => {
        const url = typeof input === "string" ? input : input?.url || "";
        if (url.includes("/api/products")) {
          return new Response(JSON.stringify({ success: true, products: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/api/categories")) {
          return new Response(JSON.stringify({ success: true, categories: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/api/inventory/movements")) {
          return new Response(JSON.stringify({ success: true, total: 0, movements: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      });

      const prodRes = await adminApi.getAdminProducts({ scope: "all" });
      expect(prodRes.products).toEqual([]);

      const catRes = await adminApi.getAdminCategories();
      expect(catRes.categories).toEqual([]);

      const movRes = await adminApi.getAdminStockMovements();
      expect(movRes.movements).toEqual([]);
    });

    it("persists and reads payment_config and inventory_settings via /api/admin/settings", async () => {
      const dbSettings: Record<string, any> = {};
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input?.url || "";
        if (url.includes("/api/admin/settings") && init?.method === "PUT") {
          const parsed = JSON.parse(String(init.body || "{}"));
          Object.assign(dbSettings, parsed);
          return new Response(JSON.stringify({ success: true, settings: dbSettings }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/api/admin/settings")) {
          return new Response(JSON.stringify({ success: true, settings: dbSettings }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ success: false }), { status: 404 });
      });

      const savedPay = await adminApi.updateAdminPaymentConfig({
        merchantUpiId: "hvvertex@icici",
        merchantName: "HV VERTEX",
        upiEnabled: true,
      });
      expect(savedPay.config.merchantUpiId).toBe("hvvertex@icici");

      const readPay = await adminApi.getAdminPaymentConfig();
      expect(readPay.config.merchantUpiId).toBe("hvvertex@icici");

      const thresholdRes = await adminApi.updateLowStockThreshold(35, "HR Admin");
      expect(thresholdRes.threshold).toBe(35);
      expect(adminApi.getLowStockThreshold()).toBe(35);
    });
  });

  describe("2. Backend route security, DB error sanitization & zero fallback responses", () => {
    it("GET /api/customers returns 401/403 unauthenticated and sanitized 500 on PostgreSQL error", async () => {
      const unauth = await handleFetchApi(new Request("http://localhost:3001/api/customers"));
      expect(unauth?.status).toBe(401);

      mockAdminSession();
      vi.spyOn(db, "adminQuery").mockRejectedValue(
        new Error('FATAL: password authentication failed for user "postgres"'),
      );
      const dbErrRes = await handleFetchApi(
        new Request("http://localhost:3001/api/customers", {
          headers: { Authorization: "Bearer valid-admin-tok" },
        }),
      );
      expect(dbErrRes?.status).toBe(500);
      const body = await dbErrRes!.json();
      expect(body.success).toBe(false);
      expect(body.error).not.toContain("password authentication failed");
    });

    it("GET /api/orders/:id returns sanitized 500 on DB failure rather than fake 404 or orders.json fallback", async () => {
      mockAdminSession();
      vi.spyOn(orderRepo, "findOrderById").mockRejectedValue(
        new Error('relation "orders" does not exist'),
      );
      const res = await handleFetchApi(
        new Request("http://localhost:3001/api/orders/HV-1001", {
          headers: { Authorization: "Bearer valid-admin-tok" },
        }),
      );
      expect(res?.status).toBe(500);
      const body = await res!.json();
      expect(body.success).toBe(false);
      expect(body.error).not.toContain("relation");
    });

    it("catalog & inventory GET routes return sanitized 500 when repositories throw", async () => {
      mockAdminSession();
      vi.spyOn(catalogRepo, "getAllProducts").mockRejectedValue(
        new Error("ECONNREFUSED 127.0.0.1:5432"),
      );
      vi.spyOn(catalogRepo, "getAllCategories").mockRejectedValue(
        new Error("ECONNREFUSED 127.0.0.1:5432"),
      );
      vi.spyOn(inventoryRepo, "getStockMovements").mockRejectedValue(
        new Error("ECONNREFUSED 127.0.0.1:5432"),
      );

      const prodRes = await handleCatalogFetchApi(
        new Request("http://localhost:3001/api/products", {
          headers: { Authorization: "Bearer valid-admin-tok" },
        }),
      );
      expect(prodRes?.status).toBe(500);
      const prodJson = await prodRes?.json();
      expect(prodJson.error).not.toContain("ECONNREFUSED");

      const catRes = await handleCatalogFetchApi(
        new Request("http://localhost:3001/api/categories", {
          headers: { Authorization: "Bearer valid-admin-tok" },
        }),
      );
      expect(catRes?.status).toBe(500);

      const invRes = await handleInventoryFetchApi(
        new Request("http://localhost:3001/api/inventory/movements", {
          headers: { Authorization: "Bearer valid-admin-tok" },
        }),
      );
      expect(invRes?.status).toBe(500);
    });

    it("POST /api/rfq/upload-attachment rejects missing fileData instead of returning mock_data", async () => {
      const unauth = await handleAdminModulesFetchApi(
        new Request("http://localhost:3001/api/rfq/upload-attachment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: "spec.pdf", fileType: "application/pdf" }),
        }),
      );
      expect(unauth?.status).toBe(401);

      mockAdminSession();
      const missingRes = await handleAdminModulesFetchApi(
        new Request("http://localhost:3001/api/rfq/upload-attachment", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer valid-admin-tok",
          },
          body: JSON.stringify({
            fileName: "spec.pdf",
            fileType: "application/pdf",
            fileSize: 100,
          }),
        }),
      );
      expect(missingRes?.status).toBe(400);
      const missingJson = await missingRes?.json();
      expect(missingJson.success).toBe(false);
    });
  });

  describe("3. Admin UI error displays (zero demo-mode fake success)", () => {
    it("AdminUsers renders an explicit error banner when getAdminCustomers fails", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ success: false, error: "Customer directory unavailable" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      );

      render(
        <ToastProvider>
          <AdminUsers currentAdminUser={{ id: "a1", email: "hr@hvvertex.in", role: "ADMIN" }} />
        </ToastProvider>,
      );

      expect(await screen.findByText(/Customer directory unavailable/i)).toBeInTheDocument();
    });

    it("AdminCategories shows an error instead of demo-mode warning when createAdminCategory fails", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input?.url || "";
        if (url.includes("/api/categories") && init?.method === "POST") {
          return new Response(JSON.stringify({ success: false, error: "DB write failure" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ success: true, categories: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      render(
        <ToastProvider>
          <AdminCategories />
        </ToastProvider>,
      );

      const addBtn = await screen.findByRole("button", { name: /add category/i });
      fireEvent.click(addBtn);

      const nameInput = await screen.findByLabelText(/Category Name \*/i);
      fireEvent.change(nameInput, { target: { value: "Washers" } });

      const saveBtn = screen.getByRole("button", { name: /create category/i });
      fireEvent.click(saveBtn);

      await waitFor(() => {
        expect(screen.queryByText(/Operating in frontend demo mode/i)).toBeNull();
        expect(screen.getAllByText(/DB write failure/i).length).toBeGreaterThan(0);
      });
    });

    it("AdminProducts never shows demo-mode message when createAdminProduct fails", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input?.url || "";
        if (url.includes("/api/products") && init?.method === "POST") {
          return new Response(JSON.stringify({ success: false, error: "Insert rejected by DB" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/api/categories")) {
          return new Response(
            JSON.stringify({
              success: true,
              categories: [{ id: "cat-fasteners", name: "Fasteners", slug: "fasteners" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ success: true, products: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      const addBtn = await screen.findByTestId("add-new-product-btn");
      fireEvent.click(addBtn);

      fireEvent.change(await screen.findByLabelText(/Product Name \*/i), {
        target: { value: "M5 Hex Bolt" },
      });
      fireEvent.change(screen.getByLabelText(/Primary SKU \*/i), {
        target: { value: "HEX-M5-1" },
      });
      fireEvent.change(screen.getByLabelText(/Per-Piece Price/i), {
        target: { value: "2" },
      });
      fireEvent.change(screen.getByLabelText(/Initial Stock/i), {
        target: { value: "25" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Save & Register Product/i }));

      await waitFor(() => {
        expect(screen.queryByText(/Operating in frontend demo mode/i)).toBeNull();
        expect(screen.getAllByText(/Insert rejected by DB/i).length).toBeGreaterThan(0);
      });
    });

    it("AdminSettings shows error notice if persisting operational preferences fails and displays PostgreSQL runtime card", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input?.url || "";
        if (url.includes("/api/admin/settings") && init?.method === "PUT") {
          return new Response(JSON.stringify({ success: false, error: "Settings table offline" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({
            success: true,
            settings: { store_info: { linkedinUrl: "", instagramUrl: "" } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const { container } = render(
        <ToastProvider>
          <AdminSettings
            healthStatus={{ status: "UP", database: { connected: true, type: "PostgreSQL" } }}
            currentAdminUser={{ id: "a1", email: "hr@hvvertex.in", role: "ADMIN" }}
          />
        </ToastProvider>,
      );

      expect(await screen.findByText(/PostgreSQL Database & Runtime Status/i)).toBeInTheDocument();
      expect(screen.queryByText(/vertex_standalone_admin_store/i)).toBeNull();

      const thresholdInput = container.querySelector(
        "#pref-low-stock-threshold",
      ) as HTMLInputElement;
      expect(thresholdInput).toBeTruthy();
      fireEvent.change(thresholdInput, { target: { value: "80" } });
      fireEvent.click(screen.getByRole("button", { name: /Save Session Preferences/i }));

      await waitFor(() => {
        expect(screen.getAllByText(/Settings table offline/i).length).toBeGreaterThan(0);
        expect(screen.queryByText(/Operational preferences updated successfully/i)).toBeNull();
      });
    });
  });
});
