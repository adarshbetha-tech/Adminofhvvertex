import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  isAllowedOrigin,
  getAllowedOrigin,
  getCorsHeaders,
  getSecurityHeaders,
  applySecurityHeaders,
  createOptionsPreflightResponse,
  CORS_HEADERS,
  SECURITY_HEADERS,
} from "../server/middleware/securityHeaders";
import { handleFetchApi, handleViteMiddleware } from "../server/ordersApi";
import * as sessionRepo from "../server/db/repositories/sessionRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import { sha256 } from "../server/crypto";

function createMockVitePair(opts: {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  encrypted?: boolean;
}) {
  const req = new EventEmitter() as unknown as IncomingMessage & EventEmitter;
  (req as any).method = opts.method || "GET";
  (req as any).url = opts.url;
  (req as any).headers = {
    host: "admin.hvvertex.in",
    ...(opts.headers || {}),
  };
  (req as any).socket = { remoteAddress: "203.0.113.10", encrypted: Boolean(opts.encrypted) };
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
    emitEnd: () => queueMicrotask(() => req.emit("end")),
    result: () => ({ status: statusCode, headers: responseHeaders, body: bodyText }),
  };
}

describe("Phase 3.7H — Admin CORS & Security Headers Hardening", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    delete process.env["ALLOWED_ORIGINS"];
    delete process.env["SITE_URL"];
    delete process.env["PUBLIC_SITE_URL"];
    delete process.env["VITE_PUBLIC_SITE_URL"];
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("1. Admin Production & Development Origin Allowlist", () => {
    it("allows intended Admin production origin https://admin.hvvertex.in only", () => {
      process.env["NODE_ENV"] = "production";

      const origin = "https://admin.hvvertex.in";
      expect(isAllowedOrigin(origin)).toBe(true);
      expect(getAllowedOrigin(origin)).toBe(origin);
      const headers = getCorsHeaders(
        new Request("https://admin.hvvertex.in/api/admin/orders", {
          headers: { Origin: origin, Host: "admin.hvvertex.in" },
        }),
      );
      expect(headers["Access-Control-Allow-Origin"]).toBe(origin);
      expect(headers["Access-Control-Allow-Credentials"]).toBe("true");
      expect(headers["Vary"]).toBe("Origin");
    });

    it("rejects storefront origin https://hvvertex.in, wildcard preview domains, legacy vertex.in, Host spoofing, arbitrary HTTPS, null, malformed, and lookalike origins", () => {
      process.env["NODE_ENV"] = "production";

      const rejectedOrigins = [
        "https://hvvertex.in",
        "https://evil-attacker.com",
        "null",
        "",
        "not-a-url",
        "*",
        "https://admin.hvvertex.in/",
        "https://admin.hvvertex.in/orders",
        "https://admin.hvvertex.in@evil.com",
        "https://admin.hvvertex.in.attacker.com",
        "https://hvvertex.in.attacker.com",
        "https://attackervertex.in",
        "https://vertex.in",
        "https://www.vertex.in",
        "https://preview.lovable.app",
        "https://preview.lovableproject.com",
        "https://evil.workers.dev",
        "https://evil.pages.dev",
      ];

      for (const origin of rejectedOrigins) {
        // Even if Host matches attacker origin, Host-header spoofing is rejected
        expect(isAllowedOrigin(origin, "evil-attacker.com")).toBe(false);
        expect(getAllowedOrigin(origin, "evil-attacker.com")).toBe("");
        const headers = getCorsHeaders(
          new Request("https://admin.hvvertex.in/api/admin/settings", {
            headers: {
              ...(origin ? { Origin: origin } : {}),
              Host: "evil-attacker.com",
            },
          }),
        );
        expect(headers["Access-Control-Allow-Origin"]).toBeUndefined();
        expect(headers["Access-Control-Allow-Credentials"]).toBeUndefined();
        expect(headers["Vary"]).toBe("Origin");
      }
    });

    it("allows localhost:3000 and localhost:3001 only in development and rejects them in production", () => {
      process.env["NODE_ENV"] = "development";
      expect(isAllowedOrigin("http://localhost:3001")).toBe(true);
      expect(isAllowedOrigin("http://localhost:3000")).toBe(true);
      expect(isAllowedOrigin("http://127.0.0.1:3001")).toBe(true);

      process.env["NODE_ENV"] = "production";
      process.env["ALLOWED_ORIGINS"] = "http://localhost:3001,https://admin-preview.pages.dev";
      process.env["SITE_URL"] = "http://localhost:3001";

      expect(isAllowedOrigin("http://localhost:3001")).toBe(false);
      expect(isAllowedOrigin("http://localhost:3000")).toBe(false);
      expect(isAllowedOrigin("http://127.0.0.1:3001")).toBe(false);
      expect(isAllowedOrigin("https://admin-preview.pages.dev")).toBe(true);
      expect(isAllowedOrigin("https://unapproved.pages.dev")).toBe(false);
    });

    it("ignores wildcard entries in ALLOWED_ORIGINS and contains no vertex.in fallback", () => {
      process.env["NODE_ENV"] = "production";
      process.env["ALLOWED_ORIGINS"] = "*,https://*.lovable.app";
      expect(isAllowedOrigin("https://demo.lovable.app")).toBe(false);
      expect(CORS_HEADERS["Access-Control-Allow-Origin"]).toBeUndefined();
    });
  });

  describe("2. Admin Preflight, Middleware & Same-Origin Session Requests", () => {
    it("enforces OPTIONS preflight allow/reject behavior in handleFetchApi", async () => {
      process.env["NODE_ENV"] = "production";

      const allowedRes = await handleFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/orders", {
          method: "OPTIONS",
          headers: { Origin: "https://admin.hvvertex.in" },
        }),
      );
      expect(allowedRes?.status).toBe(204);
      expect(allowedRes?.headers.get("Access-Control-Allow-Origin")).toBe(
        "https://admin.hvvertex.in",
      );
      expect(allowedRes?.headers.get("Access-Control-Allow-Credentials")).toBe("true");

      const deniedRes = await handleFetchApi(
        new Request("https://admin.hvvertex.in/api/admin/orders", {
          method: "OPTIONS",
          headers: { Origin: "https://attacker.workers.dev" },
        }),
      );
      expect(deniedRes?.status).toBe(403);
      expect(deniedRes?.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(deniedRes?.headers.get("Access-Control-Allow-Credentials")).toBeNull();

      const helperDenied = createOptionsPreflightResponse(
        new Request("https://admin.hvvertex.in/api/admin/orders", {
          method: "OPTIONS",
          headers: { Origin: "null" },
        }),
      );
      expect(helperDenied.status).toBe(403);
    });

    it("does not reflect Origin in Vite middleware and keeps HSTS on production HTTPS", async () => {
      process.env["NODE_ENV"] = "production";

      const pair = createMockVitePair({
        method: "OPTIONS",
        url: "/api/admin/orders",
        headers: { Origin: "https://attacker.com" },
        encrypted: true,
      });
      const handled = handleViteMiddleware(pair.req, pair.res);
      expect(handled).toBe(true);
      await pair.done;

      const out = pair.result();
      expect(out.status).toBe(403);
      expect(out.headers["access-control-allow-origin"]).toBeUndefined();
      expect(out.headers["access-control-allow-credentials"]).toBeUndefined();
      expect(out.headers["vary"]).toBe("Origin");
      expect(out.headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
    });

    it("preserves same-origin Admin session cookie authentication without Origin header", async () => {
      process.env["NODE_ENV"] = "production";
      const token = "admin_valid_token_37h";
      vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
        id: "adm_sess_37h",
        userId: "adm_37h",
        tokenHash: sha256(token),
        role: "ADMIN",
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
        lastActiveAt: new Date(),
      });
      vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
      vi.spyOn(userRepo, "findUserById").mockResolvedValue({
        id: "adm_37h",
        name: "Admin User",
        fullName: "Admin User",
        email: "hr@hvvertex.in",
        phone: "+919182736781",
        role: "ADMIN",
        status: "ACTIVE",
        isActive: true,
        mfaEnabled: true,
        emailVerified: true,
        createdAt: new Date().toISOString(),
        passwordHash: "hash",
      });

      const res = await handleFetchApi(
        new Request("https://admin.hvvertex.in/api/auth/me", {
          method: "GET",
          headers: { Cookie: `vertex_admin_session_token=${token}` },
        }),
      );
      expect(res?.status).toBe(200);
      expect(res?.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(res?.headers.get("Vary")).toBe("Origin");
      const json = await res?.json();
      expect(json.success).toBe(true);
      expect(json.user.email).toBe("hr@hvvertex.in");
    });
  });

  describe("3. Security Headers & Production HTTPS HSTS", () => {
    it("sets Strict-Transport-Security only in production HTTPS and enforces Admin security headers", () => {
      process.env["NODE_ENV"] = "development";
      expect(
        getSecurityHeaders(new Request("https://localhost:3001/api/health/db"))[
          "Strict-Transport-Security"
        ],
      ).toBeUndefined();

      process.env["NODE_ENV"] = "production";
      expect(
        getSecurityHeaders(new Request("http://admin.hvvertex.in/api/health/db"))[
          "Strict-Transport-Security"
        ],
      ).toBeUndefined();

      const prodHttps = getSecurityHeaders(new Request("https://admin.hvvertex.in/api/health/db"));
      expect(prodHttps["Strict-Transport-Security"]).toBe("max-age=31536000; includeSubDomains");
      expect(prodHttps["X-Content-Type-Options"]).toBe("nosniff");
      expect(prodHttps["X-Frame-Options"]).toBe("SAMEORIGIN");
      expect(prodHttps["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
      expect(prodHttps["Permissions-Policy"]).toBe("camera=(self), microphone=(), geolocation=()");
      expect(SECURITY_HEADERS["Content-Security-Policy"]).toContain("frame-ancestors 'self'");

      const ssrResp = applySecurityHeaders(
        new Response("<html><body>Admin</body></html>", { status: 200 }),
        new Request("https://admin.hvvertex.in/login"),
      );
      expect(ssrResp.headers.get("Strict-Transport-Security")).toBe(
        "max-age=31536000; includeSubDomains",
      );
      expect(ssrResp.headers.get("X-Content-Type-Options")).toBe("nosniff");
    });
  });
});
