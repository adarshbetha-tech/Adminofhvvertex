import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as db from "../server/db";
import * as orderRepo from "../server/db/repositories/orderRepository";
import * as paymentRepo from "../server/db/repositories/paymentRepository";
import * as addressRepo from "../server/db/repositories/addressRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import * as sessionRepo from "../server/db/repositories/sessionRepository";
import { getCustomerDirectoryAsync } from "../server/customersServerApi";
import { handleFetchApi } from "../server/ordersApi";
import { handlePaymentsFetchApi } from "../server/paymentsApi";

function mockAdminAuth() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
    id: "sess_admin_test",
    userId: "admin_test_1",
    tokenHash: "hash",
    role: "ADMIN",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    lastActiveAt: new Date(),
  });
  vi.spyOn(userRepo, "findUserById").mockResolvedValue({
    id: "admin_test_1",
    name: "Test Admin",
    fullName: "Test Admin",
    email: "admin@example.com",
    phone: "+919182736781",
    role: "ADMIN",
    status: "ACTIVE",
    isActive: true,
    mfaEnabled: true,
    emailVerified: true,
    createdAt: new Date().toISOString(),
    passwordHash: "pbkdf2:sha512:220000:00:00",
  });
  vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
}

describe("Admin Telemetry Queries, Pagination & Timeout Isolation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env["DATABASE_PROVIDER"] = "local";
    process.env["DATABASE_URL"] ||= "postgresql://postgres:postgres@localhost:5432/hv_vertex_ecommerce";
  });

  afterEach(async () => {
    vi.restoreAllMocks();
  });

  it("normalizes admin pagination parameters with default 50 and max 200", () => {
    expect(db.normalizeAdminPagination()).toEqual({ page: 1, limit: 50, offset: 0 });
    expect(db.normalizeAdminPagination({ page: 0, limit: -10 })).toEqual({
      page: 1,
      limit: 50,
      offset: 0,
    });
    expect(db.normalizeAdminPagination({ page: 3, limit: 25 })).toEqual({
      page: 3,
      limit: 25,
      offset: 50,
    });
    expect(db.normalizeAdminPagination({ page: 2, limit: 9999 })).toEqual({
      page: 2,
      limit: 200,
      offset: 200,
    });
  });

  it("raises per-query timeout to 20s for adminQuery without changing default 15s storefront pool timeout", async () => {
    expect(db.DEFAULT_QUERY_TIMEOUT_MS).toBe(15000);
    expect(db.ADMIN_QUERY_TIMEOUT_MS).toBe(20000);

    const pool = db.getPool();
    const querySpy = vi.spyOn(pool, "query").mockResolvedValue({
      rows: [{ ok: 1 }],
      rowCount: 1,
    } as any);

    await db.query("SELECT 1", []);
    expect(querySpy.mock.calls[0]?.[0]).toBe("SELECT 1");

    await db.adminQuery("SELECT 2", ["x"]);
    expect(querySpy.mock.calls[1]?.[0]).toEqual({
      text: "SELECT 2",
      values: ["x"],
      query_timeout: 20000,
    });
  });

  it("fixes customer statistics query in getDashboardStatsAdmin to select users.full_name instead of users.name", async () => {
    const pool = db.getPool();
    const sqlLog: string[] = [];

    vi.spyOn(pool, "query").mockImplementation(async (arg: any) => {
      const sql = typeof arg === "string" ? arg : String(arg?.text || "");
      sqlLog.push(sql);

      if (
        sql.includes("FROM users") &&
        (sql.includes("role = 'CUSTOMER'") || sql.includes("'B2B'")) &&
        sql.includes("LIMIT 5")
      ) {
        return {
          rows: [
            {
              id: "cust_1",
              full_name: "Asha Mehta",
              email: "asha@example.com",
              phone: "+919876543210",
              role: "CUSTOMER",
              status: "ACTIVE",
              created_at: "2026-11-28T10:00:00.000Z",
            },
          ],
          rowCount: 1,
        } as any;
      }

      if (
        sql.includes("COUNT(*) AS total FROM users") &&
        (sql.includes("role = 'CUSTOMER'") || sql.includes("'B2B'"))
      ) {
        return { rows: [{ total: "12" }], rowCount: 1 } as any;
      }

      return { rows: [], rowCount: 0 } as any;
    });

    const stats = await orderRepo.getDashboardStatsAdmin();

    const recentCustomerSql = sqlLog.find(
      (s) => s.includes("FROM users") && s.includes("LIMIT 5"),
    );
    expect(recentCustomerSql).toBeDefined();
    expect(recentCustomerSql).toContain("full_name");
    expect(recentCustomerSql).not.toMatch(/SELECT[^;]*\bname\b/);

    expect(stats.customers.total).toBe(12);
    expect(stats.customers.recent).toHaveLength(1);
    expect(stats.customers.recent[0]).toMatchObject({
      id: "cust_1",
      name: "Asha Mehta",
      email: "asha@example.com",
    });
  });

  it("enforces server-side ORDER BY created_at DESC and clamped LIMIT/OFFSET on getAllOrdersAdmin and /api/orders", async () => {
    const pool = db.getPool();
    const calls: Array<{ text: string; values: unknown[]; query_timeout?: number }> = [];

    vi.spyOn(pool, "query").mockImplementation(async (arg: any, params?: any) => {
      const text = typeof arg === "string" ? arg : String(arg?.text || "");
      const values = typeof arg === "string" ? params || [] : arg?.values || [];
      const query_timeout = typeof arg === "object" ? arg?.query_timeout : undefined;
      calls.push({ text, values, query_timeout });

      if (text.includes("SELECT COUNT(*) AS count FROM orders")) {
        return { rows: [{ count: "420" }], rowCount: 1 } as any;
      }
      if (text.includes("SELECT * FROM orders")) {
        return {
          rows: [
            {
              id: "ord_1",
              order_number: "VTX-100",
              customer_name: "Buyer One",
              customer_email: "buyer@example.com",
              customer_phone: "9876543210",
              order_status: "PENDING",
              payment_status: "PAID",
              subtotal: "100",
              shipping_fee: "49",
              tax_amount: "0",
              discount_amount: "0",
              total_amount: "149",
              payment_method: "CASHFREE",
              shipping_recipient: "Buyer One",
              shipping_phone: "9876543210",
              shipping_line1: "Street 1",
              shipping_city: "Bengaluru",
              shipping_state: "Karnataka",
              shipping_postal_code: "560001",
              created_at: "2026-11-28T09:00:00.000Z",
            },
          ],
          rowCount: 1,
        } as any;
      }
      return { rows: [], rowCount: 0 } as any;
    });

    // Direct call with excessive limit gets clamped to 200 and uses 20s admin timeout
    const res = await orderRepo.getAllOrdersAdmin({ page: 2, limit: 1500 });
    expect(res.page).toBe(2);
    expect(res.limit).toBe(200);
    expect(res.total).toBe(420);
    expect(res.totalPages).toBe(3);

    const selectOrdersCall = calls.find((c) => c.text.includes("SELECT * FROM orders"));
    expect(selectOrdersCall?.text).toContain("ORDER BY created_at DESC LIMIT $1 OFFSET $2");
    expect(selectOrdersCall?.values).toEqual([200, 200]);
    expect(selectOrdersCall?.query_timeout).toBe(20000);

    // HTTP /api/orders endpoint passes default limit=50 when omitted
    mockAdminAuth();
    calls.length = 0;
    const apiRes = await handleFetchApi(
      new Request("http://localhost:3000/api/orders", {
        headers: { Authorization: "Bearer admin_tok" },
      }),
    );
    expect(apiRes?.status).toBe(200);
    const json = await apiRes!.json();
    expect(json.pagination).toEqual({
      page: 1,
      limit: 50,
      totalItems: 420,
      totalPages: 9,
    });
    const apiSelectCall = calls.find((c) => c.text.includes("SELECT * FROM orders"));
    expect(apiSelectCall?.values).toEqual([50, 0]);
  });

  it("listAdminPayments uses SQL filtering, SQL aggregation, pagination, and batched order_items without correlated subqueries", async () => {
    const pool = db.getPool();
    const calls: Array<{ text: string; values: unknown[]; query_timeout?: number }> = [];

    vi.spyOn(pool, "query").mockImplementation(async (arg: any, params?: any) => {
      const text = typeof arg === "string" ? arg : String(arg?.text || "");
      const values = typeof arg === "string" ? params || [] : arg?.values || [];
      const query_timeout = typeof arg === "object" ? arg?.query_timeout : undefined;
      calls.push({ text, values, query_timeout });

      if (text.includes("total_gross_volume")) {
        return {
          rows: [
            {
              total_count: 285,
              total_gross_volume: "5000",
              paid_volume: "4200",
              paid_count: 70,
              pending_volume: "800",
              pending_count: 15,
              failed_volume: "0",
              failed_count: 0,
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("FROM filtered_records") && text.includes("ORDER BY created_at DESC")) {
        return {
          rows: [
            {
              payment_id: "pay_1",
              display_payment_id: "cf_pay_1",
              order_id: "ord_1",
              order_number: "VTX-101",
              order_status: "CONFIRMED",
              order_created_at: "2026-11-28T08:00:00.000Z",
              payment_status: "PAID",
              payment_method: "CASHFREE",
              payment_method_type: "UPI",
              gateway: "CASHFREE",
              environment: "sandbox",
              amount: "50",
              subtotal: "1",
              shipping_fee: "49",
              tax_amount: "0",
              discount_amount: "0",
              currency: "INR",
              created_at: "2026-11-28T08:00:00.000Z",
              updated_at: "2026-11-28T08:00:00.000Z",
              customer_id: "cust_1",
              customer_name: "Test Buyer",
              customer_email: "buyer@example.com",
              customer_phone: "+919876543210",
              recipient_name: "Test Buyer",
              shipping_phone: "+919876543210",
              city: "Bengaluru",
              state: "KA",
              postal_code: "560001",
              line1: "Addr 1",
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("FROM order_items")) {
        return {
          rows: [
            {
              id: "oi_1",
              order_id: "ord_1",
              product_name: "Slotted CHHD",
              variant_name: "M3 x 6 mm",
              sku: "NCHM306-P50",
              pack_size: "1 Piece",
              quantity: 1,
              unit_price: "1",
              line_total: "1",
            },
          ],
          rowCount: 1,
        } as any;
      }
      return { rows: [], rowCount: 0 } as any;
    });

    mockAdminAuth();
    const apiRes = await handlePaymentsFetchApi(
      new Request("http://localhost:3000/api/admin/payments?page=2&limit=500", {
        headers: { Authorization: "Bearer admin_tok" },
      }),
    );

    expect(apiRes?.status).toBe(200);
    const json = await apiRes!.json();
    expect(json.pagination).toEqual({
      page: 2,
      limit: 200,
      totalItems: 285,
      totalPages: 2,
    });
    expect(json.payments[0].items).toHaveLength(1);
    expect(json.payments[0].items[0].sku).toBe("NCHM306-P50");

    const pageQuery = calls.find((c) => c.text.includes("ORDER BY created_at DESC"));
    expect(pageQuery?.text).not.toContain("json_agg");
    expect(pageQuery?.values).toEqual([200, 200]);
    expect(pageQuery?.query_timeout).toBe(20000);

    const itemsBatchQuery = calls.find((c) => c.text.includes("FROM order_items"));
    expect(itemsBatchQuery?.values).toEqual([["ord_1"]]);
  });

  it("getCustomerDirectoryAsync paginates in SQL (default 50, max 200) and batches addresses/orders without N+1", async () => {
    const pool = db.getPool();
    const addrBatchSpy = vi
      .spyOn(addressRepo, "getAddressesByUserIds")
      .mockResolvedValue(new Map());
    const perUserAddrSpy = vi.spyOn(addressRepo, "getAddressesByUserId");
    const ordersBatchSpy = vi
      .spyOn(orderRepo, "findOrdersForCustomersBatch")
      .mockResolvedValue([]);
    const getAllOrdersSpy = vi.spyOn(orderRepo, "getAllOrdersAdmin");

    vi.spyOn(pool, "query").mockImplementation(async (arg: any) => {
      const text = typeof arg === "string" ? arg : String(arg?.text || "");
      if (text.includes("AS verified_business_count")) {
        return {
          rows: [
            {
              total_count: 117,
              individual_count: 90,
              b2b_count: 27,
              verified_business_count: 14,
            },
          ],
          rowCount: 1,
        } as any;
      }
      if (text.includes("FROM users u") && text.includes("LIMIT")) {
        return {
          rows: [
            {
              id: "cust_1",
              full_name: "Priya Nair",
              email: "priya@example.com",
              phone: "9876501234",
              role: "CUSTOMER",
              status: "ACTIVE",
              is_active: true,
              mfa_enabled: false,
              email_verified: true,
              created_at: "2026-11-28T07:00:00.000Z",
              orders_count: 3,
              total_spent: "450",
              last_order_date: "2026-11-28T07:30:00.000Z",
            },
          ],
          rowCount: 1,
        } as any;
      }
      return { rows: [], rowCount: 0 } as any;
    });

    const dir = await getCustomerDirectoryAsync({ page: 1, limit: 500 });
    expect(dir.pagination).toEqual({
      page: 1,
      limit: 200,
      totalItems: 117,
      totalPages: 1,
    });
    expect(dir.customers[0]).toMatchObject({
      id: "cust_1",
      fullName: "Priya Nair",
      ordersCount: 3,
      totalSpent: 450,
    });
    expect(addrBatchSpy).toHaveBeenCalledWith(["cust_1"]);
    expect(ordersBatchSpy).toHaveBeenCalledWith(["cust_1"], ["priya@example.com"]);
    expect(perUserAddrSpy).not.toHaveBeenCalled();
    expect(getAllOrdersSpy).not.toHaveBeenCalled();
  });
});
