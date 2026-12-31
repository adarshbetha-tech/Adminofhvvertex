import type { IncomingMessage, ServerResponse } from "node:http";
import * as addressRepo from "./db/repositories/addressRepository";
import * as auditLogRepo from "./db/repositories/auditLogRepository";
import * as userRepo from "./db/repositories/userRepository";
import { findSessionByTokenHash, touchSession } from "./db/repositories/sessionRepository";
import { sha256 } from "./crypto";
import { sanitizeUser } from "./authServerApi";
import { safeDecodeURIComponent } from "../lib/urlSafety";
import {
  requireAdmin,
  createAuthErrorResponse,
  getCorsHeaders,
  CORS_HEADERS,
  isAllowedOrigin,
  createOptionsPreflightResponse,
  validateCookieCsrfRequest,
  logAndSanitizeError,
} from "./middleware/authMiddleware";

export function jsonResponse(status: number, data: unknown, request?: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...(request ? getCorsHeaders(request) : CORS_HEADERS),
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

/**
 * Validates whether the incoming HTTP request is from an authorized Administrator.
 */
export async function verifyAdminRequest(request: Request): Promise<{
  authorized: boolean;
  role?: string;
  adminEmail?: string;
  user?: any;
  status?: number;
  error?: string;
}> {
  const auth = await requireAdmin(request);
  if (auth.authenticated) {
    return {
      authorized: true,
      role: auth.user.role,
      adminEmail: auth.user.email,
      user: auth.user,
    };
  }
  return {
    authorized: false,
    status: 403,
    error: "Access denied. Administrator privileges required.",
  };
}

/**
 * Resolves customer identity from Bearer token, custom headers, or query parameters.
 */
export async function getCustomerIdentity(
  request: Request,
  fallbackId?: string,
  fallbackEmail?: string,
): Promise<{
  userId?: string | undefined;
  email?: string | undefined;
  role?: string | undefined;
}> {
  const authHeader =
    request.headers.get("Authorization") || request.headers.get("authorization") || "";
  const headerUserId =
    request.headers.get("X-User-Id") || request.headers.get("X-Customer-Id") || "";
  const headerEmail = request.headers.get("X-Customer-Email") || "";

  if (authHeader.startsWith("Bearer ") || authHeader.startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const tokenHash = sha256(token);
        const session = await findSessionByTokenHash(tokenHash);
        if (session) {
          touchSession(session.id).catch(() => {});
          return { userId: session.userId, role: session.role };
        }
      } catch {}
    }
  }

  const res: { userId?: string | undefined; email?: string | undefined } = {};
  if (headerUserId || fallbackId) res.userId = headerUserId || fallbackId;
  if (headerEmail || fallbackEmail) res.email = headerEmail || fallbackEmail;
  return res;
}

/**
 * Handles HTTP requests for:
 * 1. /api/addresses (Customer Delivery & Billing Addresses)
 * 2. /api/account/profile and /api/profile (Customer Profile Management)
 * 3. /api/audit-logs (Security & Administrative Audit Logs)
 */
export async function handleAddressAuditFetchApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (request.method === "OPTIONS") {
    return createOptionsPreflightResponse(request);
  }

  // =========================================================================
  // 1. /api/addresses (Customer Delivery & Billing Addresses)
  // =========================================================================
  if (pathname.startsWith("/api/addresses")) {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    const parts = pathname
      .replace(/^\/api\/addresses\/?/, "")
      .split("/")
      .filter(Boolean);
    const addressId = parts[0] ? safeDecodeURIComponent(parts[0]) : null;
    const subAction = parts[1] ? safeDecodeURIComponent(parts[1]) : null;
    if ((parts[0] && addressId === null) || (parts[1] && subAction === null)) {
      return jsonResponse(400, { success: false, error: "Invalid URL parameter." }, request);
    }

    // GET /api/addresses or GET /api/addresses/:id
    if (request.method === "GET") {
      const qUserId = url.searchParams.get("userId") || url.searchParams.get("customerId");
      const qEmail = url.searchParams.get("email");

      let resolvedUserId: string;

      if (auth.user.role !== "ADMIN" && auth.user.role !== "SUPER_ADMIN") {
        // IDOR Protection: Customers may retrieve ONLY their own addresses
        if (qUserId && qUserId !== auth.user.id) {
          return jsonResponse(
            403,
            {
              success: false,
              error:
                "Access denied. You do not have permission to view another customer's addresses.",
            },
            request,
          );
        }
        if (qEmail && qEmail.trim().toLowerCase() !== auth.user.email.toLowerCase()) {
          return jsonResponse(
            403,
            {
              success: false,
              error:
                "Access denied. You do not have permission to view another customer's addresses.",
            },
            request,
          );
        }
        resolvedUserId = auth.user.id;
      } else {
        // Administrators may query addresses for a specified customer or default to their own
        let adminTarget = qUserId || undefined;
        if (!adminTarget && qEmail) {
          const u = await userRepo.findUserByEmail(qEmail);
          if (u) adminTarget = u.id;
        }
        resolvedUserId = adminTarget || auth.user.id;
      }

      if (addressId) {
        const addr = await addressRepo.getAddressById(
          addressId,
          auth.user.role === "ADMIN" || auth.user.role === "SUPER_ADMIN" ? undefined : auth.user.id,
        );
        if (!addr) {
          return jsonResponse(
            404,
            { success: false, error: `Address not found: ${addressId}` },
            request,
          );
        }
        return jsonResponse(200, { success: true, address: addr }, request);
      }

      const addresses = await addressRepo.getAddressesByUserId(resolvedUserId);
      return jsonResponse(
        200,
        {
          success: true,
          count: addresses.length,
          addresses,
        },
        request,
      );
    }

    // POST /api/addresses or POST /api/addresses/:id/default-shipping or default-billing
    if (request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));

        if (addressId && subAction === "default-shipping") {
          const targetUserId =
            auth.user.role === "ADMIN" || auth.user.role === "SUPER_ADMIN"
              ? body.userId || url.searchParams.get("userId") || auth.user.id
              : auth.user.id;
          const updated = await addressRepo.setDefaultShippingAddress(addressId, targetUserId);
          await auditLogRepo
            .recordAuditLog({
              action: "ADDRESS_SET_DEFAULT_SHIPPING",
              entityType: "ADDRESS",
              entityId: addressId,
              actorId: auth.user.id,
              actorEmail: auth.user.email,
              actorRole: auth.user.role,
              details: { isDefaultShipping: true },
            })
            .catch(() => {});
          return jsonResponse(200, { success: true, address: updated }, request);
        }

        if (addressId && subAction === "default-billing") {
          const targetUserId =
            auth.user.role === "ADMIN" || auth.user.role === "SUPER_ADMIN"
              ? body.userId || url.searchParams.get("userId") || auth.user.id
              : auth.user.id;
          const updated = await addressRepo.setDefaultBillingAddress(addressId, targetUserId);
          await auditLogRepo
            .recordAuditLog({
              action: "ADDRESS_SET_DEFAULT_BILLING",
              entityType: "ADDRESS",
              entityId: addressId,
              actorId: auth.user.id,
              actorEmail: auth.user.email,
              actorRole: auth.user.role,
              details: { isDefaultBilling: true },
            })
            .catch(() => {});
          return jsonResponse(200, { success: true, address: updated }, request);
        }

        if (addressId) {
          return jsonResponse(
            400,
            { success: false, error: "Unknown subaction on address." },
            request,
          );
        }

        // Add new address - customer cannot specify another user's ID
        let targetUserId: string;
        if (auth.user.role !== "ADMIN" && auth.user.role !== "SUPER_ADMIN") {
          targetUserId = auth.user.id;
        } else {
          targetUserId = body.userId || body.customerId || auth.user.id;
          if (!targetUserId && body.email) {
            const u = await userRepo.findUserByEmail(body.email);
            if (u) targetUserId = u.id;
          }
        }

        const created = await addressRepo.addAddress({
          id: body.id,
          userId: targetUserId,
          recipientName: body.recipientName || body.name || "",
          line1: body.line1 || body.address || "",
          line2: body.line2 || body.locality || null,
          city: body.city || "",
          state: body.state || "",
          postalCode: body.postalCode || body.pin || "",
          country: body.country || "India",
          phone: body.phone || "",
          company: body.company || null,
          label: body.label || null,
          addressType: body.addressType || "SHIPPING",
          isDefault: body.isDefault ?? body.isDefaultShipping,
          isDefaultShipping: body.isDefaultShipping ?? body.isDefault,
          isDefaultBilling: body.isDefaultBilling,
        });

        await auditLogRepo
          .recordAuditLog({
            action: "ADDRESS_CREATED",
            entityType: "ADDRESS",
            entityId: created.id,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: {
              recipientName: created.recipientName,
              city: created.city,
              postalCode: created.postalCode,
            },
          })
          .catch(() => {});

        return jsonResponse(201, { success: true, address: created }, request);
      } catch (err: any) {
        return jsonResponse(
          400,
          {
            success: false,
            error: logAndSanitizeError("AddressAuditApi", err, "Failed to create address."),
          },
          request,
        );
      }
    }

    // PUT or PATCH /api/addresses/:id
    if ((request.method === "PUT" || request.method === "PATCH") && addressId) {
      try {
        const body = await request.json().catch(() => ({}));
        const targetUserId =
          auth.user.role === "ADMIN" || auth.user.role === "SUPER_ADMIN"
            ? body.userId || body.customerId || url.searchParams.get("userId") || auth.user.id
            : auth.user.id;

        const updated = await addressRepo.updateAddress(addressId, targetUserId, {
          recipientName: body.recipientName || body.name,
          line1: body.line1 || body.address,
          line2: body.line2 || body.locality,
          city: body.city,
          state: body.state,
          postalCode: body.postalCode || body.pin,
          country: body.country,
          phone: body.phone,
          company: body.company,
          label: body.label,
          addressType: body.addressType,
          isDefault: body.isDefault ?? body.isDefaultShipping,
          isDefaultShipping: body.isDefaultShipping ?? body.isDefault,
          isDefaultBilling: body.isDefaultBilling,
        });

        await auditLogRepo
          .recordAuditLog({
            action: "ADDRESS_UPDATED",
            entityType: "ADDRESS",
            entityId: addressId,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: { recipientName: updated.recipientName, city: updated.city },
          })
          .catch(() => {});

        return jsonResponse(200, { success: true, address: updated }, request);
      } catch (err: any) {
        const isUnauth = err?.message?.includes("Unauthorized");
        return jsonResponse(
          isUnauth ? 403 : 400,
          {
            success: false,
            error: isUnauth
              ? "Unauthorized to update this address."
              : logAndSanitizeError("AddressAuditApi", err, "Failed to update address."),
          },
          request,
        );
      }
    }

    // DELETE /api/addresses/:id
    if (request.method === "DELETE" && addressId) {
      try {
        const body: any = await request.json().catch(() => ({}));
        const targetUserId =
          auth.user.role === "ADMIN" || auth.user.role === "SUPER_ADMIN"
            ? body.userId || body.customerId || url.searchParams.get("userId") || auth.user.id
            : auth.user.id;

        const deleted = await addressRepo.deleteAddress(addressId, targetUserId);
        if (!deleted) {
          return jsonResponse(
            404,
            { success: false, error: `Address not found: ${addressId}` },
            request,
          );
        }

        await auditLogRepo
          .recordAuditLog({
            action: "ADDRESS_DELETED",
            entityType: "ADDRESS",
            entityId: addressId,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: { addressId },
          })
          .catch(() => {});

        return jsonResponse(
          200,
          { success: true, message: "Address deleted successfully." },
          request,
        );
      } catch (err: any) {
        const isUnauth = err?.message?.includes("Unauthorized");
        return jsonResponse(
          isUnauth ? 403 : 400,
          {
            success: false,
            error: isUnauth
              ? "Unauthorized to delete this address."
              : logAndSanitizeError("AddressAuditApi", err, "Failed to delete address."),
          },
          request,
        );
      }
    }

    return jsonResponse(
      405,
      { success: false, error: "Method not allowed on /api/addresses" },
      request,
    );
  }

  // =========================================================================
  // 2. /api/account/profile or /api/profile
  // =========================================================================
  if (pathname === "/api/account/profile" || pathname === "/api/profile") {
    // GET: Retrieve customer profile + saved addresses
    if (request.method === "GET") {
      const qUserId = url.searchParams.get("userId") || url.searchParams.get("customerId");
      const qEmail = url.searchParams.get("email");

      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }

      let dbUser: any = null;
      if (qUserId) dbUser = await userRepo.findUserById(qUserId);
      else if (qEmail) dbUser = await userRepo.findUserByEmail(qEmail);
      else dbUser = auth.user;

      if (!dbUser) {
        return jsonResponse(404, { success: false, error: "User profile not found." }, request);
      }

      const addresses = await addressRepo.getAddressesByUserId(dbUser.id);
      return jsonResponse(
        200,
        {
          success: true,
          user: sanitizeUser(dbUser),
          addresses,
        },
        request,
      );
    }

    // PUT or PATCH: Securely update profile details
    if (request.method === "PUT" || request.method === "PATCH") {
      const auth = await requireAdmin(request);
      if (!auth.authenticated) {
        return createAuthErrorResponse(auth, request);
      }

      try {
        const body = await request.json();
        let target: string;
        if (auth.user.role !== "ADMIN" && auth.user.role !== "SUPER_ADMIN") {
          target = auth.user.id;
        } else {
          target = body.userId || body.id || body.email || auth.user.id;
        }

        const updated = await userRepo.updateUserProfile(
          target,
          {
            name: body.name || body.fullName,
            phone: body.phone,
            company: body.company || body.companyName,
            gstin: body.gstin,
          },
          false,
        );

        if (!updated) {
          return jsonResponse(404, { success: false, error: "User not found to update." }, request);
        }

        await auditLogRepo
          .recordAuditLog({
            action: "CUSTOMER_PROFILE_UPDATED",
            entityType: "USER",
            entityId: updated.id,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: { name: updated.name, phone: updated.phone, company: updated.company },
          })
          .catch(() => {});

        return jsonResponse(
          200,
          {
            success: true,
            user: sanitizeUser(updated),
            message: "Profile updated successfully.",
          },
          request,
        );
      } catch (err: any) {
        return jsonResponse(
          400,
          {
            success: false,
            error: logAndSanitizeError("AddressAuditApi", err, "Failed to update profile."),
          },
          request,
        );
      }
    }

    return jsonResponse(
      405,
      { success: false, error: "Method not allowed on profile endpoint" },
      request,
    );
  }

  // =========================================================================
  // 3. /api/audit-logs (Append-Only Administrative & Security Audit Trail)
  // =========================================================================
  if (pathname.startsWith("/api/audit-logs")) {
    const parts = pathname
      .replace(/^\/api\/audit-logs\/?/, "")
      .split("/")
      .filter(Boolean);
    const logId = parts[0] ? safeDecodeURIComponent(parts[0]) : null;
    if (parts[0] && logId === null) {
      return jsonResponse(
        400,
        { success: false, error: "Invalid audit log ID encoding." },
        request,
      );
    }

    // Strict immutability: UPDATE and DELETE are fundamentally prohibited
    if (request.method === "PUT" || request.method === "PATCH" || request.method === "DELETE") {
      return jsonResponse(405, {
        success: false,
        error:
          "Audit records are immutable and append-only. UPDATE and DELETE operations are prohibited.",
      });
    }

    // GET /api/audit-logs or /api/audit-logs/:id
    if (request.method === "GET") {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(
          403,
          {
            success: false,
            error: auth.error || "Access denied. Administrator privileges required.",
          },
          request,
        );
      }

      if (logId) {
        const singleLog = await auditLogRepo.getAuditLogById(logId);
        if (!singleLog) {
          return jsonResponse(
            404,
            { success: false, error: `Audit log record not found: ${logId}` },
            request,
          );
        }
        return jsonResponse(200, { success: true, log: singleLog }, request);
      }

      const action = url.searchParams.get("action") || undefined;
      const entityType = url.searchParams.get("entityType") || undefined;
      const entityId = url.searchParams.get("entityId") || undefined;
      const actorEmail = url.searchParams.get("actorEmail") || undefined;
      const actorId = url.searchParams.get("actorId") || undefined;
      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const startDate = url.searchParams.get("startDate") || undefined;
      const endDate = url.searchParams.get("endDate") || undefined;
      const page = url.searchParams.get("page") ? parseInt(url.searchParams.get("page")!, 10) : 1;
      const limit = url.searchParams.get("limit")
        ? parseInt(url.searchParams.get("limit")!, 10)
        : 50;

      const res = await auditLogRepo.getAuditLogs({
        action,
        entityType,
        entityId,
        actorEmail,
        actorId,
        search,
        startDate,
        endDate,
        page,
        limit,
      });

      return jsonResponse(
        200,
        {
          success: true,
          count: res.logs.length,
          total: res.total,
          page: res.page,
          limit: res.limit,
          totalPages: res.totalPages,
          logs: res.logs,
          auditLogs: res.logs,
          pagination: {
            page: res.page,
            limit: res.limit,
            totalItems: res.total,
            totalPages: res.totalPages,
          },
          isImplemented: true,
          isLive: true,
        },
        request,
      );
    }

    // POST /api/audit-logs (Append new administrative audit entry)
    if (request.method === "POST") {
      const auth = await verifyAdminRequest(request);
      if (!auth.authorized) {
        return jsonResponse(
          403,
          {
            success: false,
            error: auth.error || "Access denied. Administrator privileges required.",
          },
          request,
        );
      }

      try {
        const body = await request.json();
        const ALLOWED_CLIENT_AUDIT_ACTIONS = new Set([
          "CLIENT_VIEWED_DASHBOARD",
          "CLIENT_EXPORTED_REPORT",
          "CLIENT_VIEWED_ORDER",
          "CLIENT_VIEWED_CUSTOMER",
          "CLIENT_VIEWED_AUDIT_LOG",
          "CLIENT_PRINTED_INVOICE",
          "CLIENT_COPIED_REFERENCE",
        ]);
        const ALLOWED_CLIENT_AUDIT_ENTITY_TYPES = new Set([
          "ORDER",
          "PRODUCT",
          "CUSTOMER",
          "QUOTE",
          "REPORT",
          "AUDIT_LOG",
          "SETTINGS",
        ]);
        const action = String(body?.action || "")
          .trim()
          .toUpperCase();
        if (!ALLOWED_CLIENT_AUDIT_ACTIONS.has(action)) {
          return jsonResponse(
            400,
            {
              success: false,
              error: `Audit action '${action || "EMPTY"}' is not permitted for client-submitted audit logs.`,
            },
            request,
          );
        }
        const entityType = String(body?.entityType || "")
          .trim()
          .toUpperCase();
        if (!ALLOWED_CLIENT_AUDIT_ENTITY_TYPES.has(entityType)) {
          return jsonResponse(
            400,
            {
              success: false,
              error: `Audit entityType '${entityType || "EMPTY"}' is not permitted.`,
            },
            request,
          );
        }
        const rawEntityId = body?.entityId;
        let entityId: string | undefined;
        if (
          rawEntityId !== undefined &&
          rawEntityId !== null &&
          String(rawEntityId).trim() !== ""
        ) {
          const cleanEntityId = String(rawEntityId).trim();
          if (cleanEntityId.length > 128 || !/^[a-zA-Z0-9_.:-]+$/.test(cleanEntityId)) {
            return jsonResponse(
              400,
              { success: false, error: "Invalid entityId format or length." },
              request,
            );
          }
          entityId = cleanEntityId;
        }
        const rawDetails = body?.details;
        let details: Record<string, unknown> | undefined;
        if (rawDetails !== undefined && rawDetails !== null) {
          if (typeof rawDetails !== "object" || Array.isArray(rawDetails)) {
            return jsonResponse(
              400,
              { success: false, error: "Audit details must be a plain JSON object." },
              request,
            );
          }
          const serialized = JSON.stringify(rawDetails);
          if (serialized.length > 4096) {
            return jsonResponse(
              400,
              { success: false, error: "Audit details exceed maximum allowed size (4096 bytes)." },
              request,
            );
          }
          details = rawDetails as Record<string, unknown>;
        }

        const recorded = await auditLogRepo.recordAuditLog({
          action,
          entityType,
          entityId: entityId || "GLOBAL",
          actorId: auth.user ? auth.user.id : undefined,
          actorEmail: auth.user?.email || auth.adminEmail || undefined,
          actorRole: auth.user?.role || auth.role || "ADMIN",
          details,
        });

        return jsonResponse(201, { success: true, log: recorded }, request);
      } catch (err: any) {
        return jsonResponse(
          400,
          {
            success: false,
            error: logAndSanitizeError("AddressAuditApi", err, "Failed to record audit log."),
          },
          request,
        );
      }
    }

    return jsonResponse(
      405,
      { success: false, error: "Method not allowed on /api/audit-logs" },
      request,
    );
  }

  return null;
}

/**
 * Node HTTP middleware handler for addresses, profile, and audit logs.
 */
export async function handleAddressAuditMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  searchStr: string,
): Promise<boolean> {
  if (
    !pathname.startsWith("/api/addresses") &&
    !pathname.startsWith("/api/account/profile") &&
    !pathname.startsWith("/api/profile") &&
    !pathname.startsWith("/api/audit-logs")
  ) {
    return false;
  }

  const rawOrigin = req.headers["origin"] ?? req.headers["Origin"];
  const originHeader = Array.isArray(rawOrigin) ? (rawOrigin[0] ?? null) : (rawOrigin ?? null);
  const corsHeaders = getCorsHeaders(req);

  const sendJson = (statusCode: number, data: unknown) => {
    const json = JSON.stringify(data);
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders,
    });
    res.end(json);
  };

  if (req.method === "OPTIONS") {
    if (originHeader && !isAllowedOrigin(originHeader)) {
      res.writeHead(403, {
        ...corsHeaders,
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify({ success: false, error: "Origin not allowed." }));
      return true;
    }
    res.writeHead(204, { ...corsHeaders, "Content-Length": "0" });
    res.end();
    return true;
  }

  const csrfCheck = validateCookieCsrfRequest(req);
  if (!csrfCheck.allowed) {
    sendJson(csrfCheck.status, { success: false, error: csrfCheck.error });
    return true;
  }

  // Convert Node IncomingMessage to web Standard Request
  const protocol = "http";
  const host = req.headers.host || "localhost:3000";
  const url = `${protocol}://${host}${pathname}${searchStr ? `?${searchStr}` : ""}`;

  let bodyBuffer: Buffer | null = null;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    bodyBuffer = Buffer.concat(chunks);
  }

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      v.forEach((val) => headers.append(k, val));
    } else if (v !== undefined) {
      headers.set(k, v);
    }
  }

  const webReq = new Request(url, {
    method: req.method,
    headers,
    body: (bodyBuffer && bodyBuffer.length > 0 ? bodyBuffer : undefined) as any,
    // @ts-expect-error duplex is a Node fetch extension
    duplex: "half",
  });

  const response = await handleAddressAuditFetchApi(webReq);
  if (response) {
    const data = await response.json();
    sendJson(response.status, data);
    return true;
  }

  return false;
}
