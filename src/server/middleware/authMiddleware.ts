import type { IncomingMessage } from "node:http";
import { sha256 } from "../crypto";
import { safeDecodeURIComponent } from "../../lib/urlSafety";
import * as sessionRepo from "../db/repositories/sessionRepository";
import * as userRepo from "../db/repositories/userRepository";
import type { StoredUser } from "../types";
import type { StoredSession } from "../db/repositories/sessionRepository";
import {
  CORS_HEADERS,
  getCorsHeaders,
  SECURITY_HEADERS,
  getSecurityHeaders,
  getAllowedOrigin,
  isAllowedOrigin,
  createOptionsPreflightResponse,
  validateCookieCsrfRequest,
} from "./securityHeaders";

export {
  CORS_HEADERS,
  getCorsHeaders,
  SECURITY_HEADERS,
  getSecurityHeaders,
  getAllowedOrigin,
  isAllowedOrigin,
  createOptionsPreflightResponse,
  validateCookieCsrfRequest,
};

export function isTrustProxyEnabled(): boolean {
  return (process.env["TRUST_PROXY"] || "").toLowerCase().trim() === "true";
}

/**
 * Resolves the effective protocol ("https" | "http") of an IncomingMessage.
 * Honors X-Forwarded-Proto ONLY when TRUST_PROXY=true or when TLS socket is active.
 */
export function resolveNodeRequestProtocol(req: IncomingMessage): "https" | "http" {
  if ((req.socket as any)?.encrypted) {
    return "https";
  }
  if (isTrustProxyEnabled()) {
    const rawProto = req.headers?.["x-forwarded-proto"];
    const protoStr = Array.isArray(rawProto) ? rawProto[0] : rawProto;
    const firstProto =
      typeof protoStr === "string" ? protoStr.split(",")[0]?.trim().toLowerCase() : "";
    if (firstProto === "https") return "https";
  }
  return "http";
}

/**
 * Builds a Web Standard Request from a Node IncomingMessage with proxy-aware protocol detection.
 */
export function buildStandardRequestFromNode(
  req: IncomingMessage,
  options?: {
    urlPath?: string;
    defaultHost?: string;
    body?: BodyInit | undefined;
    includeDuplex?: boolean;
  },
): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      v.forEach((val) => headers.append(k, val));
    } else if (v !== undefined) {
      headers.set(k, v);
    }
  }
  const protocol = resolveNodeRequestProtocol(req);
  const host = req.headers.host || options?.defaultHost || "localhost:3001";
  const pathWithQuery = options?.urlPath ?? req.url ?? "/";
  const fullUrl = `${protocol}://${host}${pathWithQuery}`;
  const init: RequestInit & { duplex?: string } = {
    method: req.method || "GET",
    headers,
  };
  if (options?.body !== undefined && init.method !== "GET" && init.method !== "HEAD") {
    init.body = options.body;
    if (options.includeDuplex) {
      init.duplex = "half";
    }
  }
  return new Request(fullUrl, init as RequestInit);
}

/**
 * Parses a comma-separated list of trusted proxy IPs from TRUSTED_PROXY_IPS.
 */
function getTrustedProxyIpSet(): Set<string> {
  const raw = process.env["TRUSTED_PROXY_IPS"] || "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Walks X-Forwarded-For from right to left skipping explicitly configured TRUSTED_PROXY_IPS
 * so spoofed leftmost client entries are never trusted (Finding H-05).
 */
function resolveRightmostUntrustedHop(
  xffHeader: string,
  trustedProxies: Set<string>,
): string | null {
  const hops = xffHeader
    .split(",")
    .map((h) => h.trim())
    .filter((h) => /^[0-9a-fA-F.:]+$/.test(h));
  if (hops.length === 0) return null;
  if (trustedProxies.size === 0) {
    return hops[hops.length - 1] || null;
  }
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i]!;
    if (!trustedProxies.has(hop.toLowerCase())) {
      return hop;
    }
  }
  return hops[0] || null;
}

/**
 * Resolves the client IP address safely (Finding H-05).
 * Trusts X-Forwarded-For only when TRUST_PROXY=true, walking right-to-left using TRUSTED_PROXY_IPS.
 */
export function getClientIp(
  requestOrHeaders:
    Request | { headers: Record<string, any>; socket?: { remoteAddress?: string | undefined } },
): string {
  const trustProxy = (process.env["TRUST_PROXY"] || "").toLowerCase().trim() === "true";
  const trustedProxies = getTrustedProxyIpSet();

  if (requestOrHeaders instanceof Request) {
    if (trustProxy) {
      const cfIp = requestOrHeaders.headers.get("cf-connecting-ip")?.trim();
      if (cfIp && /^[0-9a-fA-F.:]+$/.test(cfIp) && trustedProxies.size > 0) return cfIp;
      const xff = requestOrHeaders.headers.get("x-forwarded-for");
      if (xff) {
        const resolved = resolveRightmostUntrustedHop(xff, trustedProxies);
        if (resolved) return resolved;
      }
      if (cfIp && /^[0-9a-fA-F.:]+$/.test(cfIp)) return cfIp;
    }
    return "127.0.0.1";
  }

  if (trustProxy) {
    const socketIp = requestOrHeaders.socket?.remoteAddress?.trim() || "";
    const isFromTrustedProxy =
      trustedProxies.size === 0 || (socketIp && trustedProxies.has(socketIp.toLowerCase()));
    if (isFromTrustedProxy) {
      const cfRaw = requestOrHeaders.headers?.["cf-connecting-ip"];
      const cfStr = Array.isArray(cfRaw) ? cfRaw[0] : cfRaw;
      if (
        typeof cfStr === "string" &&
        /^[0-9a-fA-F.:]+$/.test(cfStr.trim()) &&
        trustedProxies.size > 0
      ) {
        return cfStr.trim();
      }
      const xff = requestOrHeaders.headers?.["x-forwarded-for"];
      const xffStr = Array.isArray(xff) ? xff[0] : xff;
      if (typeof xffStr === "string") {
        const resolved = resolveRightmostUntrustedHop(xffStr, trustedProxies);
        if (resolved) return resolved;
      }
    }
  }
  return requestOrHeaders.socket?.remoteAddress || "127.0.0.1";
}

/**
 * Sanitizes internal errors before returning to HTTP clients while logging full details server-side.
 */
export function logAndSanitizeError(
  context: string,
  err: unknown,
  genericFallback: string = "An unexpected server error occurred.",
): string {
  console.error(`[${context}]`, err);
  return genericFallback;
}

export interface AuthContext {
  authenticated: true;
  user: StoredUser;
  session: StoredSession;
}

export interface AuthFailure {
  authenticated: false;
  status: 401 | 403;
  error: string;
}

export type AuthResult = AuthContext | AuthFailure;

/**
 * Returns true only when running inside the automated test harness.
 * In production (NODE_ENV=production), test-only authentication bypasses are strictly disabled.
 */
export function isTestEnvironment(): boolean {
  if (process.env["NODE_ENV"] === "production") {
    return false;
  }
  return process.env["VITEST"] === "true";
}

/**
 * Creates a standard JSON Response for authentication/authorization errors.
 */
export function createAuthErrorResponse(authResult: AuthFailure, request?: Request): Response {
  return new Response(
    JSON.stringify({
      success: false,
      error: authResult.error,
    }),
    {
      status: authResult.status,
      headers: {
        ...(request ? getCorsHeaders(request) : CORS_HEADERS),
        "Content-Type": "application/json; charset=utf-8",
      },
    },
  );
}

/**
 * Extracts session token from HTTP Request Authorization header, custom headers, or cookies.
 * Does NOT log or expose the raw token.
 */
export function extractToken(request: Request): string | null {
  // 1. Authorization: Bearer <token>
  const authHeader =
    request.headers.get("Authorization") || request.headers.get("authorization") || "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token && token !== "__cookie_session__") return token;
  }

  // 2. X-Session-Token: <token>
  const sessionHeader =
    request.headers.get("X-Session-Token") || request.headers.get("x-session-token");
  if (sessionHeader && sessionHeader.trim() && sessionHeader.trim() !== "__cookie_session__") {
    return sessionHeader.trim();
  }

  // 3. Cookie: vertex_admin_session_token=<token> (isolated from Store cookie)
  const cookieHeader = request.headers.get("Cookie") || request.headers.get("cookie") || "";
  if (cookieHeader) {
    const match = cookieHeader.match(/(?:^|;\s*)vertex_admin_session_token=([^;\s]+)/);
    if (match && match[1]) {
      return safeDecodeURIComponent(match[1].trim());
    }
  }

  return null;
}

/**
 * Validates a session token against PostgreSQL 16 `sessions` and `users` tables.
 * Raw token is immediately hashed with SHA-256 and never logged or stored.
 */
export async function validateSessionToken(token: string): Promise<AuthResult> {
  if (!token || !token.trim()) {
    return {
      authenticated: false,
      status: 401,
      error: "Authentication required. Missing authorization token.",
    };
  }

  const cleanToken = token.trim();

  // Reject legacy demo/mock tokens and sentinel placeholders in all environments
  if (
    cleanToken === "__cookie_session__" ||
    cleanToken === "admin-test-token" ||
    cleanToken === "mock-admin-token" ||
    cleanToken.startsWith("test_admin_")
  ) {
    return {
      authenticated: false,
      status: 401,
      error: "Demo or mock authentication tokens are not allowed.",
    };
  }

  // 1. One-way SHA-256 token hashing
  const tokenHash = sha256(cleanToken);

  // 2. PostgreSQL session validation
  let session: StoredSession | null = null;
  try {
    session = await sessionRepo.findSessionByTokenHash(tokenHash);
  } catch (err: any) {
    console.warn("[AuthMiddleware] PostgreSQL session lookup warning:", err.message);
  }

  if (!session) {
    return {
      authenticated: false,
      status: 401,
      error: "Invalid or terminated session. Please sign in again.",
    };
  }

  // 3. Expiration verification
  if (session.expiresAt && new Date(session.expiresAt).getTime() <= Date.now()) {
    try {
      await sessionRepo.deleteSession(session.id);
    } catch {}
    return {
      authenticated: false,
      status: 401,
      error: "Session has expired. Please sign in again.",
    };
  }

  // 4. User lookup through userRepository
  let user: StoredUser | null = null;
  try {
    user = await userRepo.findUserById(session.userId);
    if (!user && session.userId.includes("@")) {
      user = await userRepo.findUserByEmail(session.userId);
    }
  } catch (err: any) {
    console.warn("[AuthMiddleware] PostgreSQL user lookup warning:", err.message);
  }

  if (!user) {
    return {
      authenticated: false,
      status: 401,
      error: "User account associated with this session no longer exists.",
    };
  }

  // 5. Inactive/Suspended account rejection
  if (!user.isActive || user.status === "SUSPENDED") {
    return {
      authenticated: false,
      status: 403,
      error: "Account is inactive or suspended. Access denied.",
    };
  }

  // 6. Asynchronous activity timestamp refresh in PostgreSQL
  sessionRepo.touchSession(session.id).catch(() => {});

  return {
    authenticated: true,
    user,
    session,
  };
}

/**
 * Authentication Guard: Requires a valid authenticated session from any active user.
 */
export async function requireAuth(request: Request): Promise<AuthResult> {
  const token = extractToken(request);
  if (!token) {
    return {
      authenticated: false,
      status: 401,
      error: "Authentication required. Missing authorization token.",
    };
  }

  return validateSessionToken(token);
}

/**
 * Authorization Guard: Requires an authenticated user with ADMIN role.
 * Never trusts role parameters sent by client body or query string.
 */
export async function requireAdmin(request: Request): Promise<AuthResult> {
  const auth = await requireAuth(request);
  if (!auth.authenticated) {
    return auth;
  }

  const role = (auth.user.role || auth.session.role || "").toUpperCase();
  if (role !== "ADMIN" && role !== "SUPER_ADMIN") {
    return {
      authenticated: false,
      status: 403,
      error: "Access denied. Administrator privileges required.",
    };
  }

  return auth;
}

/**
 * Authorization Guard: Verifies that the requester owns the target customer resource,
 * or is an authorized Administrator.
 */
export async function requireCustomerOrAdmin(
  request: Request,
  resourceOwnerEmailOrId?: string,
): Promise<AuthResult> {
  const auth = await requireAuth(request);
  if (!auth.authenticated) {
    return auth;
  }

  // Admins always have access
  const role = (auth.user.role || auth.session.role || "").toUpperCase();
  if (role === "ADMIN" || role === "SUPER_ADMIN") {
    return auth;
  }

  // Customers must own the resource
  if (resourceOwnerEmailOrId) {
    const target = resourceOwnerEmailOrId.trim().toLowerCase();
    const isOwner =
      auth.user.id.toLowerCase() === target || auth.user.email.toLowerCase() === target;

    if (!isOwner) {
      return {
        authenticated: false,
        status: 403,
        error: "Access denied. You do not have permission to view or modify this resource.",
      };
    }
  }

  return auth;
}
