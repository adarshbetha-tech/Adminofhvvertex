import * as path from "node:path";
import { randomUUID } from "node:crypto";
import {
  requireAdmin,
  createAuthErrorResponse,
  getCorsHeaders,
  getClientIp,
  logAndSanitizeError,
} from "./middleware/authMiddleware";
import * as couponRepo from "./db/repositories/couponRepository";
import * as quoteRepo from "./db/repositories/quoteRepository";
import * as reviewRepo from "./db/repositories/reviewRepository";
import * as newsletterRepo from "./db/repositories/newsletterRepository";
import * as shipmentRepo from "./db/repositories/shipmentRepository";
import * as settingsRepo from "./db/repositories/settingsRepository";
import * as auditLogRepo from "./db/repositories/auditLogRepository";
import * as contactRepo from "./db/repositories/contactRepository";
import { validateSocialUrl } from "../lib/socialLinks";
import { readRfqAttachmentBuffer } from "./storage/objectStorage";
import { safeDecodeURIComponent } from "../lib/urlSafety";

export async function handleAdminModulesFetchApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  const jsonResponse = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        ...getCorsHeaders(request),
        "Content-Type": "application/json; charset=utf-8",
      },
    });

  // =========================================================================
  // 1. COUPON MANAGEMENT & AUTHORITATIVE VALIDATION
  // =========================================================================

  // Admin-gated: POST /api/coupons/validate
  if (pathname === "/api/coupons/validate" && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const body = await request.json().catch(() => ({}));
      const code = String(body.code || "").trim();
      const subtotal = Number(body.subtotal || body.amount || 0);
      const email = body.email ? String(body.email).trim() : undefined;
      const customerId = body.customerId ? String(body.customerId).trim() : undefined;
      const shippingFee = typeof body.shippingFee === "number" ? body.shippingFee : undefined;
      const items = Array.isArray(body.items) ? body.items : undefined;

      if (!code) {
        return jsonResponse(400, { success: false, error: "Coupon code is required." });
      }

      const valResult = await couponRepo.validateCouponForOrder({
        code,
        subtotal,
        customerEmail: email,
        customerId,
        shippingFee,
        items,
      });

      return jsonResponse(200, {
        success: valResult.valid,
        valid: valResult.valid,
        coupon: valResult.coupon,
        discountAmount: valResult.discountAmount,
        shippingFee: valResult.shippingFee,
        finalTotal: valResult.finalTotal,
        freeShipping: valResult.freeShipping,
        error: valResult.error,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Internal server error."),
      });
    }
  }

  // Admin: GET /api/admin/coupons/metrics (Dashboard KPI Metrics)
  if (pathname === "/api/admin/coupons/metrics" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const metrics = await couponRepo.getCouponDashboardMetrics();
      return jsonResponse(200, { success: true, metrics });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to fetch coupon metrics."),
      });
    }
  }

  // Admin: GET /api/admin/coupons/redemptions (All Redemptions)
  if (pathname === "/api/admin/coupons/redemptions" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const couponId = url.searchParams.get("couponId") || undefined;
      const customerEmail = url.searchParams.get("email") || undefined;
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 50);

      const result = await couponRepo.listCouponRedemptions({
        couponId,
        customerEmail,
        page,
        limit,
      });
      return jsonResponse(200, { success: true, ...result });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list redemptions."),
      });
    }
  }

  // Admin: GET /api/admin/coupons
  if (pathname === "/api/admin/coupons" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const category = url.searchParams.get("category") || undefined;
      const promotionType = url.searchParams.get("promotionType") || undefined;
      const discountType =
        url.searchParams.get("discountType") || url.searchParams.get("type") || undefined;
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 50);

      const result = await couponRepo.listCoupons({
        search,
        status,
        category,
        promotionType,
        discountType,
        page,
        limit,
      });
      return jsonResponse(200, {
        success: true,
        count: result.coupons.length,
        total: result.total,
        coupons: result.coupons,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list coupons."),
      });
    }
  }

  // Admin: POST /api/admin/coupons (Create Coupon)
  if (pathname === "/api/admin/coupons" && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const body = await request.json();
      const created = await couponRepo.createCoupon(body);

      await auditLogRepo
        .recordAuditLog({
          action: "COUPON_CREATED",
          entityType: "COUPON",
          entityId: created.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: {
            code: created.code,
            discountType: created.discountType,
            value: created.discountValue,
          },
        })
        .catch(() => {});

      return jsonResponse(201, {
        success: true,
        coupon: created,
        message: "Coupon created successfully in PostgreSQL.",
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to create coupon."),
      });
    }
  }

  // Admin: GET /api/admin/coupons/:id/redemptions
  const couponRedemptionsMatch = pathname.match(/^\/api\/admin\/coupons\/([^/]+)\/redemptions$/);
  if (couponRedemptionsMatch && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const couponId = safeDecodeURIComponent(couponRedemptionsMatch[1]!);
      if (couponId === null) {
        return jsonResponse(400, { success: false, error: "Invalid coupon ID encoding." });
      }
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 50);

      const result = await couponRepo.listCouponRedemptions({ couponId, page, limit });
      return jsonResponse(200, { success: true, ...result });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError(
          "AdminModulesApi",
          err,
          "Failed to list redemptions for coupon.",
        ),
      });
    }
  }

  // Admin: POST /api/admin/coupons/:id/toggle-status
  const couponToggleMatch = pathname.match(/^\/api\/admin\/coupons\/([^/]+)\/toggle-status$/);
  if (couponToggleMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const couponId = safeDecodeURIComponent(couponToggleMatch[1]!);
      if (couponId === null) {
        return jsonResponse(400, { success: false, error: "Invalid coupon ID encoding." });
      }
      const body = await request.json().catch(() => ({}));
      const newStatus = body.status === "active" ? "active" : "inactive";
      const updated = await couponRepo.toggleCouponStatus(couponId, newStatus);
      if (!updated) {
        return jsonResponse(404, { success: false, error: "Coupon not found." });
      }

      await auditLogRepo
        .recordAuditLog({
          action: newStatus === "active" ? "COUPON_ACTIVATED" : "COUPON_DEACTIVATED",
          entityType: "COUPON",
          entityId: couponId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: { code: updated.code, newStatus },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        coupon: updated,
        message: `Coupon is now ${newStatus}.`,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to toggle status."),
      });
    }
  }

  // Admin: POST /api/admin/coupons/:id/extend-expiry
  const couponExtendMatch = pathname.match(/^\/api\/admin\/coupons\/([^/]+)\/extend-expiry$/);
  if (couponExtendMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const couponId = safeDecodeURIComponent(couponExtendMatch[1]!);
      if (couponId === null) {
        return jsonResponse(400, { success: false, error: "Invalid coupon ID encoding." });
      }
      const body = await request.json().catch(() => ({}));
      const updated = await couponRepo.extendCouponExpiry(couponId, body);
      if (!updated) {
        return jsonResponse(404, { success: false, error: "Coupon not found." });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "COUPON_EXPIRY_EXTENDED",
          entityType: "COUPON",
          entityId: couponId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: { code: updated.code, newValidUntil: updated.validUntil, body },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        coupon: updated,
        message: `Coupon ${updated.code} expiry extended successfully.`,
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to extend coupon expiry."),
      });
    }
  }

  // Admin: PUT / PATCH /api/admin/coupons/:id
  const adminCouponMatch = pathname.match(/^\/api\/admin\/coupons\/([^/]+)$/);
  if (adminCouponMatch && (request.method === "PUT" || request.method === "PATCH")) {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const couponId = safeDecodeURIComponent(adminCouponMatch[1]!);
      if (couponId === null) {
        return jsonResponse(400, { success: false, error: "Invalid coupon ID encoding." });
      }
      const body = await request.json();
      const updated = await couponRepo.updateCoupon(couponId, body);

      if (!updated) {
        return jsonResponse(404, { success: false, error: "Coupon not found." });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "COUPON_UPDATED",
          entityType: "COUPON",
          entityId: couponId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: { code: updated.code, updates: body },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        coupon: updated,
        message: "Coupon updated successfully.",
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to update coupon."),
      });
    }
  }

  // Admin: DELETE /api/admin/coupons/:id
  if (adminCouponMatch && request.method === "DELETE") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const couponId = safeDecodeURIComponent(adminCouponMatch[1]!);
      if (couponId === null) {
        return jsonResponse(400, { success: false, error: "Invalid coupon ID encoding." });
      }
      const deleted = await couponRepo.deleteCoupon(couponId);
      if (!deleted) {
        return jsonResponse(404, { success: false, error: "Coupon not found." });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "COUPON_DELETED",
          entityType: "COUPON",
          entityId: couponId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
        })
        .catch(() => {});

      return jsonResponse(200, { success: true, message: "Coupon deleted successfully." });
    } catch (err: any) {
      if (err?.code === "COUPON_HAS_REDEMPTIONS" || err?.code === "23503") {
        return jsonResponse(409, {
          success: false,
          code: "COUPON_HAS_REDEMPTIONS",
          error:
            "Cannot delete coupon because it has redemption or usage history. Disable it (status='disabled') instead.",
        });
      }
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to delete coupon."),
      });
    }
  }

  // =========================================================================
  // 2. COMMERCIAL RFQ & CUSTOM QUOTATION MANAGEMENT
  // =========================================================================

  // Admin-gated: POST /api/rfq or POST /api/quotes
  if ((pathname === "/api/rfq" || pathname === "/api/quotes") && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const body = await request.json().catch(() => ({}));
      if (auth.user) {
        body.customerId = auth.user.id;
        if (!body.email) body.email = auth.user.email;
        if (!body.contactPerson && !body.customerName)
          body.contactPerson = auth.user.fullName || auth.user.name;
        if (!body.phone) body.phone = auth.user.phone;
      }

      const created = await quoteRepo.createQuoteRequest(body);
      return jsonResponse(201, {
        success: true,
        rfqNumber: created.rfqNumber,
        quote: created,
        message:
          "Your quotation request has been registered in PostgreSQL. An engineer will review requirements.",
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to register quotation request."),
      });
    }
  }

  // Admin-gated: POST /api/rfq/upload-attachment (persisted via quoteRepo.saveRfqAttachment)
  if (pathname === "/api/rfq/upload-attachment" && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const body = await request.json().catch(() => ({}));
      const rawName = String(body.fileName || `attachment_${Date.now()}`).trim();
      const baseName =
        path
          .basename(rawName)
          .replace(/[^\w.\-() ]+/g, "_")
          .trim() || "attachment";
      const extRaw = path.extname(baseName).toLowerCase();
      const fileData = String(body.fileData || body.base64 || "").trim();

      if (!fileData) {
        return jsonResponse(400, { success: false, error: "Attachment file content is required." });
      }

      const b64Body = fileData.replace(/^data:[^;]+;base64,/, "");
      const buffer = Buffer.from(b64Body, "base64");
      if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
        return jsonResponse(400, {
          success: false,
          error: "File size must be between 1 byte and 5MB.",
        });
      }

      const isPdf = buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-";
      const isPng =
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47;
      const isJpg =
        buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      let resolvedMime = "";

      if (extRaw === ".pdf" && isPdf) resolvedMime = "application/pdf";
      else if (extRaw === ".png" && isPng) resolvedMime = "image/png";
      else if ((extRaw === ".jpg" || extRaw === ".jpeg") && isJpg) resolvedMime = "image/jpeg";
      else if (extRaw === ".dxf") {
        const sample = buffer.subarray(0, Math.min(buffer.length, 65536)).toString("utf8");
        if (!buffer.includes(0x00) && !/<(?:!doctype|html|script|svg)\b/i.test(sample)) {
          resolvedMime = "application/dxf";
        }
      }

      if (!resolvedMime) {
        return jsonResponse(400, {
          success: false,
          error:
            "Invalid file type or mismatched content. Allowed formats: PDF, PNG, JPG, DXF (max 5MB).",
        });
      }

      const id = `rfqatt_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const canonicalDataUrl = `data:${resolvedMime};base64,${buffer.toString("base64")}`;
      const saved = await quoteRepo.saveRfqAttachment({
        id,
        fileName: baseName,
        fileType: resolvedMime,
        fileSize: buffer.length,
        dataUrl: canonicalDataUrl,
      });

      return jsonResponse(200, {
        success: true,
        attachment: {
          id: saved.id,
          fileName: saved.fileName,
          fileType: saved.fileType,
          fileSize: saved.fileSize,
          fileUrl: `/api/admin/quotes/attachments/${saved.id}`,
        },
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to process attachment."),
      });
    }
  }

  // Admin-gated: GET /api/customer/quotes
  if (pathname === "/api/customer/quotes" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 50);

      const result = await quoteRepo.listQuotes({
        customerId: auth.user.id,
        customerEmail: auth.user.email,
        page,
        limit,
      });

      return jsonResponse(200, {
        success: true,
        count: result.quotes.length,
        total: result.total,
        quotes: result.quotes,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list customer quotes."),
      });
    }
  }

  // Admin-gated: POST /api/customer/quotes/:id/respond
  const customerQuoteRespondMatch = pathname.match(/^\/api\/customer\/quotes\/([^/]+)\/respond$/);
  if (customerQuoteRespondMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const quoteId = safeDecodeURIComponent(customerQuoteRespondMatch[1]!);
      if (quoteId === null) {
        return jsonResponse(400, { success: false, error: "Invalid quotation ID encoding." });
      }
      const body = await request.json().catch(() => ({}));
      const rawAction = String(body.action || "")
        .toUpperCase()
        .trim();
      const action = rawAction === "ACCEPTED" || rawAction === "ACCEPT" ? "ACCEPTED" : "REJECTED";
      const notes =
        body.notes || body.customerNotes
          ? String(body.notes || body.customerNotes).trim()
          : undefined;

      const res = await quoteRepo.respondToQuote(quoteId, action as any, notes, auth.user.email);
      if (!res.success) {
        return jsonResponse(400, {
          success: false,
          error: res.error || "Failed to update quotation response.",
        });
      }

      return jsonResponse(200, {
        success: true,
        quote: res.quote,
        message: `Quotation #${res.quote?.rfqNumber} has been ${action}.`,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to record quotation response."),
      });
    }
  }

  // Admin: GET /api/admin/quotes/metrics (Dashboard KPI Metrics)
  if (pathname === "/api/admin/quotes/metrics" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const metrics = await quoteRepo.getRfqDashboardMetrics();
      return jsonResponse(200, { success: true, metrics });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to load quote metrics."),
      });
    }
  }

  // Admin: GET /api/admin/quotes/attachments (List stored RFQ attachments)
  if (pathname === "/api/admin/quotes/attachments" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const limit = Number(url.searchParams.get("limit") || 50);
      const attachments = await quoteRepo.listRfqAttachments(limit);
      return jsonResponse(200, { success: true, attachments });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list RFQ attachments."),
      });
    }
  }

  // Admin: GET /api/admin/quotes/attachments/:id (Fetch or download stored RFQ attachment)
  const adminQuoteAttachmentMatch = pathname.match(/^\/api\/admin\/quotes\/attachments\/([^/]+)$/);
  if (adminQuoteAttachmentMatch && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const attachmentId = safeDecodeURIComponent(adminQuoteAttachmentMatch[1]!);
      if (attachmentId === null) {
        return jsonResponse(400, { success: false, error: "Invalid attachment ID encoding." });
      }
      const attachment = await quoteRepo.findRfqAttachmentById(attachmentId);
      if (!attachment) {
        return jsonResponse(404, { success: false, error: "RFQ attachment not found." });
      }

      if (url.searchParams.get("download") === "1" || url.searchParams.get("raw") === "1") {
        const loaded = await readRfqAttachmentBuffer({
          id: attachment.id,
          storagePath: attachment.storagePath,
          mimeType: attachment.fileType || "application/octet-stream",
          legacyDataUrl: attachment.dataUrl,
        });
        if (!loaded) {
          return jsonResponse(404, {
            success: false,
            error: "Stored attachment binary not found.",
          });
        }
        const mime = loaded.mimeType || attachment.fileType || "application/octet-stream";
        const safeName = String(attachment.fileName || attachment.id || "attachment")
          .replace(/[^a-zA-Z0-9._-]/g, "_")
          .slice(0, 120);
        const bytes = loaded.buffer;
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: {
            ...getCorsHeaders(request),
            "Content-Type": mime,
            "Content-Disposition": `attachment; filename="${safeName}"`,
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox",
            "Cache-Control": "private, no-store",
          },
        });
      }

      return jsonResponse(200, { success: true, attachment });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to load RFQ attachment."),
      });
    }
  }

  // Admin: GET /api/admin/quotes
  if (pathname === "/api/admin/quotes" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 50);

      const result = await quoteRepo.listQuotes({ search, status, page, limit });
      return jsonResponse(200, {
        success: true,
        count: result.quotes.length,
        total: result.total,
        quotes: result.quotes,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list quotes."),
      });
    }
  }

  // Admin: GET /api/admin/quotes/:id/history
  const adminQuoteHistoryMatch = pathname.match(/^\/api\/admin\/quotes\/([^/]+)\/history$/);
  if (adminQuoteHistoryMatch && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const quoteId = safeDecodeURIComponent(adminQuoteHistoryMatch[1]!);
      if (quoteId === null) {
        return jsonResponse(400, { success: false, error: "Invalid quotation ID encoding." });
      }
      const history = await quoteRepo.listQuotationHistory(quoteId);
      return jsonResponse(200, { success: true, history });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list quotation history."),
      });
    }
  }

  // Admin: GET /api/admin/quotes/:id
  const adminQuoteMatch = pathname.match(/^\/api\/admin\/quotes\/([^/]+)$/);
  if (adminQuoteMatch && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const quoteId = safeDecodeURIComponent(adminQuoteMatch[1]!);
      if (quoteId === null) {
        return jsonResponse(400, { success: false, error: "Invalid quotation ID encoding." });
      }
      const quote = await quoteRepo.findQuoteById(quoteId);
      if (!quote) return jsonResponse(404, { success: false, error: "Quote request not found." });
      return jsonResponse(200, { success: true, quote });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to get quote."),
      });
    }
  }

  // Admin: PUT / PATCH /api/admin/quotes/:id (Update Quote Pricing / Status)
  if (adminQuoteMatch && (request.method === "PUT" || request.method === "PATCH")) {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const quoteId = safeDecodeURIComponent(adminQuoteMatch[1]!);
      if (quoteId === null) {
        return jsonResponse(400, { success: false, error: "Invalid quotation ID encoding." });
      }
      const body = await request.json();
      const updated = await quoteRepo.updateQuote(quoteId, body, {
        id: auth.user.id,
        email: auth.user.email,
      });

      if (!updated) return jsonResponse(404, { success: false, error: "Quote request not found." });

      await auditLogRepo
        .recordAuditLog({
          action: "QUOTE_UPDATED",
          entityType: "QUOTE",
          entityId: quoteId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: {
            rfqNumber: updated.rfqNumber,
            status: updated.status,
            quotedPrice: updated.quotedPrice,
          },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        quote: updated,
        message: "Quotation updated successfully in PostgreSQL.",
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to update quotation."),
      });
    }
  }

  // Admin: POST /api/admin/quotes/:id/convert-to-order
  const adminQuoteConvertMatch = pathname.match(
    /^\/api\/admin\/quotes\/([^/]+)\/convert-to-order$/,
  );
  if (adminQuoteConvertMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const quoteId = safeDecodeURIComponent(adminQuoteConvertMatch[1]!);
      if (quoteId === null) {
        return jsonResponse(400, { success: false, error: "Invalid quotation ID encoding." });
      }
      const convertRes = await quoteRepo.convertQuoteToOrder(quoteId, {
        id: auth.user.id,
        email: auth.user.email,
      });

      if (!convertRes.success) {
        return jsonResponse(400, {
          success: false,
          error: convertRes.error || "Failed to convert quote.",
        });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "QUOTE_CONVERTED_TO_ORDER",
          entityType: "ORDER",
          entityId: convertRes.orderId!,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: { quoteId, orderNumber: convertRes.orderNumber },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        orderId: convertRes.orderId,
        orderNumber: convertRes.orderNumber,
        message: `Quotation successfully converted to customer order #${convertRes.orderNumber}.`,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to convert quote to order."),
      });
    }
  }

  // =========================================================================
  // 3. PRODUCT REVIEWS & RATINGS MANAGEMENT
  // =========================================================================

  // Admin-gated: GET /api/products/:id/reviews
  const productReviewsMatch = pathname.match(/^\/api\/products\/([^/]+)\/reviews$/);
  if (productReviewsMatch && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const productId = safeDecodeURIComponent(productReviewsMatch[1]!);
      if (productId === null) {
        return jsonResponse(400, { success: false, error: "Invalid product ID encoding." });
      }
      const summary = await reviewRepo.getProductReviewsSummary(productId);
      const list = await reviewRepo.listReviews({ productId, status: "APPROVED", limit: 20 });
      return jsonResponse(200, {
        success: true,
        summary,
        reviews: list.reviews,
        total: list.total,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to get product reviews."),
      });
    }
  }

  // Admin-gated: POST /api/products/:id/reviews
  if (productReviewsMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const productId = safeDecodeURIComponent(productReviewsMatch[1]!);
      if (productId === null) {
        return jsonResponse(400, { success: false, error: "Invalid product ID encoding." });
      }
      const body = await request.json();
      const review = await reviewRepo.createReview({
        productId,
        variantId: body.variantId,
        customerId: auth.user.id,
        customerName: auth.user.fullName || auth.user.name || "Customer",
        customerEmail: auth.user.email,
        rating: Number(body.rating || 5),
        title: body.title,
        comment: String(body.comment || ""),
        isVerifiedPurchase: true,
      });

      return jsonResponse(201, {
        success: true,
        review,
        message: "Thank you for reviewing! Your feedback has been recorded.",
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to submit review."),
      });
    }
  }

  // Admin: GET /api/admin/reviews
  if (pathname === "/api/admin/reviews" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const rating = url.searchParams.get("rating")
        ? Number(url.searchParams.get("rating"))
        : undefined;
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 50);

      const result = await reviewRepo.listReviews({ search, status, rating, page, limit });
      return jsonResponse(200, {
        success: true,
        count: result.reviews.length,
        total: result.total,
        reviews: result.reviews,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list reviews."),
      });
    }
  }

  // Admin: PATCH /api/admin/reviews/:id/moderate
  const adminReviewModerateMatch = pathname.match(/^\/api\/admin\/reviews\/([^/]+)\/moderate$/);
  if (adminReviewModerateMatch && (request.method === "POST" || request.method === "PATCH")) {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const reviewId = safeDecodeURIComponent(adminReviewModerateMatch[1]!);
      if (reviewId === null) {
        return jsonResponse(400, { success: false, error: "Invalid review ID encoding." });
      }
      const body = await request.json();
      const rawStatus = String(body.status || "APPROVED").toUpperCase();
      const allowedReviewStatuses = ["PENDING", "APPROVED", "REJECTED", "HIDDEN"] as const;
      type ReviewModStatus = (typeof allowedReviewStatuses)[number];
      if (!allowedReviewStatuses.includes(rawStatus as ReviewModStatus)) {
        return jsonResponse(400, {
          success: false,
          error: "Invalid review moderation status.",
        });
      }
      const status = rawStatus as ReviewModStatus;
      const notes = body.notes || body.adminNotes || "";

      const updated = await reviewRepo.moderateReview(reviewId, status, notes);
      if (!updated) return jsonResponse(404, { success: false, error: "Review not found." });

      await auditLogRepo
        .recordAuditLog({
          action: "REVIEW_MODERATED",
          entityType: "REVIEW",
          entityId: reviewId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: { status, notes },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        review: updated,
        message: `Review status updated to ${status}.`,
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to moderate review."),
      });
    }
  }

  // Admin: DELETE /api/admin/reviews/:id
  const adminReviewDeleteMatch = pathname.match(/^\/api\/admin\/reviews\/([^/]+)$/);
  if (adminReviewDeleteMatch && request.method === "DELETE") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const reviewId = safeDecodeURIComponent(adminReviewDeleteMatch[1]!);
      if (reviewId === null) {
        return jsonResponse(400, { success: false, error: "Invalid review ID encoding." });
      }
      const deleted = await reviewRepo.deleteReview(reviewId);
      if (!deleted) return jsonResponse(404, { success: false, error: "Review not found." });

      await auditLogRepo
        .recordAuditLog({
          action: "REVIEW_DELETED",
          entityType: "REVIEW",
          entityId: reviewId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
        })
        .catch(() => {});

      return jsonResponse(200, { success: true, message: "Review deleted successfully." });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to delete review."),
      });
    }
  }

  // =========================================================================
  // 4. NEWSLETTER SUBSCRIBERS MANAGEMENT
  // =========================================================================

  // Admin-gated: POST /api/newsletter/subscribe
  if (pathname === "/api/newsletter/subscribe" && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const body = await request.json();
      const email = String(body.email || "").trim();
      const clientIp = getClientIp(request);
      const subRes = await newsletterRepo.subscribeEmail(email, "STOREFRONT_FOOTER", clientIp);
      return jsonResponse(200, {
        success: true,
        message: subRes.isNew
          ? "Thank you for subscribing to HV VERTEX industrial engineering bulletins."
          : "Your subscription preference is active.",
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to subscribe."),
      });
    }
  }

  // Admin: GET /api/admin/newsletter/subscribers
  if (pathname === "/api/admin/newsletter/subscribers" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 50);

      const result = await newsletterRepo.listSubscribers({ search, status, page, limit });
      return jsonResponse(200, {
        success: true,
        count: result.subscribers.length,
        total: result.total,
        subscribers: result.subscribers,
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list subscribers."),
      });
    }
  }

  // Admin: POST /api/admin/newsletter/unsubscribe
  if (pathname === "/api/admin/newsletter/unsubscribe" && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const body = await request.json();
      const email = String(body.email || "").trim();
      const unsub = await newsletterRepo.unsubscribeEmail(email);
      return jsonResponse(200, {
        success: true,
        message: `Subscriber ${email} has been unsubscribed.`,
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to unsubscribe."),
      });
    }
  }

  // =========================================================================
  // 5. SHIPMENTS & COURIER LOGISTICS MANAGEMENT
  // =========================================================================

  // Admin: GET /api/admin/shipments
  if (pathname === "/api/admin/shipments" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const courier = url.searchParams.get("courier") || undefined;
      const page = Number(url.searchParams.get("page") || 1);
      const limit = Number(url.searchParams.get("limit") || 50);

      const result = await shipmentRepo.listShipments({ search, status, courier, page, limit });
      return jsonResponse(200, {
        success: true,
        count: result.shipments.length,
        total: result.total,
        shipments: result.shipments,
        carrierNotice:
          "External carrier integration (Shiprocket / Delhivery) is ready for credentials. Shipments operate with PostgreSQL tracking.",
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to list shipments."),
      });
    }
  }

  // Admin: POST /api/admin/shipments (Create / Dispatch Shipment)
  if (pathname === "/api/admin/shipments" && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const body = await request.json();
      const shipment = await shipmentRepo.createShipment(body);

      await auditLogRepo
        .recordAuditLog({
          action: "SHIPMENT_CREATED",
          entityType: "ORDER",
          entityId: shipment.orderId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: { courier: shipment.courierProvider, tracking: shipment.trackingNumber },
        })
        .catch(() => {});

      return jsonResponse(201, {
        success: true,
        shipment,
        message: `Shipment parcel manifested under tracking ${shipment.trackingNumber}.`,
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to create shipment."),
      });
    }
  }

  // Admin: PUT /api/admin/shipments/:id (Update Shipment Status)
  const adminShipmentMatch = pathname.match(/^\/api\/admin\/shipments\/([^/]+)$/);
  if (adminShipmentMatch && (request.method === "PUT" || request.method === "PATCH")) {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const shipmentId = safeDecodeURIComponent(adminShipmentMatch[1]!);
      if (shipmentId === null) {
        return jsonResponse(400, { success: false, error: "Invalid shipment ID encoding." });
      }
      const body = await request.json();
      const rawStatus = String(body.status || "").toUpperCase();
      const allowedShipmentStatuses = [
        "MANIFESTED",
        "PICKED_UP",
        "IN_TRANSIT",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
        "CANCELLED",
        "RTO",
      ] as const;
      type ShipmentStatus = (typeof allowedShipmentStatuses)[number];
      if (!allowedShipmentStatuses.includes(rawStatus as ShipmentStatus)) {
        return jsonResponse(400, {
          success: false,
          error: "Invalid shipment status.",
        });
      }
      const status = rawStatus as ShipmentStatus;
      const notes = body.notes;

      const updated = await shipmentRepo.updateShipmentStatus(shipmentId, status, notes);
      if (!updated) return jsonResponse(404, { success: false, error: "Shipment not found." });

      await auditLogRepo
        .recordAuditLog({
          action: "SHIPMENT_STATUS_UPDATED",
          entityType: "ORDER",
          entityId: updated.orderId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: { shipmentId, status, tracking: updated.trackingNumber },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        shipment: updated,
        message: `Shipment status updated to ${status}.`,
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to update shipment."),
      });
    }
  }

  // =========================================================================
  // 6. CENTRALIZED STORE SETTINGS MANAGEMENT
  // =========================================================================

  // Public: GET /api/store-info (exposes ONLY public social links)
  if (pathname === "/api/store-info" && request.method === "GET") {
    try {
      const storeInfo = await settingsRepo.getSetting<Record<string, any>>("store_info");
      const linkedinCheck = validateSocialUrl(storeInfo?.["linkedinUrl"], "linkedin");
      const instagramCheck = validateSocialUrl(storeInfo?.["instagramUrl"], "instagram");
      return jsonResponse(200, {
        success: true,
        linkedinUrl: linkedinCheck.valid ? linkedinCheck.value : "",
        instagramUrl: instagramCheck.valid ? instagramCheck.value : "",
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError(
          "AdminModulesApi",
          err,
          "Failed to retrieve store social links.",
        ),
      });
    }
  }

  // Admin: GET /api/admin/settings
  if (pathname === "/api/admin/settings" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const settings = await settingsRepo.getAllSettings();
      return jsonResponse(200, {
        success: true,
        settings,
        system: {
          nodeEnv: process.env["NODE_ENV"] || "development",
          databaseProvider: process.env["DATABASE_PROVIDER"] || "local",
          cashfreeEnv: (process.env["CASHFREE_ENV"] || "sandbox").toLowerCase(),
          emailProvider: (process.env["EMAIL_PROVIDER"] || "smtp").toLowerCase(),
        },
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to retrieve store settings."),
      });
    }
  }

  // Admin: PUT / PATCH /api/admin/settings
  if (
    pathname === "/api/admin/settings" &&
    (request.method === "PUT" || request.method === "PATCH")
  ) {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    try {
      const rawBody = await request.json();
      if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
        return jsonResponse(400, { success: false, error: "Invalid settings payload." });
      }
      const body: Record<string, any> = { ...(rawBody as Record<string, any>) };
      const disallowedKeys = Object.keys(body).filter(
        (k) =>
          k !== "linkedinUrl" && k !== "instagramUrl" && !settingsRepo.isAllowedStoreSettingKey(k),
      );
      if (disallowedKeys.length > 0) {
        return jsonResponse(400, {
          success: false,
          error: `Unsupported or forbidden setting key(s): ${disallowedKeys.join(", ")}`,
        });
      }

      const hasSocialInStoreInfo =
        body["store_info"] !== undefined &&
        body["store_info"] !== null &&
        typeof body["store_info"] === "object" &&
        !Array.isArray(body["store_info"]) &&
        ("linkedinUrl" in (body["store_info"] as Record<string, any>) ||
          "instagramUrl" in (body["store_info"] as Record<string, any>));
      const hasTopLevelSocial = "linkedinUrl" in body || "instagramUrl" in body;

      if (hasSocialInStoreInfo || hasTopLevelSocial) {
        if (
          body["store_info"] !== undefined &&
          (typeof body["store_info"] !== "object" ||
            body["store_info"] === null ||
            Array.isArray(body["store_info"]))
        ) {
          return jsonResponse(400, { success: false, error: "store_info must be a JSON object." });
        }

        const incomingStoreInfo = (body["store_info"] as Record<string, any> | undefined) || {};
        const hasLinkedin = "linkedinUrl" in incomingStoreInfo || "linkedinUrl" in body;
        const hasInstagram = "instagramUrl" in incomingStoreInfo || "instagramUrl" in body;
        const rawLinkedin =
          "linkedinUrl" in incomingStoreInfo
            ? incomingStoreInfo["linkedinUrl"]
            : body["linkedinUrl"];
        const rawInstagram =
          "instagramUrl" in incomingStoreInfo
            ? incomingStoreInfo["instagramUrl"]
            : body["instagramUrl"];

        const fieldErrors: Record<string, string> = {};
        let nextLinkedin: string | undefined;
        let nextInstagram: string | undefined;

        if (hasLinkedin) {
          const check = validateSocialUrl(rawLinkedin, "linkedin");
          if (!check.valid) {
            fieldErrors["linkedinUrl"] = check.error;
          } else {
            nextLinkedin = check.value;
          }
        }
        if (hasInstagram) {
          const check = validateSocialUrl(rawInstagram, "instagram");
          if (!check.valid) {
            fieldErrors["instagramUrl"] = check.error;
          } else {
            nextInstagram = check.value;
          }
        }

        if (Object.keys(fieldErrors).length > 0) {
          const firstError = Object.values(fieldErrors)[0] || "Invalid social media URL.";
          return jsonResponse(400, {
            success: false,
            error: firstError,
            fieldErrors,
          });
        }

        const existingStoreInfo =
          (await settingsRepo.getSetting<Record<string, any>>("store_info")) || {};
        body["store_info"] = {
          ...existingStoreInfo,
          ...incomingStoreInfo,
          ...(nextLinkedin !== undefined ? { linkedinUrl: nextLinkedin } : {}),
          ...(nextInstagram !== undefined ? { instagramUrl: nextInstagram } : {}),
        };
        delete body["linkedinUrl"];
        delete body["instagramUrl"];
      }

      const updated = await settingsRepo.updateMultipleSettings(body, auth.user.email);

      await auditLogRepo
        .recordAuditLog({
          action: "STORE_SETTINGS_UPDATED",
          entityType: "SYSTEM",
          entityId: "store_settings",
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          details: { updatedKeys: Object.keys(body) },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        settings: updated,
        message: "Store settings saved successfully in PostgreSQL.",
      });
    } catch (err: any) {
      return jsonResponse(400, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to save store settings."),
      });
    }
  }

  // =========================================================================
  // 7. CUSTOMER CONTACT MESSAGES (Shared Supabase contact_messages table)
  // =========================================================================

  // Admin: GET /api/admin/messages
  if (pathname === "/api/admin/messages" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
    const rawStatus = url.searchParams.get("status") || undefined;
    if (
      rawStatus &&
      rawStatus.toLowerCase() !== "all" &&
      !contactRepo.isValidContactStatus(rawStatus)
    ) {
      return jsonResponse(400, { success: false, error: "Invalid message status filter." });
    }

    const rawPage = parseInt(url.searchParams.get("page") || "1", 10);
    const rawLimit = parseInt(url.searchParams.get("limit") || "20", 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 20;

    try {
      const result = await contactRepo.listContactMessages({
        search,
        status: rawStatus,
        page,
        limit,
      });
      return jsonResponse(200, {
        success: true,
        count: result.messages.length,
        total: result.total,
        messages: result.messages,
        counts: result.counts,
        pagination: {
          page,
          limit,
          totalItems: result.total,
          totalPages: Math.max(1, Math.ceil(result.total / limit)),
        },
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to retrieve customer messages."),
      });
    }
  }

  // Admin: PATCH /api/admin/messages/:id
  const msgPatchMatch = pathname.match(/^\/api\/admin\/messages\/([^/]+)$/);
  if (msgPatchMatch && request.method === "PATCH") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    const decodedMessageId = safeDecodeURIComponent(msgPatchMatch[1] || "");
    if (decodedMessageId === null) {
      return jsonResponse(400, { success: false, error: "Invalid message ID encoding." });
    }
    const messageId = decodedMessageId.trim();
    if (!messageId) {
      return jsonResponse(400, { success: false, error: "Message ID is required." });
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse(400, { success: false, error: "Invalid update payload." });
    }

    const rawStatus = body.status;
    const rawReply = body.replyText !== undefined ? body.replyText : body.reply;
    const rawNotes = body.adminNotes;

    if (rawStatus === undefined && rawReply === undefined && rawNotes === undefined) {
      return jsonResponse(400, {
        success: false,
        error: "At least one update field (status, replyText, or adminNotes) is required.",
      });
    }

    let normalizedStatus: contactRepo.ContactMessageStatus | undefined;
    if (rawStatus !== undefined) {
      if (!contactRepo.isValidContactStatus(rawStatus)) {
        return jsonResponse(400, {
          success: false,
          error:
            "Invalid message status. Allowed values: NEW, READ, IN_REVIEW, REPLIED, RESOLVED, ARCHIVED.",
        });
      }
      normalizedStatus = rawStatus.trim().toUpperCase() as contactRepo.ContactMessageStatus;
    }

    let normalizedReply: string | undefined;
    if (rawReply !== undefined) {
      if (typeof rawReply !== "string" || !rawReply.trim()) {
        return jsonResponse(400, { success: false, error: "Reply text must not be empty." });
      }
      if (rawReply.trim().length > 5000) {
        return jsonResponse(400, {
          success: false,
          error: "Reply text must be 5000 characters or fewer.",
        });
      }
      normalizedReply = rawReply.trim();
      if (normalizedStatus === undefined) {
        normalizedStatus = "RESOLVED";
      }
    }

    let normalizedNotes: string | undefined;
    if (rawNotes !== undefined) {
      if (typeof rawNotes !== "string") {
        return jsonResponse(400, { success: false, error: "adminNotes must be a string." });
      }
      if (rawNotes.trim().length > 5000) {
        return jsonResponse(400, {
          success: false,
          error: "Admin notes must be 5000 characters or fewer.",
        });
      }
      normalizedNotes = rawNotes.trim();
    }

    try {
      const updated = await contactRepo.updateContactMessage(messageId, {
        status: normalizedStatus,
        adminNotes: normalizedNotes,
        replyText: normalizedReply,
      });

      if (!updated) {
        return jsonResponse(404, { success: false, error: "Customer message not found." });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "CONTACT_MESSAGE_UPDATED",
          entityType: "CONTACT_MESSAGE",
          entityId: messageId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: {
            status: updated.status,
            hasReply: Boolean(updated.reply),
          },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        message: normalizedReply
          ? "Reply saved and inquiry updated."
          : `Inquiry status updated to ${updated.status}.`,
        contactMessage: updated,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to update customer message."),
      });
    }
  }

  // Admin: DELETE /api/admin/messages/:id
  const msgDeleteMatch = pathname.match(/^\/api\/admin\/messages\/([^/]+)$/);
  if (msgDeleteMatch && request.method === "DELETE") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) return createAuthErrorResponse(auth, request);

    const decodedMessageId = safeDecodeURIComponent(msgDeleteMatch[1] || "");
    if (decodedMessageId === null) {
      return jsonResponse(400, { success: false, error: "Invalid message ID encoding." });
    }
    const messageId = decodedMessageId.trim();
    if (!messageId) {
      return jsonResponse(400, { success: false, error: "Message ID is required." });
    }

    try {
      const deleted = await contactRepo.deleteContactMessage(messageId);
      if (!deleted) {
        return jsonResponse(404, { success: false, error: "Customer message not found." });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "CONTACT_MESSAGE_DELETED",
          entityType: "CONTACT_MESSAGE",
          entityId: messageId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        message: "Customer message deleted successfully.",
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("AdminModulesApi", err, "Failed to delete customer message."),
      });
    }
  }

  return null;
}
