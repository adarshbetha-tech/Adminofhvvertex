import type { IncomingMessage } from "node:http";

/**
 * HV VERTEX Admin Portal Security Headers & CORS Configuration
 *
 * Enforces strict URL-parsed origin matching, fails closed on untrusted/missing
 * origins, removes wildcard preview suffixes and Host-header overrides,
 * restricts localhost to non-production environments, and emits production
 * HTTPS HSTS alongside non-breaking security headers.
 */

export const PRODUCTION_ALLOWED_ORIGINS = ["https://admin.hvvertex.in"] as const;

export const DEV_LOCAL_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
] as const;

export const DEFAULT_ALLOWED_ORIGINS = [...DEV_LOCAL_ORIGINS, ...PRODUCTION_ALLOWED_ORIGINS];

const ALLOWED_CORS_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOWED_CORS_HEADERS = "Content-Type, Authorization, X-Requested-With, X-Session-Token";

interface ParseOriginOptions {
  allowTrailingSlash?: boolean;
  requireHttps?: boolean;
  rejectLoopback?: boolean;
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

/**
 * Parses and validates an origin using strict URL semantics.
 * Rejects wildcards, paths, queries, fragments, embedded credentials, and "null".
 */
export function parseStrictOrigin(raw: string, opts: ParseOriginOptions = {}): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "null" || trimmed.includes("*")) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (opts.requireHttps && parsed.protocol !== "https:") {
      return null;
    }
    if (opts.rejectLoopback && isLoopbackHost(parsed.hostname)) {
      return null;
    }
    if (parsed.search || parsed.hash || parsed.pathname !== "/") {
      return null;
    }

    const canonical = parsed.origin.toLowerCase();
    const normalizedInput = opts.allowTrailingSlash
      ? trimmed.replace(/\/+$/, "").toLowerCase()
      : trimmed.toLowerCase();

    if (normalizedInput !== canonical) {
      return null;
    }
    return canonical;
  } catch {
    return null;
  }
}

function isProductionEnv(): boolean {
  return process.env["NODE_ENV"] === "production";
}

function buildAllowedOriginsSet(): Set<string> {
  const isProd = isProductionEnv();
  const envParseOpts: ParseOriginOptions = isProd
    ? { allowTrailingSlash: true, requireHttps: true, rejectLoopback: true }
    : { allowTrailingSlash: true };

  const rawEnvCandidates = [
    process.env["SITE_URL"],
    process.env["PUBLIC_SITE_URL"],
    process.env["VITE_PUBLIC_SITE_URL"],
    ...(process.env["ALLOWED_ORIGINS"]
      ? process.env["ALLOWED_ORIGINS"].split(",").map((s) => s.trim())
      : []),
  ].filter((v): v is string => Boolean(v));

  const parsedEnvOrigins = rawEnvCandidates
    .map((candidate) => parseStrictOrigin(candidate, envParseOpts))
    .filter((v): v is string => Boolean(v));

  return new Set<string>([
    ...PRODUCTION_ALLOWED_ORIGINS.map((o) => o.toLowerCase()),
    ...(isProd ? [] : DEV_LOCAL_ORIGINS.map((o) => o.toLowerCase())),
    ...parsedEnvOrigins,
  ]);
}

function extractOriginHeader(
  requestOrOrigin?: Request | IncomingMessage | string | null,
): string | null {
  if (!requestOrOrigin) return null;
  if (typeof requestOrOrigin === "string") return requestOrOrigin;

  if ("headers" in requestOrOrigin) {
    const hdrs = requestOrOrigin.headers as any;
    if (typeof hdrs?.get === "function") {
      return hdrs.get("Origin") || hdrs.get("origin") || null;
    }
    if (hdrs && typeof hdrs === "object") {
      for (const k of Object.keys(hdrs)) {
        if (k.toLowerCase() === "origin") {
          const raw = hdrs[k];
          if (Array.isArray(raw)) return raw[0] ?? null;
          return typeof raw === "string" ? raw : null;
        }
      }
    }
    return null;
  }

  return null;
}

function isTrustProxyEnabled(): boolean {
  return (process.env["TRUST_PROXY"] || "").toLowerCase().trim() === "true";
}

function isHttpsRequest(requestOrOrigin?: Request | IncomingMessage | string | null): boolean {
  if (!requestOrOrigin) return false;
  if (typeof requestOrOrigin === "string") {
    return requestOrOrigin.trim().toLowerCase().startsWith("https://");
  }

  const trustProxy = isTrustProxyEnabled();
  if ("headers" in requestOrOrigin) {
    const hdrs = requestOrOrigin.headers as any;
    if (typeof hdrs?.get === "function") {
      if (trustProxy) {
        const proto = (hdrs.get("x-forwarded-proto") || "").split(",")[0]?.trim().toLowerCase();
        if (proto === "https") return true;
      }
      const url =
        typeof (requestOrOrigin as Request).url === "string"
          ? (requestOrOrigin as Request).url.trim().toLowerCase()
          : "";
      return url.startsWith("https://");
    }
    if (trustProxy) {
      const rawProto = hdrs?.["x-forwarded-proto"];
      const protoStr = Array.isArray(rawProto) ? rawProto[0] : rawProto;
      const proto =
        typeof protoStr === "string" ? protoStr.split(",")[0]?.trim().toLowerCase() : "";
      if (proto === "https") return true;
    }
    return Boolean(
      (requestOrOrigin as IncomingMessage).socket &&
      ((requestOrOrigin as IncomingMessage).socket as any).encrypted,
    );
  }

  return false;
}

/**
 * Checks whether an incoming Origin header exactly matches the active allowlist.
 * Fails closed for malformed origins, "null", wildcards, and dev origins in production.
 */
export function isAllowedOrigin(origin: string, _requestHost?: string | null): boolean {
  const isProd = isProductionEnv();
  const parsedOrigin = parseStrictOrigin(origin, {
    allowTrailingSlash: false,
    requireHttps: isProd,
    rejectLoopback: isProd,
  });
  if (!parsedOrigin) return false;

  const allowedOrigins = buildAllowedOriginsSet();
  return allowedOrigins.has(parsedOrigin);
}

/**
 * Resolves the exact allowed origin for an incoming request, or "" when disallowed/absent.
 * Never returns '*' or reflects an untrusted origin.
 */
export function getAllowedOrigin(
  requestOrigin?: string | null,
  _requestHost?: string | null,
): string {
  if (!requestOrigin) return "";
  const isProd = isProductionEnv();
  const parsedOrigin = parseStrictOrigin(requestOrigin, {
    allowTrailingSlash: false,
    requireHttps: isProd,
    rejectLoopback: isProd,
  });
  if (!parsedOrigin) return "";

  const allowedOrigins = buildAllowedOriginsSet();
  return allowedOrigins.has(parsedOrigin) ? parsedOrigin : "";
}

export function buildContentSecurityPolicy(options?: {
  isProduction?: boolean;
  cspNonce?: string | undefined;
}): string {
  const isProd = options?.isProduction ?? isProductionEnv();
  const cleanNonce =
    options?.cspNonce && /^[A-Za-z0-9+/=_-]+$/.test(options.cspNonce) ? options.cspNonce : "";
  const scriptSrcParts = ["'self'", ...(cleanNonce ? [`'nonce-${cleanNonce}'`] : [])];
  const connectSrc = isProd ? "'self' https:" : "'self' https: http://localhost:* ws://localhost:*";

  return (
    [
      "default-src 'self'",
      `script-src ${scriptSrcParts.join(" ")}`,
      "style-src 'self' 'unsafe-inline' https:",
      "img-src 'self' data: https: blob:",
      "font-src 'self' data: https:",
      `connect-src ${connectSrc}`,
      "frame-src 'self'",
      "frame-ancestors 'self'",
    ].join("; ") + ";"
  );
}

/**
 * Standard HTTP security headers applied to Admin API and SSR responses.
 * Excludes unsafe-inline and wildcard HTTPS from script-src.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Content-Security-Policy": buildContentSecurityPolicy({ isProduction: false }),
};

/**
 * Returns security headers, adding Strict-Transport-Security in production HTTPS only.
 */
export function getSecurityHeaders(
  requestOrOrigin?: Request | IncomingMessage | string | null,
  options?: { cspNonce?: string | undefined },
): Record<string, string> {
  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    "Content-Security-Policy": buildContentSecurityPolicy({
      isProduction: isProductionEnv(),
      cspNonce: options?.cspNonce,
    }),
  };
  if (isProductionEnv() && isHttpsRequest(requestOrOrigin)) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  return headers;
}

/**
 * Clones an SSR/Web Response with security headers safely applied.
 */
export function applySecurityHeaders(
  response: Response,
  request?: Request | null,
  options?: { cspNonce?: string | undefined },
): Response {
  const headers = new Headers(response.headers);
  const sec = getSecurityHeaders(request, options);
  for (const [k, v] of Object.entries(sec)) {
    if (k === "Content-Security-Policy" && options?.cspNonce) {
      headers.set(k, v);
    } else if (!headers.has(k)) {
      headers.set(k, v);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Generates strict CORS and security headers for an incoming request or origin.
 * Only emits Access-Control-Allow-Origin and Access-Control-Allow-Credentials
 * when the incoming Origin is explicitly allowed.
 */
export function getCorsHeaders(
  requestOrOrigin?: Request | IncomingMessage | string | null,
): Record<string, string> {
  const origin = extractOriginHeader(requestOrOrigin);
  const allowedOrigin = getAllowedOrigin(origin);
  const secHeaders = getSecurityHeaders(requestOrOrigin);

  if (!allowedOrigin) {
    return {
      Vary: "Origin",
      ...secHeaders,
    };
  }

  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": ALLOWED_CORS_METHODS,
    "Access-Control-Allow-Headers": ALLOWED_CORS_HEADERS,
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
    ...secHeaders,
  };
}

/**
 * Handles CORS OPTIONS preflight consistently:
 * - Explicitly disallowed Origin headers receive 403 without Access-Control-Allow-* headers
 * - Allowed origins (or same-origin preflight without Origin) receive 204
 */
export function createOptionsPreflightResponse(request: Request): Response {
  const origin = extractOriginHeader(request);
  const corsHeaders = getCorsHeaders(request);
  if (origin && !isAllowedOrigin(origin)) {
    return new Response(JSON.stringify({ success: false, error: "Origin not allowed." }), {
      status: 403,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  }
  return new Response(null, { status: 204, headers: corsHeaders });
}

/**
 * Validates Origin or Referer for browser-based / cookie-authenticated mutating API requests.
 * Rejects any explicit untrusted Origin/Referer on mutating /api/* calls, requires trusted
 * Origin or Referer when vertex_admin_session_token cookie is present, and preserves
 * legitimate Bearer/X-Session-Token non-browser requests as well as GET/HEAD/OPTIONS.
 */
export function validateCookieCsrfRequest(
  requestOrNodeReq: Request | IncomingMessage,
): { allowed: true } | { allowed: false; status: 403; error: string } {
  const isFetchReq = requestOrNodeReq instanceof Request;
  const method = String(
    isFetchReq ? requestOrNodeReq.method : requestOrNodeReq.method || "GET",
  ).toUpperCase();

  if (method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") {
    return { allowed: true };
  }

  let pathname = "";
  if (isFetchReq) {
    try {
      pathname = new URL(requestOrNodeReq.url).pathname;
    } catch {
      return { allowed: false, status: 403, error: "CSRF protection: invalid request URL." };
    }
  } else {
    pathname = (requestOrNodeReq.url || "").split("?")[0] || "";
  }

  if (!pathname.startsWith("/api/")) {
    return { allowed: true };
  }

  const findNodeHeader = (targetLower: string): { present: boolean; value: string } => {
    const hdrs = (requestOrNodeReq as IncomingMessage).headers || {};
    for (const key of Object.keys(hdrs)) {
      if (key.toLowerCase() === targetLower) {
        const raw = hdrs[key];
        const value = Array.isArray(raw)
          ? raw.join(targetLower === "cookie" ? "; " : ", ")
          : typeof raw === "string"
            ? raw
            : "";
        return { present: true, value };
      }
    }
    return { present: false, value: "" };
  };

  const readHeaderInfo = (name: string): { present: boolean; value: string } => {
    const lower = name.toLowerCase();
    if (isFetchReq) {
      return {
        present: requestOrNodeReq.headers.has(lower),
        value: requestOrNodeReq.headers.get(lower) || "",
      };
    }
    return findNodeHeader(lower);
  };

  const originInfo = readHeaderInfo("origin");
  const rawOrigin = originInfo.value.trim();

  if (originInfo.present) {
    if (!rawOrigin || !isAllowedOrigin(rawOrigin)) {
      return {
        allowed: false,
        status: 403,
        error: "CSRF protection: untrusted request Origin.",
      };
    }
    return { allowed: true };
  }

  const refererInfo = readHeaderInfo("referer");
  const rawReferer = refererInfo.value.trim();

  if (refererInfo.present) {
    let refererOrigin = "";
    if (rawReferer) {
      try {
        const parsedRef = new URL(rawReferer);
        if (parsedRef.protocol === "http:" || parsedRef.protocol === "https:") {
          refererOrigin = parsedRef.origin;
        }
      } catch {
        refererOrigin = "";
      }
    }
    if (!refererOrigin || !isAllowedOrigin(refererOrigin)) {
      return {
        allowed: false,
        status: 403,
        error: "CSRF protection: untrusted request Referer.",
      };
    }
    return { allowed: true };
  }

  const cookieHeader = readHeaderInfo("cookie").value;
  const hasAdminSessionCookie = /(?:^|;\s*)vertex_admin_session_token=([^;\s]+)/.test(cookieHeader);
  if (hasAdminSessionCookie) {
    return {
      allowed: false,
      status: 403,
      error: "CSRF protection: missing Origin or Referer header.",
    };
  }

  return { allowed: true };
}

/**
 * Static fallback headers containing no cross-origin allowlist grants.
 */
export const CORS_HEADERS: Record<string, string> = {
  Vary: "Origin",
  ...SECURITY_HEADERS,
};
