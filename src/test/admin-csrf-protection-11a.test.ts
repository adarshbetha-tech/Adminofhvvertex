import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  validateCookieCsrfRequest,
  createOptionsPreflightResponse,
} from "../server/middleware/securityHeaders";
import { handleFetchApi, handleViteMiddleware } from "../server/ordersApi";
import * as sessionRepo from "../server/db/repositories/sessionRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import * as orderRepo from "../server/db/repositories/orderRepository";
import * as paymentRepo from "../server/db/repositories/paymentRepository";
import * as auditLogRepo from "../server/db/repositories/auditLogRepository";
import { sha256 } from "../server/crypto";

function createMockVitePair(opts: {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}) {
  const req = new EventEmitter() as unknown as IncomingMessage & EventEmitter;
  (req as any).method = opts.method || "GET";
  (req as any).url = opts.url;
  (req as any).headers = {
    host: "admin.hvvertex.in",
    ...(opts.headers || {}),
  };
  (req as any).socket = { remoteAddress: "203.0.113.10", encrypted: true };
  (req as any).destroyed = false;

  const responseHeaders: Record<string, string | string[]> = {};
  let statusCode = 0;
  let bodyText = "";
  let resolved = false;
  let finishResolve: (() => void) | null = null;
  const done = new Promise<void>((resolve) => {
    finishResolve = resolve;
  });

  const res: any = {
    writableEnded: false,
    finished: false,
    destroyed: false,
    setTimeout: vi.fn(),
    setHeader(name: string, value: string | string[]) {
      responseHeaders[name.toLowerCase()] = value;
    },
    writeHead(status: number, hdrs?: Record<string, string | string[]>) {
      statusCode = status;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          responseHeaders[k.toLowerCase()] = v;
        }
      }
      return res;
    },
    end(chunk?: string) {
      if (chunk) bodyText += String(chunk);
      res.writableEnded = true;
      res.finished = true;
      if (!resolved) {
        resolved = true;
        finishResolve?.();
      }
      return res;
    },
  };

  return {
    req,
    res: res as unknown as ServerResponse,
    done,
    emitBody: () => {
      queueMicrotask(() => {
        if (opts.body) req.emit("data", opts.body);
        req.emit("end");
      });
    },
    result: () => ({ status: statusCode, headers: responseHeaders, body: bodyText }),
  };
}

function mockAdminSession(token: string, role: "ADMIN" | "CUSTOMER" = "ADMIN") {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
    id: `sess_${role.toLowerCase()}`,
    userId: `usr_${role.toLowerCase()}`,
    tokenHash: sha256(token),
    role,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    lastActiveAt: new Date(),
  });
  vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
  vi.spyOn(userRepo, "findUserById").mockResolvedValue({
    id: `usr_${role.toLowerCase()}`,
    name: role === "ADMIN" ? "Admin User" : "Customer User",
    fullName: role === "ADMIN" ? "Admin User" : "Customer User",
    email: role === "ADMIN" ? "admin@hvvertex.in" : "customer@example.com",
    phone: "+919182736781",
    role,
    status: "ACTIVE",
    isActive: true,
    mfaEnabled: role === "ADMIN",
    emailVerified: true,
    createdAt: new Date().toISOString(),
    passwordHash: "hash",
  });
}

describe("Phase 11A — Admin Centralized Cookie CSRF Protection", () => {
  const originalEnv = { ...process.env };
  const adminToken = "admin_csrf_tok_11a";

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    process.env["NODE_ENV"] = "production";
    delete process.env["ALLOWED_ORIGINS"];
    delete process.env["SITE_URL"];
    delete process.env["PUBLIC_SITE_URL"];
    delete process.env["VITE_PUBLIC_SITE_URL"];
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("1. Unit validator allows trusted Origin & valid Referer fallback, rejects missing/untrusted Origin & Referer, ignores forwarded headers", () => {
    expect(
      validateCookieCsrfRequest(
        new Request("https://admin.hvvertex.in/api/orders/ord_1", {
          method: "PATCH",
          headers: {
            Cookie: `vertex_admin_session_token=${adminToken}`,
            Origin: "https://admin.hvvertex.in",
          },
        }),
      ),
    ).toEqual({ allowed: true });

    expect(
      validateCookieCsrfRequest(
        new Request("https://admin.hvvertex.in/api/orders/ord_1", {
          method: "POST",
          headers: {
            Cookie: `vertex_admin_session_token=${adminToken}`,
            Referer: "https://admin.hvvertex.in/orders?status=PENDING",
          },
        }),
      ),
    ).toEqual({ allowed: true });

    // Missing Origin and Referer with Admin cookie -> 403
    expect(
      validateCookieCsrfRequest(
        new Request("https://admin.hvvertex.in/api/orders/ord_1", {
          method: "DELETE",
          headers: { Cookie: `vertex_admin_session_token=${adminToken}` },
        }),
      ),
    ).toMatchObject({ allowed: false, status: 403 });

    // Untrusted Origin with spoofed X-Forwarded-Host / Host -> 403
    expect(
      validateCookieCsrfRequest(
        new Request("https://admin.hvvertex.in/api/orders/ord_1", {
          method: "POST",
          headers: {
            Cookie: `vertex_admin_session_token=${adminToken}`,
            Origin: "https://evil-attacker.com",
            Host: "evil-attacker.com",
            "X-Forwarded-Host": "evil-attacker.com",
            Forwarded: "host=evil-attacker.com",
          },
        }),
      ),
    ).toMatchObject({ allowed: false, status: 403 });

    // null Origin or empty Origin -> 403
    for (const badOrigin of [
      "null",
      "",
      "https://admin.hvvertex.in.attacker.com",
      "http://localhost:3001",
    ]) {
      expect(
        validateCookieCsrfRequest(
          new Request("https://admin.hvvertex.in/api/admin/settings", {
            method: "POST",
            headers: {
              Cookie: `vertex_admin_session_token=${adminToken}`,
              Origin: badOrigin,
            },
          }),
        ),
      ).toMatchObject({ allowed: false, status: 403 });
    }

    // Invalid Referer fallback -> 403
    for (const badRef of ["https://attacker.com/steal", "not-a-valid-url"]) {
      expect(
        validateCookieCsrfRequest(
          new Request("https://admin.hvvertex.in/api/admin/settings", {
            method: "PUT",
            headers: {
              Cookie: `vertex_admin_session_token=${adminToken}`,
              Referer: badRef,
            },
          }),
        ),
      ).toMatchObject({ allowed: false, status: 403 });
    }
  });

  it("2. Rejects cookie mutations missing Origin+Referer or carrying untrusted Origin in handleFetchApi without touching repositories", async () => {
    mockAdminSession(adminToken, "ADMIN");
    const updateSpy = vi
      .spyOn(orderRepo, "updateOrderStatusInDb")
      .mockResolvedValue({ success: true } as any);
    const paySpy = vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockResolvedValue(null);

    const missingHeadersRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders/ord_1", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${adminToken}`,
        },
        body: JSON.stringify({ orderStatus: "CONFIRMED" }),
      }),
    );
    expect(missingHeadersRes?.status).toBe(403);
    const missingBody = await missingHeadersRes?.json();
    expect(missingBody.success).toBe(false);
    expect(missingBody.error).toContain("CSRF");

    const badOriginRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/payments/pay_1/reconcile", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${adminToken}`,
          Origin: "https://evil.example",
        },
        body: JSON.stringify({ action: "FLAG_UNRESOLVED" }),
      }),
    );
    expect(badOriginRes?.status).toBe(403);
    expect(updateSpy).not.toHaveBeenCalled();
    expect(paySpy).not.toHaveBeenCalled();
  });

  it("3. Allows authenticated ADMIN mutations with valid Origin or valid Referer fallback, and preserves RBAC 403 for CUSTOMER", async () => {
    mockAdminSession(adminToken, "ADMIN");
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    const updateSpy = vi.spyOn(orderRepo, "updateOrderStatusInDb").mockResolvedValue({
      success: true,
      order: { id: "ord_1", orderStatus: "CONFIRMED" },
    } as any);

    const validOriginRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders/ord_1", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${adminToken}`,
          Origin: "https://admin.hvvertex.in",
        },
        body: JSON.stringify({ orderStatus: "CONFIRMED" }),
      }),
    );
    expect(validOriginRes?.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledTimes(1);

    const validRefererRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders/ord_1", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${adminToken}`,
          Referer: "https://admin.hvvertex.in/orders",
        },
        body: JSON.stringify({ orderStatus: "PROCESSING" }),
      }),
    );
    expect(validRefererRes?.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledTimes(2);

    // Authenticated CUSTOMER with valid Origin still gets 403 from requireAdmin RBAC
    mockAdminSession("cust_tok_11a", "CUSTOMER");
    const unauthRoleRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders/ord_1", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: "vertex_admin_session_token=cust_tok_11a",
          Origin: "https://admin.hvvertex.in",
        },
        body: JSON.stringify({ orderStatus: "CANCELLED" }),
      }),
    );
    expect(unauthRoleRes?.status).toBe(403);
    const roleJson = await unauthRoleRes?.json();
    expect(roleJson.error).not.toContain("CSRF");
    expect(updateSpy).toHaveBeenCalledTimes(2);
  });

  it("4. Preserves legitimate Bearer-authenticated non-browser requests, GET/OPTIONS, and login/unauthenticated behavior", async () => {
    mockAdminSession("bearer_cli_tok", "ADMIN");
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    vi.spyOn(orderRepo, "updateOrderStatusInDb").mockResolvedValue({ success: true } as any);

    // Non-browser Bearer client (no cookie, no Origin/Referer) -> allowed & authorized (200)
    const bearerRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders/ord_1", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer bearer_cli_tok",
        },
        body: JSON.stringify({ orderStatus: "CONFIRMED" }),
      }),
    );
    expect(bearerRes?.status).toBe(200);

    // Unauthenticated missing-origin POST without cookie -> hits requireAdmin -> 401
    const unauthNoOriginRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [] }),
      }),
    );
    expect(unauthNoOriginRes?.status).toBe(401);

    // Unauthenticated POST with malicious Origin -> blocked at CSRF layer (403) before auth/login
    const badLoginOriginRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/login-step1", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
        },
        body: JSON.stringify({ email: "admin@hvvertex.in", password: "test" }),
      }),
    );
    expect(badLoginOriginRes?.status).toBe(403);

    // Valid Origin on /api/auth/login-step1 passes CSRF guard cleanly (fails credential validation with 400/401, not 403 CSRF)
    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue(null);
    const validLoginOriginRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/login-step1", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://admin.hvvertex.in",
        },
        body: JSON.stringify({ email: "admin@hvvertex.in", password: "test" }),
      }),
    );
    expect(validLoginOriginRes?.status).not.toBe(403);

    // GET request without Origin and with cookie passes CSRF cleanly
    mockAdminSession(adminToken, "ADMIN");
    const getRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/me", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${adminToken}` },
      }),
    );
    expect(getRes?.status).toBe(200);

    // OPTIONS preflight checks
    const optOk = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders", {
        method: "OPTIONS",
        headers: { Origin: "https://admin.hvvertex.in" },
      }),
    );
    expect(optOk?.status).toBe(204);

    const optBad = createOptionsPreflightResponse(
      new Request("https://admin.hvvertex.in/api/orders", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }),
    );
    expect(optBad.status).toBe(403);
  });

  it("5. Enforces CSRF equally in Vite dev middleware (handleViteMiddleware) across missing and untrusted origins", async () => {
    mockAdminSession(adminToken, "ADMIN");
    const badPair = createMockVitePair({
      method: "POST",
      url: "/api/inventory/adjust",
      headers: {
        Cookie: `vertex_admin_session_token=${adminToken}`,
        Origin: "https://attacker.com",
      },
      body: JSON.stringify({ sku: "SKU-1", newQuantity: 10 }),
    });
    expect(handleViteMiddleware(badPair.req, badPair.res)).toBe(true);
    await badPair.done;
    expect(badPair.result().status).toBe(403);

    const missingPair = createMockVitePair({
      method: "DELETE",
      url: "/api/products/prod_1",
      headers: { Cookie: `vertex_admin_session_token=${adminToken}` },
    });
    expect(handleViteMiddleware(missingPair.req, missingPair.res)).toBe(true);
    await missingPair.done;
    expect(missingPair.result().status).toBe(403);

    const allowedLogoutPair = createMockVitePair({
      method: "POST",
      url: "/api/auth/logout",
      headers: {
        Origin: "https://admin.hvvertex.in",
        Cookie: `vertex_admin_session_token=${adminToken}`,
      },
    });
    vi.spyOn(sessionRepo, "deleteSessionByTokenHash").mockResolvedValue(true as any);
    expect(handleViteMiddleware(allowedLogoutPair.req, allowedLogoutPair.res)).toBe(true);
    allowedLogoutPair.emitBody();
    await allowedLogoutPair.done;
    expect(allowedLogoutPair.result().status).toBe(200);
  });

  it("6. Rejects mixed Cookie + Bearer without Origin/Referer, blob: Referer schemes, uppercase Node headers, and ignores X-HTTP-Method-Override", async () => {
    mockAdminSession(adminToken, "ADMIN");

    // Mixed Cookie + Bearer without Origin/Referer must still fail closed with 403
    const mixedRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders/ord_1", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
          Cookie: `vertex_admin_session_token=${adminToken}`,
        },
        body: JSON.stringify({ orderStatus: "CONFIRMED" }),
      }),
    );
    expect(mixedRes?.status).toBe(403);

    // blob: Referer carrying trusted origin string must be rejected
    expect(
      validateCookieCsrfRequest(
        new Request("https://admin.hvvertex.in/api/orders/ord_1", {
          method: "POST",
          headers: {
            Cookie: `vertex_admin_session_token=${adminToken}`,
            Referer: "blob:https://admin.hvvertex.in/12345-67890",
          },
        }),
      ),
    ).toMatchObject({ allowed: false, status: 403 });

    // Uppercase ORIGIN / COOKIE headers in IncomingMessage still enforced in handleViteMiddleware
    const upperPair = createMockVitePair({
      method: "POST",
      url: "/api/orders",
      headers: {
        COOKIE: `vertex_admin_session_token=${adminToken}`,
        ORIGIN: "https://evil.example",
      },
    });
    expect(handleViteMiddleware(upperPair.req, upperPair.res)).toBe(true);
    await upperPair.done;
    expect(upperPair.result().status).toBe(403);

    // X-HTTP-Method-Override on GET does not bypass method restrictions or mutate state
    const updateSpy = vi.spyOn(orderRepo, "updateOrderStatusInDb");
    const overrideRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/orders/ord_1", {
        method: "GET",
        headers: {
          Cookie: `vertex_admin_session_token=${adminToken}`,
          "X-HTTP-Method-Override": "DELETE",
        },
      }),
    );
    expect(overrideRes?.status).not.toBe(204);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});
