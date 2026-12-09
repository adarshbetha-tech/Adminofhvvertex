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

export async function handlePaymentsFetchApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  // Admin payment, refund, cancellation, damage claim, and replacement routes only
  if (
    !pathname.startsWith("/api/admin/payments") &&
    !pathname.startsWith("/api/admin/cancellation") &&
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

    const status = url.searchParams.get("status") || undefined;
    const list = await claimsRepo.getAllCancellationRequests(status);
    return jsonResponse(200, { success: true, count: list.length, cancellationRequests: list });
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
  }

  // =========================================================================
  // 11. ADMIN: LIST DAMAGE CLAIMS
  // GET /api/admin/damage-claims
  // =========================================================================
  if (pathname === "/api/admin/damage-claims" && request.method === "GET") {
    const auth = await requireAdmin(request);
    if (!auth.authenticated) {
      return createAuthErrorResponse(auth, request);
    }

    const status = url.searchParams.get("status") || undefined;
    const claims = await claimsRepo.getAllDamageClaims(status);
    return jsonResponse(200, { success: true, count: claims.length, damageClaims: claims });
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
      const repId = `rep_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
      const replacement = await claimsRepo.createReplacement({
        id: repId,
        claimId: claim.id,
        orderId: claim.orderId,
        orderItemId: claim.orderItemId,
        customerId: claim.customerId,
        quantity: claim.quantity,
        adminNotes: adminNotes || "Replacement approved for damaged item.",
      });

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
      const refundAmount = Number(
        body.refundAmount || itemUnitPrice * claim.quantity || remainingBalance,
      );

      if (refundAmount <= 0 || refundAmount > remainingBalance) {
        return jsonResponse(400, {
          success: false,
          error: `Refund amount (₹${refundAmount}) exceeds remaining refundable balance (₹${remainingBalance}).`,
        });
      }

      // Deterministic refund ID for claim exception idempotency
      const cfRefundId = `ref_claim_${claim.id}`;

      // Check if refund already exists for this claim (idempotency check against repeated API requests)
      const existingRefund = await refundRepo.findRefundByCfRefundId(cfRefundId);
      let refundRecord: refundRepo.StoredRefundRecord | null = existingRefund;

      if (!existingRefund) {
        refundRecord = await refundRepo.createRefundRecord({
          id: `rfnd_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
          orderId: order.id,
          cfRefundId,
          amount: refundAmount,
          currency: "INR",
          reason: `Damage claim refund exception: ${adminNotes || "Replacement unavailable"}`,
          status: "PENDING",
          initiatedBy: validAdminId,
          initiatedByRole: auth.user.role,
        });

        if ((order.paymentMethod || "").toUpperCase() === "CASHFREE") {
          const cfRes = await createCashfreeRefund({
            orderId: order.id,
            refundId: cfRefundId,
            refundAmount,
            refundNote: `Damage claim refund exception (${claim.id})`,
          });

          if (cfRes.success && cfRes.data) {
            await refundRepo.updateRefundStatus(refundRecord.id, {
              status: cfRes.data.refundStatus,
              cfRefundId: cfRes.data.cfRefundId,
              gatewayReference: cfRes.data.refundArn || null,
              gatewayResponse: cfRes.data.rawResponse || null,
            });
          }
        } else {
          // COD refund exception recorded for offline merchant settlement
          await refundRepo.updateRefundStatus(refundRecord.id, {
            status: "SUCCESS",
            gatewayReference: `OFFLINE-COD-CLAIM-${Date.now()}`,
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

    const replacementId = decodeURIComponent(dispatchMatch[1]!);
    const body = await request.json().catch(() => ({}));
    const carrier = String(body.carrier || "Blue Dart").trim();
    const trackingNumber = String(
      body.trackingNumber || `VTX-REP-${Date.now().toString(36).toUpperCase()}`,
    ).trim();
    const adminNotes = String(body.notes || "").trim();

    const replacement = await claimsRepo.findReplacementById(replacementId);
    if (!replacement) {
      return jsonResponse(404, { success: false, error: "Replacement record not found." });
    }

    const validAdminId = await resolveDbUserId(auth.user);

    const updated = await claimsRepo.updateReplacementStatus(replacement.id, {
      status: "DISPATCHED",
      carrier,
      trackingNumber,
      adminNotes,
      dispatchedAt: new Date().toISOString(),
    });

    await claimsRepo.updateDamageClaimStatus(replacement.claimId, {
      status: "REPLACED",
      adminNotes: `Replacement dispatched via ${carrier} (AWB: ${trackingNumber})`,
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
        details: { carrier, trackingNumber },
      })
      .catch(() => { });

    return jsonResponse(200, {
      success: true,
      message: "Replacement package dispatched.",
      replacement: updated,
    });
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

    const refundId = decodeURIComponent(approveRefundMatch[1]!);
    const refund = await refundRepo.findRefundById(refundId);
    if (!refund) {
      return jsonResponse(404, { success: false, error: "Refund record not found." });
    }

    if (refund.status === "SUCCESS") {
      return jsonResponse(409, { success: false, error: "Refund is already completed." });
    }

    // Call Cashfree Refund API
    const cfRes = await createCashfreeRefund({
      orderId: refund.orderId,
      refundId: refund.cfRefundId || `ref_${refund.id}`,
      refundAmount: refund.amount,
      refundNote: refund.reason,
    });

    const finalStatus =
      cfRes.success && cfRes.data?.refundStatus === "SUCCESS" ? "SUCCESS" : "PENDING";
    const updated = await refundRepo.updateRefundStatus(refund.id, {
      status: finalStatus,
      gatewayReference: cfRes.data?.refundArn || null,
      gatewayResponse: cfRes.data?.rawResponse || null,
    });

    return jsonResponse(200, {
      success: true,
      message: "Refund submitted to Cashfree.",
      refund: updated,
    });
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
      const settlementRef = String(body.settlementRef || body.reference || "").trim();

      const detail = await paymentRepo.getAdminPaymentDetail(paymentId);
      if (!detail) {
        return jsonResponse(404, { success: false, error: "Payment transaction not found." });
      }

      let newStatus: "PAID" | "FAILED" | "PENDING" = "PAID";
      if (action === "FLAG_UNRESOLVED") {
        newStatus = "FAILED";
      } else if (action === "RESET_PENDING") {
        newStatus = "PENDING";
      }

      const effectiveRef = settlementRef || detail.transactionRef || detail.paymentId;

      // Update payment record in PostgreSQL
      await paymentRepo.updatePaymentStatus(detail.id, {
        status: newStatus,
        transactionRef: effectiveRef,
        errorDetails: notes ? `Reconciliation Note: ${notes}` : null,
      });

      // Update linked order payment status
      if (detail.orderId) {
        await orderRepo.updateOrderStatusInDb(detail.orderId, {
          paymentStatus: newStatus,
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

  return null;
}
