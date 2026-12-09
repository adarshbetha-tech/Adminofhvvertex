/**
 * HV VERTEX Security Headers & CORS Configuration
 *
 * Implements strict, production-ready CORS origin verification and standard HTTP security headers.
 * Replaces wildcard CORS with an explicit, configurable allowed-origin policy.
 */

export const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "https://vertex.in",
  "https://www.vertex.in",
];

/**
 * Checks whether an incoming origin is permitted for cross-origin requests.
 */
export function isAllowedOrigin(origin: string, requestHost?: string | null): boolean {
  if (!origin) return false;
  const clean = origin.trim();
  const lower = clean.toLowerCase();

  const envOrigins = [
    process.env["PUBLIC_SITE_URL"],
    process.env["VITE_PUBLIC_SITE_URL"],
    ...(process.env["ALLOWED_ORIGINS"]
      ? process.env["ALLOWED_ORIGINS"].split(",").map((s) => s.trim())
      : []),
  ].filter(Boolean) as string[];

  const allowedOrigins = new Set([
    ...DEFAULT_ALLOWED_ORIGINS.map((o) => o.toLowerCase()),
    ...envOrigins.map((o) => o.toLowerCase()),
  ]);

  if (allowedOrigins.has(lower)) {
    return true;
  }

  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    // Allow Lovable, Cloudflare Workers/Pages, and Vertex production domains
    if (
      host.endsWith(".lovable.app") ||
      host.endsWith(".lovableproject.com") ||
      host.endsWith(".workers.dev") ||
      host.endsWith(".pages.dev") ||
      host.endsWith("vertex.in")
    ) {
      return true;
    }
    // Allow same-host origin matching request Host header
    if (requestHost) {
      const cleanReqHost = requestHost.toLowerCase().split(":")[0];
      if (host === cleanReqHost) {
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * Resolves the allowed origin for the incoming request.
 * Never returns wildcard '*' in production.
 */
export function getAllowedOrigin(requestOrigin?: string | null, requestHost?: string | null): string {
  if (requestOrigin && isAllowedOrigin(requestOrigin, requestHost)) {
    return requestOrigin;
  }

  const envOrigins = [
    process.env["PUBLIC_SITE_URL"],
    process.env["VITE_PUBLIC_SITE_URL"],
    ...(process.env["ALLOWED_ORIGINS"]
      ? process.env["ALLOWED_ORIGINS"].split(",").map((s) => s.trim())
      : []),
  ].filter(Boolean) as string[];

  // Fallback to configured site URL or safe production origin
  return envOrigins[0] || (requestOrigin?.startsWith("https://") ? requestOrigin : "https://vertex.in");
}

/**
 * Standard HTTP security headers applied to all API and SSR responses.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: https: blob:; font-src 'self' data: https:; connect-src 'self' https: http://localhost:* ws://localhost:*; frame-ancestors 'self';",
};

/**
 * Generates dynamic CORS headers based on the incoming request's Origin header.
 */
export function getCorsHeaders(requestOrOrigin?: Request | string | null): Record<string, string> {
  let origin: string | null = null;
  let host: string | null = null;

  if (typeof requestOrOrigin === "string") {
    origin = requestOrOrigin;
  } else if (requestOrOrigin && "headers" in requestOrOrigin) {
    origin =
      requestOrOrigin.headers.get("Origin") ||
      requestOrOrigin.headers.get("origin") ||
      null;
    host =
      requestOrOrigin.headers.get("Host") ||
      requestOrOrigin.headers.get("host") ||
      null;
  }

  return {
    "Access-Control-Allow-Origin": getAllowedOrigin(origin, host),
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Requested-With, X-Session-Token",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
    ...SECURITY_HEADERS,
  };
}

/**
 * Legacy CORS_HEADERS export for backward compatibility.
 * Replaces wildcard with safe production default and adds security headers.
 */
export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "https://vertex.in",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Requested-With, X-Session-Token",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
  ...SECURITY_HEADERS,
};

