import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { handleFetchApi, handleViteMiddleware } from "../server/ordersApi";
import { handlePaymentsFetchApi } from "../server/paymentsApi";
import { handleAdminModulesFetchApi } from "../server/adminModulesApi";
import { resetEndpointRateLimits } from "../server/middleware/rateLimit";
import * as db from "../server/db";
import * as sessionRepo from "../server/db/repositories/sessionRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import * as paymentRepo from "../server/db/repositories/paymentRepository";
import * as quoteRepo from "../server/db/repositories/quoteRepository";
import * as inventoryRepo from "../server/db/repositories/inventoryRepository";
import * as catalogRepo from "../server/db/repositories/catalogRepository";
import * as orderRepo from "../server/db/repositories/orderRepository";

function mockAdminSession() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
    id: "sess_admin_1",
    userId: "admin_1",
    tokenHash: "hash",
    role: "ADMIN",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    lastActiveAt: new Date(),
  });
  vi.spyOn(userRepo, "findUserById").mockResolvedValue({
    id: "admin_1",
    name: "Admin",
    fullName: "Admin",
    email: "admin@example.com",
    phone: "9876543210",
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

function mockCustomerSession() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
    id: "sess_cust_1",
    userId: "cust_1",
    tokenHash: "hash",
    role: "CUSTOMER",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    lastActiveAt: new Date(),
  });
  vi.spyOn(userRepo, "findUserById").mockResolvedValue({
    id: "cust_1",
    name: "Customer",
    fullName: "Customer",
    email: "customer@example.com",
    phone: "9876543210",
    role: "CUSTOMER",
    status: "ACTIVE",
    isActive: true,
    mfaEnabled: false,
    emailVerified: true,
    createdAt: new Date().toISOString(),
    passwordHash: "pbkdf2:sha512:220000:00:00",
  });
  vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
}

describe("Admin Batch-3 Hardening Sync", () => {
  const originalTrustProxy = process.env["TRUST_PROXY"];

  beforeEach(() => {
    resetEndpointRateLimits();
    if (originalTrustProxy === undefined) {
      delete process.env["TRUST_PROXY"];
    } else {
      process.env["TRUST_PROXY"] = originalTrustProxy;
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetEndpointRateLimits();
    if (originalTrustProxy === undefined) {
      delete process.env["TRUST_PROXY"];
    } else {
      process.env["TRUST_PROXY"] = originalTrustProxy;
    }
  });

  describe("1. /api/health/db sanitized public check", () => {
    it("returns 200 { status: 'ok' } with zero details when DB is healthy", async () => {
      vi.spyOn(db, "testConnection").mockResolvedValue({
        success: true,
        latencyMs: 3,
      } as any);

      const res = await handleFetchApi(new Request("http://localhost:3001/api/health/db"));
      expect(res!.status).toBe(200);
      const data = await res!.json();
      expect(data).toEqual({ status: "ok" });
      expect(Object.keys(data)).toEqual(["status"]);
    });

    it("returns 503 { status: 'unavailable' } with zero details when DB is down or throws", async () => {
      vi.spyOn(db, "testConnection").mockResolvedValue({
        success: false,
        latencyMs: 0,
        error: "ECONNREFUSED secret-db-host:5432",
      } as any);

      const resDown = await handleFetchApi(new Request("http://localhost:3001/api/health/db"));
      expect(resDown!.status).toBe(503);
      const bodyDown = await resDown!.json();
      expect(bodyDown).toEqual({ status: "unavailable" });
      expect(JSON.stringify(bodyDown)).not.toContain("secret-db-host");

      vi.spyOn(db, "testConnection").mockRejectedValue(
        new Error("FATAL: password authentication failed for user pg_super"),
      );
      const resErr = await handleFetchApi(new Request("http://localhost:3001/api/health/db"));
      expect(resErr!.status).toBe(503);
      const bodyErr = await resErr!.json();
      expect(bodyErr).toEqual({ status: "unavailable" });
      expect(JSON.stringify(bodyErr)).not.toContain("pg_super");
    });

    it("does not expose diagnostic internals even for an authenticated admin session", async () => {
      mockAdminSession();
      vi.spyOn(db, "testConnection").mockResolvedValue({ success: true } as any);

      const res = await handleFetchApi(
        new Request("http://localhost:3001/api/health/db", {
          headers: { Authorization: "Bearer admin-token" },
        }),
      );
      expect(res!.status).toBe(200);
      expect(await res!.json()).toEqual({ status: "ok" });
    });
  });

  describe("2. Sanitized 500 error responses in paymentsApi", () => {
    it("sanitizes DB errors in list payments, payment detail, and reconcile endpoints", async () => {
      mockAdminSession();
      const rawLeak = "ECONNREFUSED internal-pg.vpc.local:5432 secret_dsn_token";

      vi.spyOn(paymentRepo, "listAdminPayments").mockRejectedValue(new Error(rawLeak));
      const listRes = await handlePaymentsFetchApi(
        new Request("http://localhost:3001/api/admin/payments", {
          headers: { Authorization: "Bearer admin-token" },
        }),
      );
      expect(listRes!.status).toBe(500);
      const listBody = await listRes!.json();
      expect(listBody.error).not.toContain("ECONNREFUSED");
      expect(listBody.error).not.toContain("secret_dsn_token");

      vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockRejectedValue(new Error(rawLeak));
      const detailRes = await handlePaymentsFetchApi(
        new Request("http://localhost:3001/api/admin/payments/pay_123", {
          headers: { Authorization: "Bearer admin-token" },
        }),
      );
      expect(detailRes!.status).toBe(500);
      const detailBody = await detailRes!.json();
      expect(detailBody.error).not.toContain("internal-pg");

      vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockResolvedValue({
        id: "pay_123",
        orderId: "ord_123",
        paymentMethod: "COD",
        gateway: "OFFLINE_COD",
        paymentStatus: "PENDING",
        transactionRef: "ref_1",
      } as any);
      vi.spyOn(db, "withTransaction").mockImplementation(async (fn: any) => fn({} as any));
      vi.spyOn(paymentRepo, "updatePaymentStatus").mockRejectedValue(new Error(rawLeak));
      const reconRes = await handlePaymentsFetchApi(
        new Request("http://localhost:3001/api/admin/payments/pay_123/reconcile", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer admin-token",
          },
          body: JSON.stringify({ action: "VERIFY_OFFLINE_SETTLEMENT" }),
        }),
      );
      expect(reconRes!.status).toBe(500);
      const reconBody = await reconRes!.json();
      expect(reconBody.error).not.toContain("secret_dsn_token");
    });
  });

  describe("3. Per-IP 429 rate limiting on Admin auth endpoints", () => {
    it("rate limits POST /api/auth/login-step1 per IP (respecting TRUST_PROXY)", async () => {
      process.env["TRUST_PROXY"] = "true";
      vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue(null);

      for (let i = 0; i < 10; i++) {
        const res = await handleFetchApi(
          new Request("http://localhost:3001/api/auth/login-step1", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Forwarded-For": "203.0.113.10",
            },
            body: JSON.stringify({ email: `other${i}@example.com`, password: "wrong" }),
          }),
        );
        expect(res!.status).toBe(401);
      }

      const blocked = await handleFetchApi(
        new Request("http://localhost:3001/api/auth/login-step1", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "203.0.113.10",
          },
          body: JSON.stringify({ email: "other11@example.com", password: "wrong" }),
        }),
      );
      expect(blocked!.status).toBe(429);
      expect(blocked!.headers.get("Retry-After")).toBeTruthy();

      const otherIp = await handleFetchApi(
        new Request("http://localhost:3001/api/auth/login-step1", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "203.0.113.11",
          },
          body: JSON.stringify({ email: "other11@example.com", password: "wrong" }),
        }),
      );
      expect(otherIp!.status).toBe(401);
    });

    it("rate limits POST /api/auth/verify-2fa per IP", async () => {
      process.env["TRUST_PROXY"] = "true";
      for (let i = 0; i < 10; i++) {
        const res = await handleFetchApi(
          new Request("http://localhost:3001/api/auth/verify-2fa", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Forwarded-For": "198.51.100.20",
            },
            body: JSON.stringify({ challengeId: "missing", code: "000000" }),
          }),
        );
        expect(res!.status).toBe(401);
      }

      const blocked = await handleFetchApi(
        new Request("http://localhost:3001/api/auth/verify-2fa", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "198.51.100.20",
          },
          body: JSON.stringify({ challengeId: "missing", code: "000000" }),
        }),
      );
      expect(blocked!.status).toBe(429);
    });

    it("rate limits POST /api/auth/resend-2fa and POST /api/auth/forgot-password per IP", async () => {
      process.env["TRUST_PROXY"] = "true";
      vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue(null);

      for (let i = 0; i < 5; i++) {
        const r1 = await handleFetchApi(
          new Request("http://localhost:3001/api/auth/resend-2fa", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Forwarded-For": "198.51.100.30",
            },
            body: JSON.stringify({ challengeId: "missing" }),
          }),
        );
        expect([400, 401]).toContain(r1!.status);

        const r2 = await handleFetchApi(
          new Request("http://localhost:3001/api/auth/forgot-password", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Forwarded-For": "198.51.100.31",
            },
            body: JSON.stringify({ email: `u${i}@example.com` }),
          }),
        );
        expect(r2!.status).toBe(200);
      }

      const blockedResend = await handleFetchApi(
        new Request("http://localhost:3001/api/auth/resend-2fa", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "198.51.100.30",
          },
          body: JSON.stringify({ challengeId: "missing" }),
        }),
      );
      expect(blockedResend!.status).toBe(429);

      const blockedForgot = await handleFetchApi(
        new Request("http://localhost:3001/api/auth/forgot-password", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "198.51.100.31",
          },
          body: JSON.stringify({ email: "another@example.com" }),
        }),
      );
      expect(blockedForgot!.status).toBe(429);
    });
  });

  describe("4. ADMIN-only RFQ attachments endpoints", () => {
    const samplePdf = Buffer.from("%PDF-1.4\n%Test Drawing\n").toString("base64");
    const storedAttachment = {
      id: "rfqatt_drawing_01",
      fileName: "bracket-spec.pdf",
      fileType: "application/pdf",
      fileSize: 20,
      dataUrl: `data:application/pdf;base64,${samplePdf}`,
      createdAt: "2026-12-08T12:00:00.000Z",
    };

    it("rejects unauthenticated callers (401) and CUSTOMER role (403)", async () => {
      const listSpy = vi.spyOn(quoteRepo, "listRfqAttachments").mockResolvedValue([]);
      const findSpy = vi
        .spyOn(quoteRepo, "findRfqAttachmentById")
        .mockResolvedValue(storedAttachment);

      const unauthList = await handleAdminModulesFetchApi(
        new Request("http://localhost:3001/api/admin/quotes/attachments"),
      );
      expect(unauthList!.status).toBe(401);

      const unauthGet = await handleAdminModulesFetchApi(
        new Request("http://localhost:3001/api/admin/quotes/attachments/rfqatt_drawing_01"),
      );
      expect(unauthGet!.status).toBe(401);

      mockCustomerSession();
      const custList = await handleAdminModulesFetchApi(
        new Request("http://localhost:3001/api/admin/quotes/attachments", {
          headers: { Authorization: "Bearer customer-token" },
        }),
      );
      expect(custList!.status).toBe(403);

      const custGet = await handleAdminModulesFetchApi(
        new Request("http://localhost:3001/api/admin/quotes/attachments/rfqatt_drawing_01", {
          headers: { Authorization: "Bearer customer-token" },
        }),
      );
      expect(custGet!.status).toBe(403);

      expect(listSpy).not.toHaveBeenCalled();
      expect(findSpy).not.toHaveBeenCalled();
    });

    it("allows ADMIN to list, fetch JSON, and download raw RFQ attachments", async () => {
      mockAdminSession();
      vi.spyOn(quoteRepo, "listRfqAttachments").mockResolvedValue([
        {
          id: storedAttachment.id,
          fileName: storedAttachment.fileName,
          fileType: storedAttachment.fileType,
          fileSize: storedAttachment.fileSize,
          createdAt: storedAttachment.createdAt,
        },
      ]);
      vi.spyOn(quoteRepo, "findRfqAttachmentById").mockResolvedValue(storedAttachment);

      const listRes = await handleAdminModulesFetchApi(
        new Request("http://localhost:3001/api/admin/quotes/attachments", {
          headers: { Authorization: "Bearer admin-token" },
        }),
      );
      expect(listRes!.status).toBe(200);
      const listData = await listRes!.json();
      expect(listData.success).toBe(true);
      expect(listData.attachments).toHaveLength(1);
      expect(listData.attachments[0].id).toBe("rfqatt_drawing_01");

      const getRes = await handleAdminModulesFetchApi(
        new Request("http://localhost:3001/api/admin/quotes/attachments/rfqatt_drawing_01", {
          headers: { Authorization: "Bearer admin-token" },
        }),
      );
      expect(getRes!.status).toBe(200);
      const getData = await getRes!.json();
      expect(getData.success).toBe(true);
      expect(getData.attachment.dataUrl).toContain("data:application/pdf;base64,");

      const dlRes = await handleAdminModulesFetchApi(
        new Request(
          "http://localhost:3001/api/admin/quotes/attachments/rfqatt_drawing_01?download=1",
          {
            headers: { Authorization: "Bearer admin-token" },
          },
        ),
      );
      expect(dlRes!.status).toBe(200);
      expect(dlRes!.headers.get("Content-Type")).toBe("application/pdf");
      expect(dlRes!.headers.get("Content-Disposition")).toContain("bracket-spec.pdf");
      const rawText = await dlRes!.text();
      expect(rawText).toContain("%PDF-1.4");
    });
  });

  describe("5. Admin Inventory & Business Route Auth Enforcement", () => {
    it("rejects unauthenticated (401), Store-cookie (401), and customer-role (403) GET /api/inventory and /:skuOrId, allowing ADMIN", async () => {
      const allInvSpy = vi.spyOn(inventoryRepo, "getAllInventory").mockResolvedValue({
        inventory: [],
        total: 0,
        page: 1,
        limit: 50,
      } as any);
      const skuSpy = vi.spyOn(inventoryRepo, "getStockBySku").mockResolvedValue({
        variantId: "var_1",
        sku: "SKU-1",
        stockQuantity: 25,
      } as any);

      // Unauthenticated
      const unauthList = await handleFetchApi(new Request("http://localhost:3001/api/inventory"));
      expect(unauthList!.status).toBe(401);
      const unauthSku = await handleFetchApi(
        new Request("http://localhost:3001/api/inventory/SKU-1"),
      );
      expect(unauthSku!.status).toBe(401);

      // Store-style customer cookie (vertex_session_token ignored by Admin)
      mockCustomerSession();
      const storeCookieList = await handleFetchApi(
        new Request("http://localhost:3001/api/inventory", {
          headers: { Cookie: "vertex_session_token=cust_token" },
        }),
      );
      expect(storeCookieList!.status).toBe(401);

      // Authenticated CUSTOMER via Bearer & Admin cookie -> 403
      const custBearerList = await handleFetchApi(
        new Request("http://localhost:3001/api/inventory", {
          headers: { Authorization: "Bearer cust_token" },
        }),
      );
      expect(custBearerList!.status).toBe(403);

      const custAdminCookieSku = await handleFetchApi(
        new Request("http://localhost:3001/api/inventory/SKU-1", {
          headers: { Cookie: "vertex_admin_session_token=cust_token" },
        }),
      );
      expect(custAdminCookieSku!.status).toBe(403);

      expect(allInvSpy).not.toHaveBeenCalled();
      expect(skuSpy).not.toHaveBeenCalled();

      // ADMIN allowed -> 200
      mockAdminSession();
      const adminList = await handleFetchApi(
        new Request("http://localhost:3001/api/inventory", {
          headers: { Authorization: "Bearer admin_token" },
        }),
      );
      expect(adminList!.status).toBe(200);

      const adminSku = await handleFetchApi(
        new Request("http://localhost:3001/api/inventory/SKU-1", {
          headers: { Cookie: "vertex_admin_session_token=admin_token" },
        }),
      );
      expect(adminSku!.status).toBe(200);
    });

    it("rejects unauthenticated (401) and customer (403) callers across audited Admin catalog, order, module, and address/profile routes", async () => {
      const catSpy = vi.spyOn(catalogRepo, "getAllProducts");
      const orderSpy = vi.spyOn(orderRepo, "findOrderById");

      const endpoints: Array<{ path: string; method?: string; body?: unknown }> = [
        { path: "/api/products" },
        { path: "/api/categories" },
        { path: "/api/orders/ord_1?email=victim@example.com" },
        { path: "/api/orders", method: "POST", body: { items: [] } },
        { path: "/api/coupons/validate", method: "POST", body: { code: "SAVE10" } },
        { path: "/api/rfq", method: "POST", body: { companyName: "Acme" } },
        { path: "/api/newsletter/subscribe", method: "POST", body: { email: "a@b.com" } },
        { path: "/api/addresses" },
        { path: "/api/account/profile?userId=user_1" },
      ];

      for (const ep of endpoints) {
        const res = await handleFetchApi(
          new Request(`http://localhost:3001${ep.path}`, {
            method: ep.method || "GET",
            headers: ep.body ? { "Content-Type": "application/json" } : {},
            ...(ep.body ? { body: JSON.stringify(ep.body) } : {}),
          }),
        );
        expect(res!.status).toBe(401);
      }

      mockCustomerSession();
      for (const ep of endpoints) {
        const res = await handleFetchApi(
          new Request(`http://localhost:3001${ep.path}`, {
            method: ep.method || "GET",
            headers: {
              Authorization: "Bearer cust_token",
              ...(ep.body ? { "Content-Type": "application/json" } : {}),
            },
            ...(ep.body ? { body: JSON.stringify(ep.body) } : {}),
          }),
        );
        expect(res!.status).toBe(403);
      }

      expect(catSpy).not.toHaveBeenCalled();
      expect(orderSpy).not.toHaveBeenCalled();
    });
  });

  describe("6. Unmatched /api/* JSON 404 responses (Fetch & Vite middleware)", () => {
    it("returns JSON { success: false, error: 'Not found' } with 404 on unmatched /api/* in handleFetchApi, and null on non-API paths", async () => {
      for (const path of [
        "/api/admin/orders",
        "/api/does-not-exist",
        "/api/webhooks/cashfree",
        "/api/payments/create-order",
      ]) {
        const res = await handleFetchApi(
          new Request(`http://localhost:3001${path}`, { method: "POST" }),
        );
        expect(res).not.toBeNull();
        expect(res!.status).toBe(404);
        expect(res!.headers.get("Content-Type")).toContain("application/json");
        expect(await res!.json()).toEqual({ success: false, error: "Not found" });
      }

      const pageRes = await handleFetchApi(new Request("http://localhost:3001/login"));
      expect(pageRes).toBeNull();
    });

    it("returns JSON { success: false, error: 'Not found' } with 404 on unmatched /api/* in handleViteMiddleware, and false on non-API paths", () => {
      const makeMockRes = () => {
        let statusCode = 0;
        let headers: Record<string, any> = {};
        let body = "";
        const res = {
          writableEnded: false,
          finished: false,
          destroyed: false,
          writeHead: (code: number, hdrs: Record<string, any>) => {
            statusCode = code;
            headers = hdrs;
          },
          end: (chunk?: string) => {
            if (chunk) body += chunk;
            res.writableEnded = true;
            res.finished = true;
          },
          setHeader: vi.fn(),
        };
        return { res, read: () => ({ statusCode, headers, body }) };
      };

      const apiReq = Object.assign(new EventEmitter(), {
        url: "/api/admin/orders",
        method: "GET",
        headers: { host: "localhost:3001" },
        socket: { remoteAddress: "127.0.0.1", destroyed: false },
        readableEnded: true,
        destroyed: false,
      });
      const mockApiOut = makeMockRes();
      const handledApi = handleViteMiddleware(apiReq as any, mockApiOut.res as any);
      expect(handledApi).toBe(true);
      const result = mockApiOut.read();
      expect(result.statusCode).toBe(404);
      expect(String(result.headers["Content-Type"])).toContain("application/json");
      expect(JSON.parse(result.body)).toEqual({ success: false, error: "Not found" });

      const pageReq = Object.assign(new EventEmitter(), {
        url: "/login",
        method: "GET",
        headers: { host: "localhost:3001" },
      });
      const mockPageOut = makeMockRes();
      const handledPage = handleViteMiddleware(pageReq as any, mockPageOut.res as any);
      expect(handledPage).toBe(false);
    });
  });
});
