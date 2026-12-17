import { describe, it, expect, vi, afterEach } from "vitest";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import * as paymentRepo from "@/server/db/repositories/paymentRepository";
import * as orderRepo from "@/server/db/repositories/orderRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as catalogRepo from "@/server/db/repositories/catalogRepository";
import * as dbModule from "@/server/db";
import { updateVariantStock } from "@/admin/services/adminApi";

describe("Admin Integration Audit Regression Tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function mockAdminAuth() {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: {
        id: "adm_1",
        email: "admin@hvvertex.in",
        role: "ADMIN",
      },
      session: { id: "sess_1" },
    } as any);
  }

  it("does not blindly mark PENDING payments as PAID on RETRY_RECONCILIATION and rejects invalid actions", async () => {
    mockAdminAuth();
    vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockResolvedValue({
      id: "pay_pending_1",
      paymentId: "pay_pending_1",
      orderId: "ord_pending_1",
      paymentStatus: "PENDING",
      paymentMethod: "CASHFREE",
      transactionRef: "cf_ref_1",
    } as any);
    const updatePaySpy = vi.spyOn(paymentRepo, "updatePaymentStatus").mockResolvedValue({} as any);
    const updateOrderSpy = vi.spyOn(orderRepo, "updateOrderStatusInDb").mockResolvedValue({} as any);
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);

    const retryRes = await handlePaymentsFetchApi(
      new Request("http://localhost:3001/api/admin/payments/pay_pending_1/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer adm-tok" },
        body: JSON.stringify({
          action: "RETRY_RECONCILIATION",
          notes: "Checking gateway retry state",
        }),
      }),
    );
    expect(retryRes?.status).toBe(200);
    expect(updatePaySpy).toHaveBeenCalledWith(
      "pay_pending_1",
      expect.objectContaining({ status: "PENDING" }),
    );
    expect(updateOrderSpy).toHaveBeenCalledWith(
      "ord_pending_1",
      expect.objectContaining({ paymentStatus: "PENDING" }),
    );

    const invalidRes = await handlePaymentsFetchApi(
      new Request("http://localhost:3001/api/admin/payments/pay_pending_1/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer adm-tok" },
        body: JSON.stringify({ action: "FORCE_MAGIC_PAID", notes: "Invalid action" }),
      }),
    );
    expect(invalidRes?.status).toBe(400);
  });

  it("maps inventory response from /inventory/adjust onto updateVariantStock return shape", async () => {
    localStorage.setItem("admin_session_token", "valid-admin-jwt");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          inventory: {
            variantId: "var_1",
            sku: "SKU-1",
            stockQuantity: 85,
            quantityAvailable: 85,
          },
          movement: { id: "mov_1", delta: 15 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await updateVariantStock("var_1", { stockQuantity: 85, reason: "Restock" });
    expect(result.success).toBe(true);
    expect(result.variant).toBeDefined();
    expect(result.variant.stockQuantity).toBe(85);
    expect(result.inventory.variantId).toBe("var_1");
  });

  it("deletes removedVariantIds scoped to product_id and groups OR variant lookup in parens", async () => {
    vi.spyOn(dbModule, "query").mockImplementation(async (sql: string) => {
      if (sql.includes("FROM products")) {
        return {
          rowCount: 1,
          rows: [{ id: "prod_1", slug: "hex-nut", name: "Hex Nut", price: 50, unit: "1 Piece" }],
        } as any;
      }
      if (sql.includes("FROM product_variants")) {
        return { rowCount: 0, rows: [] } as any;
      }
      return { rowCount: 0, rows: [] } as any;
    });

    const executedQueries: Array<{ sql: string; params: any[] }> = [];
    const mockClient = {
      query: vi.fn(async (sql: string, params: any[] = []) => {
        executedQueries.push({ sql, params });
        if (sql.includes("UPDATE products SET")) {
          return { rowCount: 1, rows: [{ id: "prod_1", slug: "hex-nut", name: "Hex Nut", price: 50 }] };
        }
        if (sql.includes("DELETE FROM product_variants")) {
          return { rowCount: 1, rows: [] };
        }
        if (sql.includes("SELECT id, price")) {
          return { rowCount: 1, rows: [{ id: "var_keep", price: 50, mrp: 60, name: "Keep", sku: "KEEP-1", pack_size: "1 Piece" }] };
        }
        return { rowCount: 1, rows: [] };
      }),
    };
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));

    await catalogRepo.updateProduct("prod_1", {
      removedVariantIds: ["var_drop"],
      variants: [{ id: "var_keep", sku: "KEEP-1", name: "Keep", price: 55, stockQuantity: 30 }],
    });

    const delQ = executedQueries.find((q) => q.sql.includes("DELETE FROM product_variants"));
    expect(delQ).toBeDefined();
    expect(delQ?.params).toEqual(["prod_1", ["var_drop"]]);

    const selQ = executedQueries.find((q) => q.sql.includes("FROM product_variants") && q.sql.includes("LOWER(sku)"));
    expect(selQ?.sql).toMatch(/WHERE product_id = \$1 AND \(\(\$2::varchar IS NOT NULL AND id = \$2\) OR \(\$3::varchar IS NOT NULL AND LOWER\(sku\) = LOWER\(\$3\)\)\)/);
  });

  it("blocks unmocked live Supabase queries during ordinary Vitest runs unless RUN_LIVE_DB_TESTS=true", async () => {
    const prevProv = process.env["DATABASE_PROVIDER"];
    const prevAllow = process.env["RUN_LIVE_DB_TESTS"];
    try {
      process.env["DATABASE_PROVIDER"] = "supabase";
      delete process.env["RUN_LIVE_DB_TESTS"];
      await expect(dbModule.query("SELECT 1")).rejects.toThrow(/\[Vitest Guard\]/i);
    } finally {
      if (prevProv === undefined) delete process.env["DATABASE_PROVIDER"];
      else process.env["DATABASE_PROVIDER"] = prevProv;
      if (prevAllow === undefined) delete process.env["RUN_LIVE_DB_TESTS"];
      else process.env["RUN_LIVE_DB_TESTS"] = prevAllow;
    }
  });
});
