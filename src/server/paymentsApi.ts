import { randomUUID } from "node:crypto";
import {
  requireAdmin,
  createAuthErrorResponse,
  getCorsHeaders,
  logAndSanitizeError,
} from "./middleware/authMiddleware";
import * as orderRepo from "./db/repositories/orderRepository";
import * as paymentRepo from "./db/repositories/paymentRepository";
import * as refundRepo from "./db/repositories/refundRepository";
import * as claimsRepo from "./db/repositories/claimsRepository";
import * as auditLogRepo from "./db/repositories/auditLogRepository";
import * as userRepo from "./db/repositories/userRepository";
import { normalizeAdminPagination } from "./db";
import { createCashfreeRefund } from "./payments/cashfreeClient";
import { readClaimEvidenceBuffer } from "./storage/objectStorage";

async function resolveDbUserId(
  user?: { id?: string; email?: string } | null,
): Promise<string | null> {
  if (!user) return null;
  if (user.id) {
    try {
      const existing = await userRepo.findUserById(user.id);
      if (existing) return existing.id;
    } catch {}
  }
  if (user.email) {
    try {
      const byEmail = await userRepo.findUserByEmail(user.email);
      if (byEmail) return byEmail.id;
    } catch {}
  }
  return null;
}

function sanitizeClaimEvidenceList(evidence: claimsRepo.StoredClaimEvidence[] | undefined) {
  if (!Array.isArray(evidence)) return [];
  return evidence.map((ev) => ({
    id: ev.id,
    claimId: ev.claimId,
    originalName: ev.originalName,
    mimeType: ev.mimeType,
    fileSizeBytes: ev.fileSizeBytes,
    uploadedAt: ev.uploadedAt,
    hasStoredFile: Boolean(ev.filePath),
  }));
}

function sanitizeEnrichedClaim<T extends { evidence?: claimsRepo.StoredClaimEvidence[] }>(claim: T): T {
  return {
    ...claim,
    evidence: sanitizeClaimEvidenceList(claim.evidence),
  };
}

export async function handlePaymentsFetchApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  // Admin payment, refund, cancellation, damage claim, and replacement routes only
  if (
    !pathname.startsWith("/api/admin/payments") &&
    !pathname.startsWith("/api/admin/cancellation") &&
    !pathname.startsWith("/api/admin/claims/evidence/") &&
    !pathname.startsWith("/api/admin/damage-claims") &&
    !pathname.startsWith("/api/admin/replacements") &&
    !pathname.startsWith("/api/admin/refunds")
  ) {
    return null;
  }

  const jsonResponse = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        ...getCorsHeaders(request),
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  // =========================================================================
  // 8. ADMIN: LIST CANCELLATION REQUESTS
  // GET /api/admin/cancellation-requests
  // =========================================================================
  if (pathname === "/api/admin/cancellation-requests" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const status = url.searchParams.get("status") || undefined;
      const list = await claimsRepo.getAllCancellationRequests(status);
      return jsonResponse(200, { success: true, count: list.length, cancellationRequests: list });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to retrieve cancellation requests."),
      });
    }
  }

  // =========================================================================
  // 9. ADMIN: APPROVE CANCELLATION
  // POST /api/admin/cancellations/:id/approve
  // =========================================================================
  const approveCancelMatch = pathname.match(/^\/api\/admin\/cancellations\/([^/]+)\/approve$/);
  if (approveCancelMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const cancelId = decodeURIComponent(approveCancelMatch[1]!);
      const cancelReq = await claimsRepo.findCancellationById(cancelId);
      if (!cancelReq) {
        return jsonResponse(404, { success: false, error: "Cancellation request not found." });
      }

      const dbOrder = await orderRepo.findOrderById(cancelReq.orderId);
      const order = dbOrder?.order;

      const validAdminId = await resolveDbUserId(auth.user);

      await claimsRepo.updateCancellationStatus(cancelReq.id, {
        status: "APPROVED",
        reviewedBy: validAdminId,
        adminNotes: "Approved by administrator.",
      });

      if (order) {
        await orderRepo.updateOrderStatusInDb(order.id, {
          orderStatus: "CANCELLED",
          adminNotes: `Cancellation request approved by admin ${auth.user.email}.`,
        });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "CANCELLATION_APPROVED_BY_ADMIN",
          entityType: "CANCELLATION_REQUEST",
          entityId: cancelReq.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: { orderId: cancelReq.orderId },
        })
        .catch(() => { });

      return jsonResponse(200, { success: true, message: "Cancellation approved." });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to approve cancellation request."),
      });
    }
  }

  // =========================================================================
  // 10. ADMIN: REJECT CANCELLATION
  // POST /api/admin/cancellations/:id/reject
  // =========================================================================
  const rejectCancelMatch = pathname.match(/^\/api\/admin\/cancellations\/([^/]+)\/reject$/);
  if (rejectCancelMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const cancelId = decodeURIComponent(rejectCancelMatch[1]!);
      const body = await request.json().catch(() => ({}));
      const adminNotes = String(body.notes || body.reason || "Rejected by administrator").trim();

      const cancelReq = await claimsRepo.findCancellationById(cancelId);
      if (!cancelReq) {
        return jsonResponse(404, { success: false, error: "Cancellation request not found." });
      }

      const validAdminId = await resolveDbUserId(auth.user);

      await claimsRepo.updateCancellationStatus(cancelReq.id, {
        status: "REJECTED",
        reviewedBy: validAdminId,
        adminNotes,
      });

      await auditLogRepo
        .recordAuditLog({
          action: "CANCELLATION_REJECTED_BY_ADMIN",
          entityType: "CANCELLATION_REQUEST",
          entityId: cancelReq.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: { notes: adminNotes },
        })
        .catch(() => { });

      return jsonResponse(200, { success: true, message: "Cancellation request rejected." });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to reject cancellation request."),
      });
    }
  }

  // =========================================================================
  // 11. ADMIN: LIST DAMAGE CLAIMS & REPLACEMENTS WORKFLOW
  // GET /api/admin/damage-claims
  // GET /api/admin/replacements
  // =========================================================================
  if (
    (pathname === "/api/admin/damage-claims" || pathname === "/api/admin/replacements") &&
    request.method === "GET"
  ) {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    const isReplacementsRoute = pathname === "/api/admin/replacements";
    const rawStatus = url.searchParams.get("status") || undefined;
    if (rawStatus && rawStatus.toLowerCase() !== "all") {
      const valid = isReplacementsRoute
        ? claimsRepo.isValidDamageClaimStatus(rawStatus) ||
          claimsRepo.isValidReplacementStatus(rawStatus)
        : claimsRepo.isValidDamageClaimStatus(rawStatus);
      if (!valid) {
        return jsonResponse(400, {
          success: false,
          error: "Invalid claim or replacement status filter.",
        });
      }
    }

    try {
      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const { page, limit } = normalizeAdminPagination({
        page: url.searchParams.get("page"),
        limit: url.searchParams.get("limit"),
      });

      const result = await claimsRepo.listEnrichedDamageClaims({
        search,
        status: rawStatus,
        page,
        limit,
      });

      const sanitized = result.claims.map((claim) => sanitizeEnrichedClaim(claim));
      const pagination = {
        page,
        limit,
        totalItems: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / limit)),
      };

      if (isReplacementsRoute) {
        return jsonResponse(200, {
          success: true,
          count: sanitized.length,
          total: result.total,
          counts: result.counts,
          replacements: sanitized,
          pagination,
        });
      }

      return jsonResponse(200, {
        success: true,
        count: sanitized.length,
        total: result.total,
        counts: result.counts,
        damageClaims: sanitized,
        pagination,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError(
          "PaymentsApi",
          err,
          isReplacementsRoute
            ? "Failed to list replacement requests."
            : "Failed to list damage claims.",
        ),
      });
    }
  }

  // =========================================================================
  // 11b. ADMIN: UPDATE DAMAGE CLAIM STATUS / NOTES
  // PATCH /api/admin/damage-claims/:id
  // =========================================================================
  const patchClaimMatch = pathname.match(/^\/api\/admin\/damage-claims\/([^/]+)$/);
  if (patchClaimMatch && request.method === "PATCH") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    const claimId = decodeURIComponent(patchClaimMatch[1] || "").trim();
    if (!claimId) {
      return jsonResponse(400, { success: false, error: "Damage claim ID is required." });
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
    const rawResolutionType = body.resolutionType;
    const rawNotes = body.adminNotes !== undefined ? body.adminNotes : body.notes;

    if (rawStatus === undefined && rawResolutionType === undefined && rawNotes === undefined) {
      return jsonResponse(400, {
        success: false,
        error: "At least one update field (status, resolutionType, or adminNotes) is required.",
      });
    }

    let normalizedStatus: claimsRepo.DamageClaimStatus | undefined;
    if (rawStatus !== undefined) {
      if (!claimsRepo.isValidDamageClaimStatus(rawStatus)) {
        return jsonResponse(400, {
          success: false,
          error:
            "Invalid claim status. Allowed values: PENDING, APPROVED, REJECTED, REPLACED, REFUNDED.",
        });
      }
      normalizedStatus = rawStatus.trim().toUpperCase() as claimsRepo.DamageClaimStatus;
    }

    let normalizedResolution: claimsRepo.DamageClaimResolutionType | undefined;
    if (rawResolutionType !== undefined && rawResolutionType !== null && rawResolutionType !== "") {
      if (!claimsRepo.isValidResolutionType(rawResolutionType)) {
        return jsonResponse(400, {
          success: false,
          error:
            "Invalid resolutionType. Allowed values: REPLACEMENT, REFUND_EXCEPTION, REJECTED.",
        });
      }
      normalizedResolution = rawResolutionType
        .trim()
        .toUpperCase() as claimsRepo.DamageClaimResolutionType;
    }

    let normalizedNotes: string | undefined;
    if (rawNotes !== undefined) {
      if (typeof rawNotes !== "string") {
        return jsonResponse(400, { success: false, error: "adminNotes must be a string." });
      }
      if (rawNotes.trim().length > 2000) {
        return jsonResponse(400, {
          success: false,
          error: "Administrative notes must be 2000 characters or fewer.",
        });
      }
      normalizedNotes = rawNotes.trim();
    }

    try {
      const claim = await claimsRepo.findDamageClaimById(claimId);
      if (!claim) {
        return jsonResponse(404, { success: false, error: "Damage claim not found." });
      }

      const nextStatus = normalizedStatus ?? claim.status;
      if (claim.status === "REFUNDED" && nextStatus !== "REFUNDED") {
        return jsonResponse(409, {
          success: false,
          error: "Damage claim has already been settled with a refund exception.",
        });
      }

      const nextResolution =
        normalizedResolution ??
        (nextStatus === "APPROVED" || nextStatus === "REPLACED"
          ? "REPLACEMENT"
          : nextStatus === "REJECTED"
            ? "REJECTED"
            : claim.resolutionType ?? undefined);

      const validAdminId = await resolveDbUserId(auth.user);

      let replacement: claimsRepo.StoredReplacement | null = null;
      if (nextStatus === "APPROVED") {
        const existingReplacement = await claimsRepo.findReplacementByClaimId(claim.id);
        if (existingReplacement) {
          replacement = existingReplacement;
        } else {
          replacement = await claimsRepo.createReplacement({
            id: `rep_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
            claimId: claim.id,
            orderId: claim.orderId,
            orderItemId: claim.orderItemId,
            customerId: claim.customerId,
            quantity: claim.quantity,
            adminNotes: normalizedNotes || "Replacement approved for warehouse dispatch.",
          });
        }
      } else {
        replacement = await claimsRepo.findReplacementByClaimId(claim.id);
      }

      const updatedClaim = await claimsRepo.updateDamageClaimStatus(claim.id, {
        status: nextStatus,
        resolutionType: nextResolution ?? null,
        adminNotes: normalizedNotes !== undefined ? normalizedNotes : claim.adminNotes ?? null,
        reviewedBy: validAdminId,
      });

      const enrichedClaim =
        (await claimsRepo.findEnrichedDamageClaimById(claim.id)) || updatedClaim;

      await auditLogRepo
        .recordAuditLog({
          action: "DAMAGE_CLAIM_UPDATED",
          entityType: "DAMAGE_CLAIM",
          entityId: claim.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: {
            status: nextStatus,
            resolutionType: nextResolution ?? null,
            replacementId: replacement?.id || null,
          },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        message: `Damage claim ${claim.id} updated to ${nextStatus}.`,
        claim: enrichedClaim ? sanitizeEnrichedClaim(enrichedClaim) : updatedClaim,
        replacement,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to update damage claim."),
      });
    }
  }

  // =========================================================================
  // 12. ADMIN: APPROVE DAMAGE CLAIM (RULE 2: REPLACEMENT IS DEFAULT)
  // POST /api/admin/damage-claims/:id/approve
  // =========================================================================
  const approveClaimMatch = pathname.match(/^\/api\/admin\/damage-claims\/([^/]+)\/approve$/);
  if (approveClaimMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const claimId = decodeURIComponent(approveClaimMatch[1]!);
      const body = await request.json().catch(() => ({}));
      const resolutionType = (body.resolutionType || "REPLACEMENT").toUpperCase();
      const adminNotes = String(body.notes || "").trim();
      const validAdminId = await resolveDbUserId(auth.user);

      const claim = await claimsRepo.findDamageClaimById(claimId);
      if (!claim) {
        return jsonResponse(404, { success: false, error: "Damage claim not found." });
      }

      // RULE 2: Replacement is default resolution
      if (resolutionType === "REPLACEMENT") {
        const existingRep = await claimsRepo.findReplacementByClaimId(claim.id);
        const replacement =
          existingRep ||
          (await claimsRepo.createReplacement({
            id: `rep_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
            claimId: claim.id,
            orderId: claim.orderId,
            orderItemId: claim.orderItemId,
            customerId: claim.customerId,
            quantity: claim.quantity,
            adminNotes: adminNotes || "Replacement approved for damaged item.",
          }));

        await claimsRepo.updateDamageClaimStatus(claim.id, {
          status: "APPROVED",
          resolutionType: "REPLACEMENT",
          adminNotes,
          reviewedBy: validAdminId,
        });

        await auditLogRepo
          .recordAuditLog({
            action: "DAMAGE_CLAIM_APPROVED_REPLACEMENT",
            entityType: "DAMAGE_CLAIM",
            entityId: claim.id,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: { replacementId: replacement.id },
          })
          .catch(() => { });

        return jsonResponse(200, {
          success: true,
          resolutionType: "REPLACEMENT",
          message: "Damage claim approved. Replacement request created for warehouse dispatch.",
          replacement,
        });
      }

      // RULE 2 EXCEPTION: If replacement is unavailable or admin approves refund exception
      if (resolutionType === "REFUND_EXCEPTION") {
        const dbOrder = await orderRepo.findOrderById(claim.orderId);
        const order = dbOrder?.order;
        if (!order) {
          return jsonResponse(404, { success: false, error: "Order not found." });
        }

        // Check remaining refundable balance
        const totalPaid = await paymentRepo.getTotalPaidAmountForOrder(order.id);
        const totalRefunded = await refundRepo.getTotalRefundedAmountForOrder(order.id);
        const remainingBalance = Math.max(0, totalPaid - totalRefunded);

        const targetItem = (order.items || []).find((it) => it.id === claim.orderItemId);
        const itemUnitPrice = Number(targetItem?.unitPrice || targetItem?.price || 0);
        const hasExplicitRefundAmount =
          body.refundAmount !== undefined &&
          body.refundAmount !== null &&
          String(body.refundAmount).trim() !== "";
        const refundAmount = hasExplicitRefundAmount
          ? Number(body.refundAmount)
          : Number(itemUnitPrice * claim.quantity || remainingBalance);

        if (!Number.isFinite(refundAmount) || refundAmount <= 0 || refundAmount > remainingBalance) {
          return jsonResponse(400, {
            success: false,
            error: `Refund amount must be a valid positive number up to the remaining refundable balance (₹${remainingBalance}).`,
          });
        }

        // Deterministic idempotency key for claim exception; cf_refund_id is populated only by Cashfree
        const idempotencyKey = `ref_claim_${claim.id}`;

        // Check if refund already exists for this claim (idempotency check against repeated API requests)
        const existingRefund = await refundRepo.findRefundByIdempotencyKey(idempotencyKey);
        let refundRecord: refundRepo.StoredRefundRecord | null = existingRefund;

        if (!existingRefund) {
          refundRecord = await refundRepo.createRefundRecord({
            id: `rfnd_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
            orderId: order.id,
            cfRefundId: null,
            amount: refundAmount,
            currency: "INR",
            reason: `Damage claim refund exception: ${adminNotes || "Replacement unavailable"}`,
            status: "PENDING",
            gatewayResponse: { idempotencyKey },
            initiatedBy: validAdminId,
            initiatedByRole: auth.user.role,
          });

          const payMethodUpper = (order.paymentMethod || "").toUpperCase();
          if (payMethodUpper === "CASHFREE" || payMethodUpper === "UPI_QR") {
            const paymentRecord = await paymentRepo.getSuccessfulPaymentForOrder(order.id);
            const gatewayOrderId = paymentRecord?.cfOrderId || order.id;
            const cfRes = await createCashfreeRefund({
              orderId: gatewayOrderId,
              refundId: idempotencyKey,
              refundAmount,
              refundNote: `Damage claim refund exception (${claim.id})`,
            });

            if (!cfRes.success || !cfRes.data) {
              await refundRepo.updateRefundStatus(refundRecord.id, {
                status: "FAILED",
                gatewayResponse: {
                  idempotencyKey,
                  error: cfRes.error || "Gateway refund request failed",
                },
              });
              return jsonResponse(502, {
                success: false,
                error: cfRes.error || "Cashfree refund failed. Claim was not marked refunded.",
                refund: { ...refundRecord, status: "FAILED" },
              });
            }

            await refundRepo.updateRefundStatus(refundRecord.id, {
              status: cfRes.data.refundStatus,
              cfRefundId: cfRes.data.cfRefundId || null,
              gatewayReference: cfRes.data.refundArn || null,
              gatewayResponse: {
                ...(cfRes.data.rawResponse || {}),
                idempotencyKey,
              },
            });
          } else {
            // COD refund exception recorded for offline merchant settlement
            await refundRepo.updateRefundStatus(refundRecord.id, {
              status: "SUCCESS",
              gatewayReference: `OFFLINE-COD-CLAIM-${Date.now()}`,
              gatewayResponse: { idempotencyKey },
            });
          }
        }

        await claimsRepo.updateDamageClaimStatus(claim.id, {
          status: "REFUNDED",
          resolutionType: "REFUND_EXCEPTION",
          adminNotes: `Refund exception approved (₹${refundAmount}): ${adminNotes}`,
          reviewedBy: validAdminId,
        });

        await auditLogRepo
          .recordAuditLog({
            action: "DAMAGE_CLAIM_APPROVED_REFUND_EXCEPTION",
            entityType: "DAMAGE_CLAIM",
            entityId: claim.id,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: { refundAmount, refundId: refundRecord?.id || null },
          })
          .catch(() => { });

        return jsonResponse(200, {
          success: true,
          resolutionType: "REFUND_EXCEPTION",
          message: `Refund exception approved. ₹${refundAmount} recorded.`,
          refund: refundRecord || null,
        });
      }

      return jsonResponse(400, {
        success: false,
        error: `Invalid resolutionType: ${resolutionType}`,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to approve damage claim."),
      });
    }
  }

  // =========================================================================
  // 13. ADMIN: REJECT DAMAGE CLAIM
  // POST /api/admin/damage-claims/:id/reject
  // =========================================================================
  const rejectClaimMatch = pathname.match(/^\/api\/admin\/damage-claims\/([^/]+)\/reject$/);
  if (rejectClaimMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const claimId = decodeURIComponent(rejectClaimMatch[1]!);
      const body = await request.json().catch(() => ({}));
      const adminNotes = String(
        body.notes || body.reason || "Rejected by administrator upon inspection",
      ).trim();
      const validAdminId = await resolveDbUserId(auth.user);

      const claim = await claimsRepo.findDamageClaimById(claimId);
      if (!claim) {
        return jsonResponse(404, { success: false, error: "Damage claim not found." });
      }

      await claimsRepo.updateDamageClaimStatus(claim.id, {
        status: "REJECTED",
        resolutionType: "REJECTED",
        adminNotes,
        reviewedBy: validAdminId,
      });

      await auditLogRepo
        .recordAuditLog({
          action: "DAMAGE_CLAIM_REJECTED",
          entityType: "DAMAGE_CLAIM",
          entityId: claim.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: { notes: adminNotes },
        })
        .catch(() => { });

      return jsonResponse(200, { success: true, message: "Damage claim rejected." });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to reject damage claim."),
      });
    }
  }

  // =========================================================================
  // 14. ADMIN: DISPATCH REPLACEMENT
  // POST /api/admin/replacements/:id/dispatch
  // =========================================================================
  const dispatchMatch = pathname.match(/^\/api\/admin\/replacements\/([^/]+)\/dispatch$/);
  if (dispatchMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    const replacementId = decodeURIComponent(dispatchMatch[1] || "").trim();
    if (!replacementId) {
      return jsonResponse(400, { success: false, error: "Replacement ID is required." });
    }

    let body: any = {};
    try {
      const rawText = await request.text();
      if (rawText.trim()) {
        body = JSON.parse(rawText);
      }
    } catch {
      return jsonResponse(400, { success: false, error: "Invalid JSON payload." });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse(400, { success: false, error: "Invalid dispatch payload." });
    }

    const carrier = typeof body.carrier === "string" ? body.carrier.trim() : "";
    const trackingNumber =
      typeof body.trackingNumber === "string" ? body.trackingNumber.trim() : "";
    const rawNotes = body.notes !== undefined ? body.notes : body.adminNotes;
    const adminNotes = typeof rawNotes === "string" ? rawNotes.trim() : "";

    if (!carrier || carrier.length < 2 || carrier.length > 100) {
      return jsonResponse(400, {
        success: false,
        error: "A valid courier carrier name (2-100 characters) is required.",
      });
    }
    if (!trackingNumber || trackingNumber.length < 3 || trackingNumber.length > 100) {
      return jsonResponse(400, {
        success: false,
        error: "A valid tracking / AWB number (3-100 characters) is required.",
      });
    }
    if (adminNotes.length > 2000) {
      return jsonResponse(400, {
        success: false,
        error: "Dispatch notes must be 2000 characters or fewer.",
      });
    }

    try {
      const replacement = await claimsRepo.findReplacementById(replacementId);
      if (!replacement) {
        return jsonResponse(404, { success: false, error: "Replacement record not found." });
      }
      if (replacement.status === "CANCELLED") {
        return jsonResponse(409, {
          success: false,
          error: "Cannot dispatch a cancelled replacement.",
        });
      }
      if (replacement.status === "DELIVERED") {
        return jsonResponse(409, {
          success: false,
          error: "Replacement package has already been delivered.",
        });
      }

      const validAdminId = await resolveDbUserId(auth.user);
      const dispatchNote =
        adminNotes || `Replacement dispatched via ${carrier} (AWB: ${trackingNumber})`;

      const updated = await claimsRepo.updateReplacementStatus(replacement.id, {
        status: "DISPATCHED",
        carrier,
        trackingNumber,
        adminNotes: dispatchNote,
        dispatchedAt: new Date().toISOString(),
      });

      await claimsRepo.updateDamageClaimStatus(replacement.claimId, {
        status: "REPLACED",
        resolutionType: "REPLACEMENT",
        adminNotes: dispatchNote,
        reviewedBy: validAdminId,
      });

      await auditLogRepo
        .recordAuditLog({
          action: "REPLACEMENT_DISPATCHED",
          entityType: "REPLACEMENT",
          entityId: replacement.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: { claimId: replacement.claimId, carrier, trackingNumber },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        message: "Replacement package dispatched.",
        replacement: updated,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to dispatch replacement."),
      });
    }
  }

  // =========================================================================
  // 15. ADMIN: APPROVE STANDALONE REFUND
  // POST /api/admin/refunds/:id/approve
  // =========================================================================
  const approveRefundMatch = pathname.match(/^\/api\/admin\/refunds\/([^/]+)\/approve$/);
  if (approveRefundMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const refundId = decodeURIComponent(approveRefundMatch[1]!);
      const refund = await refundRepo.findRefundById(refundId);
      if (!refund) {
        return jsonResponse(404, { success: false, error: "Refund record not found." });
      }

      if (refund.status === "SUCCESS") {
        return jsonResponse(409, { success: false, error: "Refund is already completed." });
      }

      if (!Number.isFinite(Number(refund.amount)) || Number(refund.amount) <= 0) {
        return jsonResponse(400, { success: false, error: "Refund amount must be greater than zero." });
      }

      const paymentRecord = await paymentRepo.getSuccessfulPaymentForOrder(refund.orderId);
      const gatewayOrderId = paymentRecord?.cfOrderId || refund.orderId;

      const idempotencyKey =
        (typeof refund.gatewayResponse?.["idempotencyKey"] === "string" &&
          refund.gatewayResponse["idempotencyKey"].trim()) ||
        `ref_${refund.id}`;

      const cfRes = await createCashfreeRefund({
        orderId: gatewayOrderId,
        refundId: idempotencyKey,
        refundAmount: refund.amount,
        refundNote: refund.reason,
      });

      if (!cfRes.success || !cfRes.data) {
        const failed = await refundRepo.updateRefundStatus(refund.id, {
          status: "FAILED",
          gatewayResponse: {
            idempotencyKey,
            error: cfRes.error || "Cashfree refund failed",
          },
        });
        return jsonResponse(502, {
          success: false,
          error: cfRes.error || "Cashfree refund gateway error.",
          refund: failed,
        });
      }

      const finalStatus =
        cfRes.data.refundStatus === "SUCCESS" ? "SUCCESS" : "PENDING";
      const updated = await refundRepo.updateRefundStatus(refund.id, {
        status: finalStatus,
        cfRefundId: (cfRes.data.cfRefundId || refund.cfRefundId) ?? null,
        gatewayReference: cfRes.data.refundArn || null,
        gatewayResponse: {
          ...(cfRes.data.rawResponse || {}),
          idempotencyKey,
        },
      });

      await auditLogRepo
        .recordAuditLog({
          action: "REFUND_APPROVED_BY_ADMIN",
          entityType: "REFUND",
          entityId: refund.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: { orderId: refund.orderId, amount: refund.amount, status: finalStatus },
        })
        .catch(() => { });

      return jsonResponse(200, {
        success: true,
        message: "Refund submitted to Cashfree.",
        refund: updated,
      });
    } catch (err: unknown) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to approve refund."),
      });
    }
  }

  // =========================================================================
  // 16. ADMIN: LIST ALL PAYMENTS & TRANSACTIONS
  // GET /api/admin/payments
  // =========================================================================
  if (pathname === "/api/admin/payments" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const search = url.searchParams.get("search") || url.searchParams.get("q") || undefined;
      const paymentStatus =
        url.searchParams.get("paymentStatus") || url.searchParams.get("status") || undefined;
      const paymentMethod =
        url.searchParams.get("paymentMethod") || url.searchParams.get("method") || undefined;
      const environment =
        url.searchParams.get("environment") || url.searchParams.get("env") || undefined;
      const dateRange = url.searchParams.get("dateRange") || undefined;
      const { page, limit } = normalizeAdminPagination({
        page: url.searchParams.get("page"),
        limit: url.searchParams.get("limit"),
      });

      const result = await paymentRepo.listAdminPayments({
        search,
        paymentStatus,
        paymentMethod,
        environment,
        dateRange,
        page,
        limit,
      });

      return jsonResponse(200, result);
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to list payment transactions."),
      });
    }
  }

  // =========================================================================
  // 17. ADMIN: GET PAYMENT TRANSACTION DETAIL
  // GET /api/admin/payments/:id
  // =========================================================================
  const adminPaymentDetailMatch = pathname.match(/^\/api\/admin\/payments\/([^/]+)$/);
  if (adminPaymentDetailMatch && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const paymentId = decodeURIComponent(adminPaymentDetailMatch[1]!);
      const detail = await paymentRepo.getAdminPaymentDetail(paymentId);
      if (!detail) {
        return jsonResponse(404, { success: false, error: "Payment transaction not found." });
      }

      return jsonResponse(200, { success: true, payment: detail });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to retrieve payment details."),
      });
    }
  }

  // =========================================================================
  // 18. ADMIN: RECONCILE PAYMENT TRANSACTION
  // POST /api/admin/payments/:id/reconcile
  // =========================================================================
  const adminPaymentReconcileMatch = pathname.match(/^\/api\/admin\/payments\/([^/]+)\/reconcile$/);
  if (adminPaymentReconcileMatch && request.method === "POST") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    try {
      const paymentId = decodeURIComponent(adminPaymentReconcileMatch[1]!);
      const body = await request.json().catch(() => ({}));
      const action = String(body.action || "VERIFY_OFFLINE_SETTLEMENT");
      const notes = String(body.notes || "").trim();
      const settlementRef = String(
        body.settlementRef || body.settlementReference || body.reference || "",
      ).trim();

      const detail = await paymentRepo.getAdminPaymentDetail(paymentId);
      if (!detail) {
        return jsonResponse(404, { success: false, error: "Payment transaction not found." });
      }

      let newStatus: "PAID" | "FAILED" | "PENDING";
      if (action === "VERIFY_OFFLINE_SETTLEMENT") {
        newStatus = "PAID";
      } else if (action === "FLAG_UNRESOLVED") {
        newStatus = "FAILED";
      } else if (action === "RESET_PENDING") {
        newStatus = "PENDING";
      } else if (action === "RETRY_RECONCILIATION") {
        newStatus = detail.paymentStatus === "PAID" ? "PAID" : "PENDING";
      } else {
        return jsonResponse(400, {
          success: false,
          error: `Unsupported reconciliation action: ${action}`,
        });
      }

      const effectiveRef = settlementRef || detail.transactionRef || detail.paymentId;
      const isSyntheticId = detail.id.startsWith("pay-") || paymentId.startsWith("pay-");

      // Update payment record in PostgreSQL (upsert a real payments row for synthetic pay-* ids)
      if (isSyntheticId) {
        await paymentRepo.upsertPaymentForReconcile({
          id: detail.id,
          orderId: detail.orderId,
          customerId:
            detail.customer?.id && detail.customer.id !== "GUEST" ? detail.customer.id : null,
          method: detail.paymentMethod || "COD",
          amount: Number(detail.amount) || 0,
          status: newStatus,
          transactionRef: effectiveRef,
          currency: detail.currency || "INR",
          gatewayName:
            (detail.paymentMethod || "").toUpperCase() === "COD" ? "OFFLINE_COD" : "CASHFREE",
          environment: detail.environment || "sandbox",
          errorDetails: notes ? `Reconciliation Note: ${notes}` : null,
        });
      } else {
        await paymentRepo.updatePaymentStatus(detail.id, {
          status: newStatus,
          transactionRef: effectiveRef,
          errorDetails: notes ? `Reconciliation Note: ${notes}` : null,
        });
      }

      // Update linked order payment status
      if (detail.orderId) {
        await orderRepo.updateOrderStatusInDb(detail.orderId, {
          paymentStatus: newStatus,
          transactionReference: effectiveRef,
        });
      }

      // Record immutable administrative audit log
      await auditLogRepo
        .recordAuditLog({
          action: "PAYMENT_RECONCILED",
          entityType: "ORDER",
          entityId: detail.orderId,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: {
            paymentId: detail.id,
            action,
            notes,
            settlementRef: effectiveRef,
            previousStatus: detail.paymentStatus,
            newStatus,
          },
        })
        .catch(() => { });

      return jsonResponse(200, {
        success: true,
        message: "Payment reconciliation saved successfully.",
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to reconcile payment transaction."),
      });
    }
  }

  // =========================================================================
  // 14. ADMIN CLAIM EVIDENCE RETRIEVAL
  // GET /api/admin/claims/evidence/:id
  // =========================================================================
  const adminEvidenceMatch = pathname.match(/^\/api\/admin\/claims\/evidence\/([^/]+)$/);
  if (adminEvidenceMatch && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }
    const evidenceId = decodeURIComponent(adminEvidenceMatch[1]!);
    try {
      const ev = await claimsRepo.findEvidenceById(evidenceId);
      if (!ev) {
        return jsonResponse(404, { success: false, error: "Evidence file not found." });
      }
      const payload = await readClaimEvidenceBuffer({
        id: ev.id,
        filePath: ev.filePath,
        mimeType: ev.mimeType,
      });
      if (!payload) {
        return jsonResponse(404, { success: false, error: "Evidence binary unavailable." });
      }
      const safeName = (ev.originalName || "evidence").replace(/[^a-zA-Z0-9._-]/g, "_");
      return new Response(new Uint8Array(payload.buffer), {
        status: 200,
        headers: {
          ...getCorsHeaders(request),
          "Content-Type": payload.mimeType,
          "Content-Disposition": `inline; filename="${safeName}"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    } catch (err: any) {
      return jsonResponse(500, {
        success: false,
        error: logAndSanitizeError("PaymentsApi", err, "Failed to retrieve claim evidence."),
      });
    }
  }

  return null;
}
