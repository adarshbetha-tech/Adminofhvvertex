import { randomUUID } from "node:crypto";
import {
  requireAdmin,
  createAuthErrorResponse,
  getCorsHeaders,
  logAndSanitizeError,
} from "./middleware/authMiddleware";
import * as orderRepo from "./db/repositories/orderRepository";
import * as paymentRepo from "./db/repositories/paymentRepository";
import {
  isOnlineCashfreeMethod,
  isOfflineSettlementMethod,
} from "./db/repositories/paymentRepository";
import * as refundRepo from "./db/repositories/refundRepository";
import * as claimsRepo from "./db/repositories/claimsRepository";
import * as auditLogRepo from "./db/repositories/auditLogRepository";
import * as userRepo from "./db/repositories/userRepository";
import { normalizeAdminPagination, withTransaction } from "./db";
import {
  createCashfreeRefund,
  getCashfreeOrder,
  getCashfreeOrderPayments,
} from "./payments/cashfreeClient";
import { readClaimEvidenceBuffer } from "./storage/objectStorage";
import { safeDecodeURIComponent } from "../lib/urlSafety";

const roundCurrency = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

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

function sanitizeEnrichedClaim<T extends { evidence?: claimsRepo.StoredClaimEvidence[] }>(
  claim: T,
): T {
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
      const cancelId = safeDecodeURIComponent(approveCancelMatch[1]!);
      if (cancelId === null) {
        return jsonResponse(400, { success: false, error: "Invalid cancellation ID encoding." });
      }
      const preCancelReq = await claimsRepo.findCancellationById(cancelId);
      if (!preCancelReq) {
        return jsonResponse(404, { success: false, error: "Cancellation request not found." });
      }
      if (preCancelReq.status === "APPROVED" || preCancelReq.status === "REJECTED") {
        return jsonResponse(409, {
          success: false,
          error: `Cancellation request is already ${preCancelReq.status}.`,
        });
      }

      const preDbOrder = await orderRepo.findOrderById(preCancelReq.orderId);
      const preOrder = preDbOrder?.order;
      if (!preOrder) {
        return jsonResponse(404, { success: false, error: "Linked order not found." });
      }

      const preOrderStatusUpper = String(
        preOrder.orderStatus || preOrder.status || "PENDING",
      ).toUpperCase();
      if (preOrderStatusUpper === "SHIPPED" || preOrderStatusUpper === "DELIVERED") {
        return jsonResponse(400, {
          success: false,
          error: `Order cannot be cancelled because current status is ${preOrderStatusUpper}.`,
        });
      }

      const validAdminId = await resolveDbUserId(auth.user);
      const idempotencyKey = `ref_cancel_${preOrder.id}`;

      // Step 1 (Lock-First): Acquire orders -> cancellation_requests -> refunds FOR UPDATE BEFORE gateway call
      const step1Result = await withTransaction(async (client) => {
        const lockOrdRes = await client.query<any>(
          "SELECT * FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
          [preOrder.id],
        );
        const lockedOrder = lockOrdRes.rows?.[0];
        if (!lockedOrder) {
          return { ok: false as const, status: 404, error: "Linked order not found." };
        }

        const lockedOrdStatus = String(
          lockedOrder.order_status || preOrder.orderStatus || "PENDING",
        ).toUpperCase();
        if (lockedOrdStatus === "SHIPPED" || lockedOrdStatus === "DELIVERED") {
          return {
            ok: false as const,
            status: 400,
            error: `Order cannot be cancelled because current status is ${lockedOrdStatus}.`,
          };
        }

        const lockCancelRes = await client.query<any>(
          "SELECT * FROM cancellation_requests WHERE id = $1 LIMIT 1 FOR UPDATE;",
          [cancelId],
        );
        const lockedCancelRow = lockCancelRes.rows?.[0];
        const effectiveCancelStatus = String(
          lockedCancelRow?.status || preCancelReq.status || "PENDING",
        ).toUpperCase();
        if (effectiveCancelStatus === "APPROVED" || effectiveCancelStatus === "REJECTED") {
          return {
            ok: false as const,
            status: 409,
            error: `Cancellation request is already ${effectiveCancelStatus}.`,
          };
        }

        const paymentRecord = await paymentRepo.getSuccessfulPaymentForOrder(preOrder.id, client);
        const authoritativeMethod =
          paymentRecord?.method || lockedOrder.payment_method || preOrder.paymentMethod;
        const authoritativeGateway = paymentRecord?.gatewayName;
        const lockedPayStatus = String(
          lockedOrder.payment_status || preOrder.paymentStatus || "",
        ).toUpperCase();
        const isOnlinePaid =
          lockedPayStatus === "PAID" &&
          isOnlineCashfreeMethod(authoritativeMethod, authoritativeGateway);

        if (!isOnlinePaid) {
          const orderUpdate = await orderRepo.updateOrderStatusInDb(
            preOrder.id,
            {
              orderStatus: "CANCELLED",
              paymentStatus: lockedPayStatus === "PAID" ? lockedOrder.payment_status : "CANCELLED",
              cancellationReason: preCancelReq.reason,
              adminNotes: `Cancellation request approved by admin ${auth.user.email}.`,
            },
            client,
          );
          if (!orderUpdate.success) {
            throw new Error(
              orderUpdate.error || "Failed to update order status during cancellation approval.",
            );
          }

          await claimsRepo.updateCancellationStatus(
            preCancelReq.id,
            {
              status: "APPROVED",
              reviewedBy: validAdminId,
              adminNotes: `Approved by administrator ${auth.user.email}.`,
              refundId: preCancelReq.refundId || null,
            },
            client,
          );

          return {
            ok: true as const,
            mode: "DIRECT_DONE" as const,
            isOnlinePaid: false,
            refundId: preCancelReq.refundId || null,
            refundStatus: null as string | null,
          };
        }

        // Concurrently captured online order while pre-read thought unpaid/COD -> fail closed cleanly
        const preWasOnlinePaid =
          String(preOrder.paymentStatus || "").toUpperCase() === "PAID" &&
          isOnlineCashfreeMethod(preOrder.paymentMethod, authoritativeGateway);
        if (!preWasOnlinePaid && !paymentRecord) {
          throw new Error("Order was paid online concurrently without a captured payment record.");
        }

        // Lock all refund rows for this order while holding orders FOR UPDATE
        await client.query("SELECT id, status FROM refunds WHERE order_id = $1 FOR UPDATE;", [
          preOrder.id,
        ]);

        const totalPaid = roundCurrency(
          await paymentRepo.getTotalPaidAmountForOrder(preOrder.id, client),
        );
        const totalRefunded = roundCurrency(
          await refundRepo.getTotalRefundedAmountForOrder(preOrder.id, client),
        );
        const existingRefund = await refundRepo.findRefundByIdempotencyKey(idempotencyKey, client);

        if (existingRefund && existingRefund.status === "SUCCESS") {
          return {
            ok: true as const,
            mode: "FINALIZE_ONLY" as const,
            isOnlinePaid: true,
            refundId: existingRefund.id,
            refundStatus: "SUCCESS" as string,
            lockedPayStatus: lockedOrder.payment_status,
            gatewayOrderId: paymentRecord?.cfOrderId || preOrder.id,
            refundAmount: Number(existingRefund.amount),
          };
        }

        if (
          existingRefund &&
          existingRefund.status === "PENDING" &&
          Boolean(existingRefund.cfRefundId)
        ) {
          return {
            ok: true as const,
            mode: "FINALIZE_ONLY" as const,
            isOnlinePaid: true,
            refundId: existingRefund.id,
            refundStatus: "PENDING" as string,
            lockedPayStatus: lockedOrder.payment_status,
            gatewayOrderId: paymentRecord?.cfOrderId || preOrder.id,
            refundAmount: Number(existingRefund.amount),
          };
        }

        if (
          existingRefund &&
          existingRefund.status === "PENDING" &&
          existingRefund.gatewayResponse?.["inFlight"] === true &&
          existingRefund.gatewayResponse?.["timedOut"] !== true
        ) {
          return {
            ok: false as const,
            status: 409,
            error: "A refund for this cancellation request is already in progress.",
          };
        }

        const selfCommitted =
          existingRefund &&
          (existingRefund.status === "PENDING" || existingRefund.status === "REQUESTED")
            ? Number(existingRefund.amount)
            : 0;
        const otherRefunded = Math.max(0, roundCurrency(totalRefunded - selfCommitted));
        const remainingBalance = Math.max(0, roundCurrency(totalPaid - otherRefunded));
        const requestedRefund = roundCurrency(
          Number(
            lockedOrder.total_amount || preOrder.totalAmount || preOrder.total || remainingBalance,
          ),
        );

        if (!paymentRecord || remainingBalance <= 0) {
          return {
            ok: false as const,
            status: 400,
            error: "No refundable paid balance remains on this order.",
          };
        }

        const refundAmount = Math.min(requestedRefund, remainingBalance);
        let activeRefundId = existingRefund?.id || null;
        if (!activeRefundId) {
          const createdRefund = await refundRepo.createRefundRecord(
            {
              id: `rfnd_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
              orderId: preOrder.id,
              paymentId: paymentRecord.id,
              cfRefundId: null,
              amount: refundAmount,
              currency: "INR",
              reason: `Admin approved cancellation refund: ${preCancelReq.reason}`,
              status: "PENDING",
              gatewayResponse: { idempotencyKey, inFlight: true, timedOut: false },
              initiatedBy: validAdminId,
              initiatedByRole: auth.user.role,
            },
            client,
          );
          activeRefundId = createdRefund.id;
        } else {
          await refundRepo.updateRefundStatus(
            activeRefundId,
            {
              status: "PENDING",
              gatewayResponse: {
                ...(existingRefund?.gatewayResponse || {}),
                idempotencyKey,
                inFlight: true,
                timedOut: false,
              },
            },
            client,
          );
        }

        return {
          ok: true as const,
          mode: "CALL_GATEWAY" as const,
          isOnlinePaid: true,
          refundId: activeRefundId,
          refundAmount,
          gatewayOrderId: paymentRecord.cfOrderId || preOrder.id,
          lockedPayStatus: lockedOrder.payment_status,
        };
      });

      if (!step1Result.ok) {
        return jsonResponse(step1Result.status, { success: false, error: step1Result.error });
      }

      if (step1Result.mode === "DIRECT_DONE") {
        await auditLogRepo
          .recordAuditLog({
            action: "CANCELLATION_APPROVED_BY_ADMIN",
            entityType: "CANCELLATION_REQUEST",
            entityId: preCancelReq.id,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: {
              orderId: preCancelReq.orderId,
              refundInitiated: false,
              refundId: step1Result.refundId,
              refundStatus: null,
            },
          })
          .catch(() => {});

        return jsonResponse(200, {
          success: true,
          message: "Cancellation approved.",
          refundInitiated: false,
          refundId: step1Result.refundId,
        });
      }

      const refundId: string | null = step1Result.refundId;
      let refundStatusResult: string | null =
        step1Result.mode === "FINALIZE_ONLY" ? step1Result.refundStatus : null;

      if (step1Result.mode === "CALL_GATEWAY") {
        const cfRefund = await createCashfreeRefund({
          orderId: step1Result.gatewayOrderId,
          refundId: idempotencyKey,
          refundAmount: step1Result.refundAmount,
          refundNote: `Cancellation refund (${preCancelReq.id})`,
        });

        const rawCfStatus = String(cfRefund.data?.refundStatus || "").toUpperCase();
        const isGatewayFailure =
          !cfRefund.success ||
          !cfRefund.data ||
          rawCfStatus === "FAILED" ||
          rawCfStatus === "CANCELLED";

        if (isGatewayFailure) {
          const errMsg =
            cfRefund.error || `Cashfree returned refund status ${rawCfStatus || "FAILED"}.`;

          await withTransaction(async (client) => {
            await client.query(
              "SELECT id FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
              [preOrder.id],
            );
            if (cfRefund.timedOut) {
              await refundRepo.updateRefundStatus(
                refundId!,
                {
                  status: "PENDING",
                  cfRefundId: cfRefund.data?.cfRefundId || null,
                  failureReason: errMsg,
                  gatewayResponse: {
                    ...(cfRefund.data?.rawResponse || {}),
                    idempotencyKey,
                    inFlight: false,
                    timedOut: true,
                    error: errMsg,
                  },
                },
                client,
              );
              await client.query(
                `UPDATE cancellation_requests
                 SET refund_id = COALESCE($2, refund_id),
                     admin_notes = $3,
                     updated_at = NOW()
                 WHERE id = $1 AND status NOT IN ('APPROVED', 'REJECTED');`,
                [
                  preCancelReq.id,
                  refundId,
                  `Refund request timed out awaiting gateway settlement (${errMsg}).`,
                ],
              );
            } else {
              await refundRepo.updateRefundStatus(
                refundId!,
                {
                  status: rawCfStatus === "CANCELLED" ? "CANCELLED" : "FAILED",
                  cfRefundId: cfRefund.data?.cfRefundId || null,
                  failureReason: errMsg,
                  gatewayResponse: {
                    ...(cfRefund.data?.rawResponse || {}),
                    idempotencyKey,
                    error: errMsg,
                  },
                },
                client,
              );
            }
          });

          return jsonResponse(cfRefund.timedOut ? 504 : 502, {
            success: false,
            timedOut: Boolean(cfRefund.timedOut),
            refundFailed: !cfRefund.timedOut,
            refundId,
            error: errMsg,
          });
        }

        const confirmedCf = cfRefund.data!;
        const returnedCfOrderId = String(confirmedCf.orderId || "").trim();
        const returnedRefundAmount = Number(confirmedCf.refundAmount);
        const orderMismatch =
          returnedCfOrderId &&
          step1Result.gatewayOrderId &&
          returnedCfOrderId !== String(step1Result.gatewayOrderId) &&
          String((confirmedCf.rawResponse as any)?.order_id || "").trim() !==
            String(step1Result.gatewayOrderId);
        const amountMismatch =
          Number.isFinite(returnedRefundAmount) &&
          returnedRefundAmount > 0 &&
          Math.abs(returnedRefundAmount - step1Result.refundAmount) > 0.01;
        if (orderMismatch || amountMismatch) {
          const mismatchReason = orderMismatch
            ? `Cashfree refund response order mismatch (expected ${step1Result.gatewayOrderId}).`
            : `Cashfree refund response amount mismatch (expected ₹${step1Result.refundAmount}, got ₹${returnedRefundAmount}).`;
          await withTransaction(async (client) => {
            await refundRepo.updateRefundStatus(
              refundId!,
              {
                status: "PENDING",
                cfRefundId: confirmedCf.cfRefundId || null,
                failureReason: mismatchReason,
                gatewayResponse: {
                  ...(confirmedCf.rawResponse || {}),
                  idempotencyKey,
                  inFlight: false,
                  mismatch: true,
                  reviewRequired: true,
                  expectedAmount: step1Result.refundAmount,
                  returnedRefundAmount,
                },
              },
              client,
            );
          }).catch(() => {});
          await auditLogRepo
            .recordAuditLog({
              action: "CANCELLATION_REFUND_MISMATCH",
              entityType: "CANCELLATION_REQUEST",
              entityId: preCancelReq.id,
              actorId: auth.user.id,
              actorEmail: auth.user.email,
              actorRole: auth.user.role,
              details: {
                orderId: preOrder.id,
                refundId,
                expectedAmount: step1Result.refundAmount,
                returnedRefundAmount,
                mismatchReason,
              },
            })
            .catch(() => {});
          return jsonResponse(502, {
            success: false,
            reviewRequired: true,
            refundId,
            error: mismatchReason,
          });
        }
        refundStatusResult = confirmedCf.refundStatus;

        const step3Res = await withTransaction(async (client) => {
          const lockOrdRes = await client.query<any>(
            "SELECT id, order_status, payment_status FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
            [preOrder.id],
          );
          const curOrdStatus = String(
            lockOrdRes.rows?.[0]?.order_status || "PENDING",
          ).toUpperCase();

          await refundRepo.updateRefundStatus(
            refundId!,
            {
              status: confirmedCf.refundStatus,
              cfRefundId: confirmedCf.cfRefundId || null,
              gatewayReference: confirmedCf.refundArn || null,
              gatewayResponse: {
                ...(confirmedCf.rawResponse || {}),
                idempotencyKey,
              },
            },
            client,
          );

          if (curOrdStatus === "SHIPPED" || curOrdStatus === "DELIVERED") {
            await client.query(
              `UPDATE orders
               SET payment_status = CASE WHEN $2 THEN 'REFUNDED' ELSE payment_status END,
                   admin_notes = COALESCE(admin_notes, '') || $3,
                   updated_at = NOW()
               WHERE id = $1;`,
              [
                preOrder.id,
                refundStatusResult === "SUCCESS",
                `\n[REVIEW REQUIRED] Admin cancellation aborted in Step 3 because order transitioned to ${curOrdStatus} during Cashfree refund (refundId=${refundId}, refundStatus=${refundStatusResult}).`,
              ],
            );
            return {
              ok: false as const,
              status: 409,
              error: `Order transitioned to ${curOrdStatus} while gateway refund was processing. Manual review required.`,
            };
          }

          const orderUpdate = await orderRepo.updateOrderStatusInDb(
            preOrder.id,
            {
              orderStatus: "CANCELLED",
              paymentStatus:
                refundStatusResult === "SUCCESS"
                  ? "REFUNDED"
                  : lockOrdRes.rows?.[0]?.payment_status || step1Result.lockedPayStatus,
              cancellationReason: preCancelReq.reason,
              adminNotes: `Cancellation request approved by admin ${auth.user.email}.`,
              ...(refundStatusResult === "SUCCESS" ? { _allowManualPaymentStatus: true } : {}),
            } as any,
            client,
          );
          if (!orderUpdate.success) {
            throw new Error(
              orderUpdate.error || "Failed to update order status during cancellation approval.",
            );
          }

          await claimsRepo.updateCancellationStatus(
            preCancelReq.id,
            {
              status: "APPROVED",
              reviewedBy: validAdminId,
              adminNotes: `Approved by admin ${auth.user.email} with Cashfree refund (${refundStatusResult || "PENDING"}).`,
              refundId,
            },
            client,
          );
          return { ok: true as const };
        });

        if (!step3Res.ok) {
          return jsonResponse(step3Res.status, { success: false, error: step3Res.error, refundId });
        }
      } else {
        // FINALIZE_ONLY: existing SUCCESS or submitted PENDING refund
        await withTransaction(async (client) => {
          const orderUpdate = await orderRepo.updateOrderStatusInDb(
            preOrder.id,
            {
              orderStatus: "CANCELLED",
              paymentStatus:
                refundStatusResult === "SUCCESS" ? "REFUNDED" : step1Result.lockedPayStatus,
              cancellationReason: preCancelReq.reason,
              adminNotes: `Cancellation request approved by admin ${auth.user.email}.`,
              ...(refundStatusResult === "SUCCESS" ? { _allowManualPaymentStatus: true } : {}),
            } as any,
            client,
          );
          if (!orderUpdate.success) {
            throw new Error(
              orderUpdate.error || "Failed to update order status during cancellation approval.",
            );
          }

          await claimsRepo.updateCancellationStatus(
            preCancelReq.id,
            {
              status: "APPROVED",
              reviewedBy: validAdminId,
              adminNotes: `Approved by admin ${auth.user.email} with Cashfree refund (${refundStatusResult || "PENDING"}).`,
              refundId,
            },
            client,
          );
        });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "CANCELLATION_APPROVED_BY_ADMIN",
          entityType: "CANCELLATION_REQUEST",
          entityId: preCancelReq.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: {
            orderId: preCancelReq.orderId,
            refundInitiated: true,
            refundId,
            refundStatus: refundStatusResult,
          },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        message: "Cancellation approved and Cashfree refund initiated.",
        refundInitiated: true,
        refundId,
      });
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
      const cancelId = safeDecodeURIComponent(rejectCancelMatch[1]!);
      if (cancelId === null) {
        return jsonResponse(400, { success: false, error: "Invalid cancellation ID encoding." });
      }
      const body = await request.json().catch(() => ({}));
      const adminNotes = String(body.notes || body.reason || "Rejected by administrator").trim();

      const validAdminId = await resolveDbUserId(auth.user);
      const cancelLock = await withTransaction(async (client) => {
        const lockRes = await client.query<{ id: string; status: string }>(
          "SELECT id, status FROM cancellation_requests WHERE id = $1 LIMIT 1 FOR UPDATE;",
          [cancelId],
        );
        if (!lockRes.rowCount || !lockRes.rows[0]) {
          return { ok: false as const, status: 404, error: "Cancellation request not found." };
        }
        const curCancelStatus = String(lockRes.rows[0].status || "").toUpperCase();
        if (curCancelStatus === "APPROVED" || curCancelStatus === "REJECTED") {
          return {
            ok: false as const,
            status: 409,
            error: `Cancellation request is already in terminal state '${curCancelStatus}'.`,
          };
        }
        await claimsRepo.updateCancellationStatus(
          lockRes.rows[0].id,
          {
            status: "REJECTED",
            reviewedBy: validAdminId,
            adminNotes,
          },
          client,
        );
        return { ok: true as const, id: lockRes.rows[0].id };
      });
      if (!cancelLock.ok) {
        return jsonResponse(cancelLock.status, { success: false, error: cancelLock.error });
      }
      const cancelReq = { id: cancelLock.id };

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
        .catch(() => {});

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

    const decodedClaimId = safeDecodeURIComponent(patchClaimMatch[1] || "");
    if (decodedClaimId === null) {
      return jsonResponse(400, { success: false, error: "Invalid claim ID encoding." });
    }
    const claimId = decodedClaimId.trim();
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
          error: "Invalid resolutionType. Allowed values: REPLACEMENT, REFUND_EXCEPTION, REJECTED.",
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
      const validAdminId = await resolveDbUserId(auth.user);

      // F-06: Wrap damage-claim PATCH in transactional FOR UPDATE lock + monotonic state machine
      const ALLOWED_CLAIM_TRANSITIONS: Record<string, string[]> = {
        PENDING: ["PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED"],
        UNDER_REVIEW: ["UNDER_REVIEW", "APPROVED", "REJECTED"],
        APPROVED: ["APPROVED", "REPLACED", "REFUNDED"],
        REPLACED: ["REPLACED"],
        REFUNDED: ["REFUNDED"],
        REJECTED: ["REJECTED"],
      };

      const txRes = await withTransaction(async (client) => {
        const claimPreRes = await client.query<{ order_id: string }>(
          `SELECT order_id FROM damage_claims WHERE id = $1 LIMIT 1;`,
          [claimId],
        );
        if (claimPreRes.rowCount === 0 || !claimPreRes.rows[0]) {
          return { ok: false as const, status: 404, error: "Damage claim not found." };
        }
        // Deterministic lock ordering: orders -> damage_claims
        await client.query(`SELECT id FROM orders WHERE id = $1 FOR UPDATE;`, [
          claimPreRes.rows[0].order_id,
        ]);

        const lockRes = await client.query<{
          id: string;
          status: string;
          order_id: string;
          order_item_id: string;
          customer_id: string | null;
          quantity: number;
          resolution_type: string | null;
          admin_notes: string | null;
        }>(
          `SELECT id, status, order_id, order_item_id, customer_id, quantity, resolution_type, admin_notes
           FROM damage_claims WHERE id = $1 FOR UPDATE;`,
          [claimId],
        );
        if (lockRes.rowCount === 0 || !lockRes.rows[0]) {
          return { ok: false as const, status: 404, error: "Damage claim not found." };
        }
        const locked = lockRes.rows[0];
        const currentStatus = String(locked.status || "PENDING").toUpperCase();
        const nextStatus = normalizedStatus ?? currentStatus;
        if (currentStatus === "REFUNDED" && nextStatus !== "REFUNDED") {
          return {
            ok: false as const,
            status: 409,
            error: "Damage claim has already been settled with a refund exception.",
          };
        }
        const allowedNext = ALLOWED_CLAIM_TRANSITIONS[currentStatus] || [currentStatus];
        if (!allowedNext.includes(nextStatus)) {
          return {
            ok: false as const,
            status: 409,
            error: `Invalid damage claim transition from '${currentStatus}' to '${nextStatus}'.`,
          };
        }

        // F-06: Enforce ordered & cumulative quantity check when approving replacement via PATCH
        if (nextStatus === "APPROVED") {
          const oiRes = await client.query<{ quantity: number }>(
            "SELECT quantity FROM order_items WHERE id = $1 LIMIT 1 FOR UPDATE;",
            [locked.order_item_id],
          );
          if (!oiRes.rowCount || !oiRes.rows[0]) {
            return {
              ok: false as const,
              status: 409,
              error: "Associated order item record not found for this damage claim.",
            };
          }
          const orderedQty = Number(oiRes.rows[0].quantity) || 0;
          const claimQty = Number(locked.quantity);
          if (!Number.isInteger(claimQty) || claimQty <= 0 || claimQty > orderedQty) {
            return {
              ok: false as const,
              status: 409,
              error: `Invalid claim quantity (${locked.quantity}) for ordered quantity (${orderedQty}).`,
            };
          }
          const cumRes = await client.query<{ total_qty: number }>(
            `SELECT COALESCE(SUM(quantity), 0)::int AS total_qty
             FROM damage_claims
             WHERE order_item_id = $1 AND status <> 'REJECTED';`,
            [locked.order_item_id],
          );
          const totalClaimed = Number(cumRes.rows[0]?.total_qty || 0);
          if (totalClaimed > orderedQty) {
            return {
              ok: false as const,
              status: 409,
              error: `Cumulative claim quantity (${totalClaimed}) exceeds ordered quantity (${orderedQty}).`,
            };
          }
        }

        const nextResolution =
          normalizedResolution ??
          (nextStatus === "APPROVED" || nextStatus === "REPLACED"
            ? "REPLACEMENT"
            : nextStatus === "REJECTED"
              ? "REJECTED"
              : (locked.resolution_type ?? undefined));

        let replacement: claimsRepo.StoredReplacement | null = null;
        if (nextStatus === "APPROVED") {
          const existingReplacement = await claimsRepo.findReplacementByClaimId(locked.id, client);
          if (existingReplacement) {
            replacement = existingReplacement;
          } else {
            replacement = await claimsRepo.createReplacement(
              {
                id: `rep_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
                claimId: locked.id,
                orderId: locked.order_id,
                orderItemId: locked.order_item_id,
                customerId: locked.customer_id ?? "",
                quantity: locked.quantity,
                adminNotes: normalizedNotes || "Replacement approved for warehouse dispatch.",
              },
              client,
            );
          }
        } else {
          replacement = await claimsRepo.findReplacementByClaimId(locked.id, client);
        }

        const updatedClaim = await claimsRepo.updateDamageClaimStatus(
          locked.id,
          {
            status: nextStatus as any,
            resolutionType: (nextResolution ?? null) as any,
            adminNotes:
              normalizedNotes !== undefined ? normalizedNotes : (locked.admin_notes ?? null),
            reviewedBy: validAdminId,
          },
          client,
        );

        return {
          ok: true as const,
          claimId: locked.id,
          updatedClaim,
          replacement,
          nextStatus,
          nextResolution,
        };
      });

      if (!txRes.ok) {
        return jsonResponse(txRes.status, { success: false, error: txRes.error });
      }
      const { updatedClaim, replacement, nextStatus, nextResolution } = txRes;
      const claim = { id: txRes.claimId };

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
      const claimId = safeDecodeURIComponent(approveClaimMatch[1]!);
      if (claimId === null) {
        return jsonResponse(400, { success: false, error: "Invalid claim ID encoding." });
      }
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
        const repLock = await withTransaction(async (client) => {
          // Deterministic lock ordering: orders -> damage_claims -> order_items
          await client.query("SELECT id FROM orders WHERE id = $1 FOR UPDATE;", [claim.orderId]);
          const lockRes = await client.query<{ status: string }>(
            "SELECT status FROM damage_claims WHERE id = $1 LIMIT 1 FOR UPDATE;",
            [claim.id],
          );
          if (!lockRes.rowCount || !lockRes.rows[0]) {
            return { ok: false as const, status: 404, error: "Damage claim not found." };
          }
          const curRepStatus = String(lockRes.rows[0].status || "").toUpperCase();
          if (
            curRepStatus === "REJECTED" ||
            curRepStatus === "REFUNDED" ||
            curRepStatus === "REPLACED"
          ) {
            return {
              ok: false as const,
              status: 409,
              error: `Cannot approve replacement for claim in terminal state '${curRepStatus}'.`,
            };
          }
          const oiRes = await client.query<{ quantity: number }>(
            "SELECT quantity FROM order_items WHERE id = $1 LIMIT 1 FOR UPDATE;",
            [claim.orderItemId],
          );
          if (!oiRes.rowCount || !oiRes.rows[0]) {
            return {
              ok: false as const,
              status: 409,
              error: "Associated order item record not found for this damage claim.",
            };
          }
          const orderedQty = Number(oiRes.rows[0].quantity) || 0;
          const claimQty = Number(claim.quantity);
          if (!Number.isInteger(claimQty) || claimQty <= 0 || claimQty > orderedQty) {
            return {
              ok: false as const,
              status: 409,
              error: `Invalid claim quantity (${claim.quantity}) for ordered quantity (${orderedQty}).`,
            };
          }
          const cumRes = await client.query<{ total_qty: number }>(
            `SELECT COALESCE(SUM(quantity), 0)::int AS total_qty
             FROM damage_claims
             WHERE order_item_id = $1 AND status <> 'REJECTED';`,
            [claim.orderItemId],
          );
          const totalClaimed = Number(cumRes.rows[0]?.total_qty || 0);
          if (totalClaimed > orderedQty) {
            return {
              ok: false as const,
              status: 409,
              error: `Cumulative claim quantity (${totalClaimed}) exceeds ordered quantity (${orderedQty}).`,
            };
          }
          const existingRep = await claimsRepo.findReplacementByClaimId(claim.id, client);
          const rep =
            existingRep ||
            (await claimsRepo.createReplacement(
              {
                id: `rep_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
                claimId: claim.id,
                orderId: claim.orderId,
                orderItemId: claim.orderItemId,
                customerId: claim.customerId,
                quantity: claim.quantity,
                adminNotes: adminNotes || "Replacement approved for damaged item.",
              },
              client,
            ));
          await claimsRepo.updateDamageClaimStatus(
            claim.id,
            {
              status: "APPROVED",
              resolutionType: "REPLACEMENT",
              adminNotes,
              reviewedBy: validAdminId,
            },
            client,
          );
          return { ok: true as const, replacement: rep };
        });
        if (!repLock.ok) {
          return jsonResponse(repLock.status, { success: false, error: repLock.error });
        }
        const replacement = repLock.replacement;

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
          .catch(() => {});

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

        const targetItem = (order.items || []).find((it) => it.id === claim.orderItemId);
        const itemUnitPrice = Number(targetItem?.unitPrice || targetItem?.price || 0);
        const hasExplicitRefundAmount =
          body.refundAmount !== undefined &&
          body.refundAmount !== null &&
          String(body.refundAmount).trim() !== "";
        const idempotencyKey = `ref_claim_${claim.id}`;

        // Step 1 (Lock-First): Acquire orders -> damage_claims -> refunds FOR UPDATE before Cashfree call
        const claimReserve = await withTransaction(async (client) => {
          await client.query(
            "SELECT id FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
            [order.id],
          );
          const lockedClaimRes = await client.query<any>(
            "SELECT id, status FROM damage_claims WHERE id = $1 LIMIT 1 FOR UPDATE;",
            [claim.id],
          );
          const lockedClaimStatus = String(
            lockedClaimRes.rows?.[0]?.status || claim.status || "PENDING",
          ).toUpperCase();
          if (
            lockedClaimStatus === "REFUNDED" ||
            lockedClaimStatus === "REPLACED" ||
            lockedClaimStatus === "REJECTED"
          ) {
            return {
              ok: false as const,
              status: 409,
              error: `Damage claim is already ${lockedClaimStatus}.`,
            };
          }

          await client.query("SELECT id, status FROM refunds WHERE order_id = $1 FOR UPDATE;", [
            order.id,
          ]);

          const existingRefund = await refundRepo.findRefundByIdempotencyKey(
            idempotencyKey,
            client,
          );
          const totalPaid = roundCurrency(
            await paymentRepo.getTotalPaidAmountForOrder(order.id, client),
          );
          const totalRefunded = roundCurrency(
            await refundRepo.getTotalRefundedAmountForOrder(order.id, client),
          );
          const selfCommitted =
            existingRefund &&
            (existingRefund.status === "PENDING" || existingRefund.status === "REQUESTED")
              ? Number(existingRefund.amount)
              : 0;
          const otherRefunded = Math.max(0, roundCurrency(totalRefunded - selfCommitted));
          const remainingBalance = Math.max(0, roundCurrency(totalPaid - otherRefunded));

          // F-06: Fail closed when order_item_id is missing; validate claim.quantity and cumulative claimed qty.
          const oiRes = await client.query<{ quantity: number }>(
            "SELECT quantity FROM order_items WHERE id = $1 LIMIT 1 FOR UPDATE;",
            [claim.orderItemId],
          );
          if (!oiRes.rowCount || !oiRes.rows[0]) {
            return {
              ok: false as const,
              status: 409,
              error: "Associated order item record not found for this damage claim.",
            };
          }
          const orderedQty = Number(oiRes.rows[0].quantity) || 0;
          const claimQty = Number(claim.quantity);
          if (!Number.isInteger(claimQty) || claimQty <= 0 || claimQty > orderedQty) {
            return {
              ok: false as const,
              status: 409,
              error: `Invalid claim quantity (${claim.quantity}) for ordered quantity (${orderedQty}).`,
            };
          }
          const cumRes = await client.query<{ total_qty: number }>(
            `SELECT COALESCE(SUM(quantity), 0)::int AS total_qty
             FROM damage_claims
             WHERE order_item_id = $1 AND status <> 'REJECTED';`,
            [claim.orderItemId],
          );
          const totalClaimed = Number(cumRes.rows[0]?.total_qty || 0);
          if (totalClaimed > orderedQty) {
            return {
              ok: false as const,
              status: 409,
              error: `Cumulative claim quantity (${totalClaimed}) exceeds ordered quantity (${orderedQty}).`,
            };
          }

          const refundAmount = hasExplicitRefundAmount
            ? Number(body.refundAmount)
            : Number(itemUnitPrice * claim.quantity || remainingBalance);

          if (existingRefund && existingRefund.status === "SUCCESS") {
            return {
              ok: true as const,
              mode: "ALREADY_SETTLED" as const,
              refundRecord: existingRefund,
              refundAmount: Number(existingRefund.amount),
            };
          }

          if (
            existingRefund &&
            existingRefund.status === "PENDING" &&
            Boolean(existingRefund.cfRefundId)
          ) {
            return {
              ok: true as const,
              mode: "ALREADY_SETTLED" as const,
              refundRecord: existingRefund,
              refundAmount: Number(existingRefund.amount),
            };
          }

          if (
            existingRefund &&
            existingRefund.status === "PENDING" &&
            existingRefund.gatewayResponse?.["inFlight"] === true &&
            existingRefund.gatewayResponse?.["timedOut"] !== true
          ) {
            return {
              ok: false as const,
              status: 409,
              error: "A refund for this damage claim is already in progress.",
            };
          }

          if (
            !Number.isFinite(refundAmount) ||
            refundAmount <= 0 ||
            refundAmount > remainingBalance
          ) {
            return {
              ok: false as const,
              status: 400,
              error: `Refund amount must be a valid positive number up to the remaining refundable balance (₹${remainingBalance}).`,
            };
          }

          const paymentRecord = await paymentRepo.getSuccessfulPaymentForOrder(order.id, client);
          const authoritativeMethod = paymentRecord?.method || order.paymentMethod;
          const authoritativeGateway = paymentRecord?.gatewayName;
          const isOnlineGateway = isOnlineCashfreeMethod(authoritativeMethod, authoritativeGateway);
          const isOfflineProvider =
            !isOnlineGateway &&
            isOfflineSettlementMethod(authoritativeMethod, authoritativeGateway);

          if (!isOnlineGateway && !isOfflineProvider) {
            return {
              ok: false as const,
              status: 400,
              error: `Unsupported original payment provider (${authoritativeMethod || "UNKNOWN"}) for automated refund. Process via authorized manual finance workflow.`,
            };
          }

          if (isOnlineGateway && !paymentRecord) {
            return {
              ok: false as const,
              status: 400,
              error:
                "Cannot issue online refund: no paid Cashfree payment record found for this order.",
            };
          }

          let refundRecord = existingRefund;
          if (!refundRecord) {
            refundRecord = await refundRepo.createRefundRecord(
              {
                id: `rfnd_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
                orderId: order.id,
                paymentId: paymentRecord?.id || null,
                cfRefundId: null,
                amount: refundAmount,
                currency: "INR",
                reason: `Damage claim refund exception: ${adminNotes || "Replacement unavailable"}`,
                status: isOnlineGateway ? "PENDING" : "SUCCESS",
                gatewayReference: isOnlineGateway ? null : `OFFLINE-COD-CLAIM-${Date.now()}`,
                gatewayResponse: isOnlineGateway
                  ? { idempotencyKey, inFlight: true, timedOut: false }
                  : { idempotencyKey },
                initiatedBy: validAdminId,
                initiatedByRole: auth.user.role,
              },
              client,
            );
          } else {
            refundRecord =
              (await refundRepo.updateRefundStatus(
                refundRecord.id,
                {
                  status: isOnlineGateway ? "PENDING" : "SUCCESS",
                  gatewayResponse: {
                    ...(refundRecord.gatewayResponse || {}),
                    idempotencyKey,
                    ...(isOnlineGateway ? { inFlight: true, timedOut: false } : {}),
                  },
                },
                client,
              )) || refundRecord;
          }

          if (!isOnlineGateway) {
            await claimsRepo.updateDamageClaimStatus(
              claim.id,
              {
                status: "REFUNDED",
                resolutionType: "REFUND_EXCEPTION",
                adminNotes: `Refund exception approved (₹${refundAmount}): ${adminNotes}`,
                reviewedBy: validAdminId,
              },
              client,
            );
            return {
              ok: true as const,
              mode: "ALREADY_SETTLED" as const,
              refundRecord,
              refundAmount,
            };
          }

          return {
            ok: true as const,
            mode: "CALL_GATEWAY" as const,
            refundRecord,
            refundAmount,
            gatewayOrderId: paymentRecord?.cfOrderId || order.id,
          };
        });

        if (!claimReserve.ok) {
          return jsonResponse(claimReserve.status, {
            success: false,
            error: claimReserve.error,
          });
        }

        let refundRecord: refundRepo.StoredRefundRecord = claimReserve.refundRecord;
        const refundAmount = claimReserve.refundAmount;

        if (claimReserve.mode === "CALL_GATEWAY") {
          const cfRes = await createCashfreeRefund({
            orderId: claimReserve.gatewayOrderId,
            refundId: idempotencyKey,
            refundAmount,
            refundNote: `Damage claim refund exception (${claim.id})`,
          });

          const rawCfStatus = String(cfRes.data?.refundStatus || "").toUpperCase();
          if (
            !cfRes.success ||
            !cfRes.data ||
            rawCfStatus === "FAILED" ||
            rawCfStatus === "CANCELLED"
          ) {
            const errMsg =
              cfRes.error || `Cashfree returned refund status ${rawCfStatus || "FAILED"}.`;
            const nextStatus: refundRepo.StoredRefundRecord["status"] = cfRes.timedOut
              ? "PENDING"
              : rawCfStatus === "CANCELLED"
                ? "CANCELLED"
                : "FAILED";

            const savedFailed = await withTransaction(async (client) => {
              await client.query(
                "SELECT id FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
                [order.id],
              );
              return refundRepo.updateRefundStatus(
                refundRecord.id,
                {
                  status: nextStatus,
                  cfRefundId: cfRes.data?.cfRefundId || null,
                  failureReason: errMsg,
                  gatewayResponse: {
                    ...(cfRes.data?.rawResponse || {}),
                    idempotencyKey,
                    inFlight: false,
                    timedOut: Boolean(cfRes.timedOut),
                    error: errMsg,
                  },
                },
                client,
              );
            });

            return jsonResponse(cfRes.timedOut ? 504 : 502, {
              success: false,
              timedOut: Boolean(cfRes.timedOut),
              refundFailed: !cfRes.timedOut,
              error: errMsg || "Cashfree refund failed. Claim was not marked refunded.",
              refund: savedFailed || { ...refundRecord, status: nextStatus },
            });
          }

          const confirmedCfData = cfRes.data!;
          const claimReturnedOrderId = String(confirmedCfData.orderId || "").trim();
          const claimReturnedAmount = Number(confirmedCfData.refundAmount);
          const claimOrderMismatch =
            claimReturnedOrderId &&
            claimReserve.gatewayOrderId &&
            claimReturnedOrderId !== String(claimReserve.gatewayOrderId) &&
            String((confirmedCfData.rawResponse as any)?.order_id || "").trim() !==
              String(claimReserve.gatewayOrderId);
          const claimAmountMismatch =
            Number.isFinite(claimReturnedAmount) &&
            claimReturnedAmount > 0 &&
            Math.abs(claimReturnedAmount - refundAmount) > 0.01;
          if (claimOrderMismatch || claimAmountMismatch) {
            const mismatchReason = claimOrderMismatch
              ? `Cashfree refund response order mismatch (expected ${claimReserve.gatewayOrderId}).`
              : `Cashfree refund response amount mismatch (expected ₹${refundAmount}, got ₹${claimReturnedAmount}).`;
            const updatedMismatch = await withTransaction(async (client) => {
              return refundRepo.updateRefundStatus(
                refundRecord.id,
                {
                  status: "PENDING",
                  cfRefundId: confirmedCfData.cfRefundId || null,
                  failureReason: mismatchReason,
                  gatewayResponse: {
                    ...(confirmedCfData.rawResponse || {}),
                    idempotencyKey,
                    inFlight: false,
                    mismatch: true,
                    reviewRequired: true,
                    expectedAmount: refundAmount,
                    returnedRefundAmount: claimReturnedAmount,
                  },
                },
                client,
              );
            }).catch(() => null);
            await auditLogRepo
              .recordAuditLog({
                action: "DAMAGE_CLAIM_REFUND_MISMATCH",
                entityType: "DAMAGE_CLAIM",
                entityId: claim.id,
                actorId: auth.user.id,
                actorEmail: auth.user.email,
                actorRole: auth.user.role,
                details: {
                  orderId: order.id,
                  refundId: refundRecord.id,
                  expectedAmount: refundAmount,
                  claimReturnedAmount,
                  mismatchReason,
                },
              })
              .catch(() => {});
            return jsonResponse(502, {
              success: false,
              reviewRequired: true,
              error: mismatchReason,
              refund: updatedMismatch || refundRecord,
            });
          }
          const finalized = await withTransaction(async (client) => {
            await client.query(
              "SELECT id FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
              [order.id],
            );
            const updatedRef = await refundRepo.updateRefundStatus(
              refundRecord.id,
              {
                status: confirmedCfData.refundStatus,
                cfRefundId: confirmedCfData.cfRefundId || null,
                gatewayReference: confirmedCfData.refundArn || null,
                gatewayResponse: {
                  ...(confirmedCfData.rawResponse || {}),
                  idempotencyKey,
                },
              },
              client,
            );
            await claimsRepo.updateDamageClaimStatus(
              claim.id,
              {
                status: "REFUNDED",
                resolutionType: "REFUND_EXCEPTION",
                adminNotes: `Refund exception approved (₹${refundAmount}): ${adminNotes}`,
                reviewedBy: validAdminId,
              },
              client,
            );
            return updatedRef;
          });
          if (finalized) refundRecord = finalized;
        } else {
          // ALREADY_SETTLED (offline or pre-existing idempotent refund)
          await withTransaction(async (client) => {
            await claimsRepo.updateDamageClaimStatus(
              claim.id,
              {
                status: "REFUNDED",
                resolutionType: "REFUND_EXCEPTION",
                adminNotes: `Refund exception approved (₹${refundAmount}): ${adminNotes}`,
                reviewedBy: validAdminId,
              },
              client,
            );
          });
        }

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
          .catch(() => {});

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
      const claimId = safeDecodeURIComponent(rejectClaimMatch[1]!);
      if (claimId === null) {
        return jsonResponse(400, { success: false, error: "Invalid claim ID encoding." });
      }
      const body = await request.json().catch(() => ({}));
      const adminNotes = String(
        body.notes || body.reason || "Rejected by administrator upon inspection",
      ).trim();
      const validAdminId = await resolveDbUserId(auth.user);

      const rejectClaimLock = await withTransaction(async (client) => {
        const lockRes = await client.query<{ id: string; status: string }>(
          "SELECT id, status FROM damage_claims WHERE id = $1 LIMIT 1 FOR UPDATE;",
          [claimId],
        );
        if (!lockRes.rowCount || !lockRes.rows[0]) {
          return { ok: false as const, status: 404, error: "Damage claim not found." };
        }
        const curClaimStatus = String(lockRes.rows[0].status || "").toUpperCase();
        if (
          curClaimStatus === "APPROVED" ||
          curClaimStatus === "REFUNDED" ||
          curClaimStatus === "REPLACED" ||
          curClaimStatus === "REJECTED"
        ) {
          return {
            ok: false as const,
            status: 409,
            error: `Damage claim is already in terminal state '${curClaimStatus}'.`,
          };
        }
        await claimsRepo.updateDamageClaimStatus(
          lockRes.rows[0].id,
          {
            status: "REJECTED",
            resolutionType: "REJECTED",
            adminNotes,
            reviewedBy: validAdminId,
          },
          client,
        );
        return { ok: true as const, id: lockRes.rows[0].id };
      });
      if (!rejectClaimLock.ok) {
        return jsonResponse(rejectClaimLock.status, {
          success: false,
          error: rejectClaimLock.error,
        });
      }
      const claim = { id: rejectClaimLock.id };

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
        .catch(() => {});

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

    const decodedRepId = safeDecodeURIComponent(dispatchMatch[1] || "");
    if (decodedRepId === null) {
      return jsonResponse(400, { success: false, error: "Invalid replacement ID encoding." });
    }
    const replacementId = decodedRepId.trim();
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
      const validAdminId = await resolveDbUserId(auth.user);
      const dispatchNote =
        adminNotes || `Replacement dispatched via ${carrier} (AWB: ${trackingNumber})`;

      // F-06: Lock replacement row FOR UPDATE to prevent concurrent double-dispatch
      const dispatchTx = await withTransaction(async (client) => {
        const lockRep = await client.query<{ id: string; claim_id: string; status: string }>(
          "SELECT id, claim_id, status FROM replacements WHERE id = $1 FOR UPDATE;",
          [replacementId],
        );
        if (lockRep.rowCount === 0 || !lockRep.rows[0]) {
          return { ok: false as const, status: 404, error: "Replacement record not found." };
        }
        const rep = lockRep.rows[0];
        const repStatus = String(rep.status || "").toUpperCase();
        if (repStatus === "CANCELLED") {
          return {
            ok: false as const,
            status: 409,
            error: "Cannot dispatch a cancelled replacement.",
          };
        }
        if (repStatus === "DELIVERED" || repStatus === "DISPATCHED") {
          return {
            ok: false as const,
            status: 409,
            error: `Replacement package has already been ${repStatus.toLowerCase()}.`,
          };
        }
        // F-06: Ensure associated damage claim has not been refunded or rejected before dispatching
        const claimLock = await client.query<{ status: string }>(
          "SELECT status FROM damage_claims WHERE id = $1 LIMIT 1 FOR UPDATE;",
          [rep.claim_id],
        );
        if (claimLock.rowCount && claimLock.rows[0]) {
          const clStatus = String(claimLock.rows[0].status || "").toUpperCase();
          if (clStatus === "REFUNDED" || clStatus === "REJECTED") {
            return {
              ok: false as const,
              status: 409,
              error: `Cannot dispatch replacement for damage claim in status '${clStatus}'.`,
            };
          }
        }
        const updated = await claimsRepo.updateReplacementStatus(
          rep.id,
          {
            status: "DISPATCHED",
            carrier,
            trackingNumber,
            adminNotes: dispatchNote,
            dispatchedAt: new Date().toISOString(),
          },
          client,
        );
        await claimsRepo.updateDamageClaimStatus(
          rep.claim_id,
          {
            status: "REPLACED",
            resolutionType: "REPLACEMENT",
            adminNotes: dispatchNote,
            reviewedBy: validAdminId,
          },
          client,
        );
        return { ok: true as const, id: rep.id, claimId: rep.claim_id, updated };
      });
      if (!dispatchTx.ok) {
        return jsonResponse(dispatchTx.status, { success: false, error: dispatchTx.error });
      }
      const { updated } = dispatchTx;
      const replacement = { id: dispatchTx.id, claimId: dispatchTx.claimId };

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
      const refundId = safeDecodeURIComponent(approveRefundMatch[1]!);
      if (refundId === null) {
        return jsonResponse(400, { success: false, error: "Invalid refund ID encoding." });
      }
      const preRefund = await refundRepo.findRefundById(refundId);
      if (!preRefund) {
        return jsonResponse(404, { success: false, error: "Refund record not found." });
      }

      const idempotencyKey =
        (typeof preRefund.gatewayResponse?.["idempotencyKey"] === "string" &&
          preRefund.gatewayResponse["idempotencyKey"].trim()) ||
        `ref_${preRefund.id}`;

      // Step 1 (Lock-First): Acquire orders -> refunds FOR UPDATE before gateway call
      const reserveRes = await withTransaction(async (client) => {
        await client.query(
          "SELECT id FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
          [preRefund.orderId],
        );
        await client.query("SELECT id, status FROM refunds WHERE order_id = $1 FOR UPDATE;", [
          preRefund.orderId,
        ]);

        const lockedRefund = (await refundRepo.findRefundById(refundId, client)) || preRefund;
        if (
          lockedRefund.status === "SUCCESS" ||
          lockedRefund.status === "FAILED" ||
          lockedRefund.status === "CANCELLED"
        ) {
          return {
            ok: false as const,
            status: 409,
            error: `Refund is already in terminal state '${lockedRefund.status}'. Create a new refund attempt with a fresh idempotency key to retry.`,
          };
        }

        if (lockedRefund.status === "PENDING" && lockedRefund.cfRefundId) {
          return {
            ok: false as const,
            status: 409,
            error:
              "Refund has already been submitted to Cashfree and is awaiting gateway settlement.",
          };
        }

        if (
          lockedRefund.status === "PENDING" &&
          lockedRefund.gatewayResponse?.["inFlight"] === true &&
          lockedRefund.gatewayResponse?.["timedOut"] !== true
        ) {
          return {
            ok: false as const,
            status: 409,
            error: "Refund submission is already in progress with Cashfree.",
          };
        }

        const requestedAmount = roundCurrency(Number(lockedRefund.amount));
        if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
          return {
            ok: false as const,
            status: 400,
            error: "Refund amount must be greater than zero.",
          };
        }

        const paymentRecord = await paymentRepo.getSuccessfulPaymentForOrder(
          lockedRefund.orderId,
          client,
        );
        const totalPaid = roundCurrency(
          await paymentRepo.getTotalPaidAmountForOrder(lockedRefund.orderId, client),
        );
        if (!paymentRecord || totalPaid <= 0) {
          return {
            ok: false as const,
            status: 400,
            error:
              "Cannot process Cashfree refund: no successfully paid payment exists for this order.",
          };
        }
        if (!isOnlineCashfreeMethod(paymentRecord.method, paymentRecord.gatewayName)) {
          return {
            ok: false as const,
            status: 409,
            error:
              "Cannot process Cashfree API refund for an offline/COD payment. Record an offline settlement instead.",
          };
        }

        const totalCommitted = roundCurrency(
          await refundRepo.getTotalRefundedAmountForOrder(lockedRefund.orderId, client),
        );
        const selfCommitted =
          lockedRefund.status === "PENDING" || lockedRefund.status === "REQUESTED"
            ? requestedAmount
            : 0;
        const otherCommitted = Math.max(0, roundCurrency(totalCommitted - selfCommitted));
        const remainingBalance = Math.max(0, roundCurrency(totalPaid - otherCommitted));

        if (Math.round(requestedAmount * 100) > Math.round(remainingBalance * 100)) {
          return {
            ok: false as const,
            status: 400,
            error: `Requested refund (₹${requestedAmount}) exceeds remaining refundable balance (₹${remainingBalance}).`,
          };
        }

        if (
          lockedRefund.status !== "PENDING" ||
          lockedRefund.gatewayResponse?.["timedOut"] === true
        ) {
          await refundRepo.updateRefundStatus(
            lockedRefund.id,
            {
              status: "PENDING",
              gatewayResponse: {
                ...(lockedRefund.gatewayResponse || {}),
                idempotencyKey,
                inFlight: true,
                timedOut: false,
              },
            },
            client,
          );
        }

        return {
          ok: true as const,
          refund: lockedRefund,
          requestedAmount,
          totalPaid,
          otherCommitted,
          gatewayOrderId: paymentRecord.cfOrderId || lockedRefund.orderId,
        };
      });

      if (!reserveRes.ok) {
        return jsonResponse(reserveRes.status, { success: false, error: reserveRes.error });
      }

      const { refund, requestedAmount, totalPaid, otherCommitted, gatewayOrderId } = reserveRes;

      const cfRes = await createCashfreeRefund({
        orderId: gatewayOrderId,
        refundId: idempotencyKey,
        refundAmount: requestedAmount,
        refundNote: refund.reason,
      });

      if (!cfRes.success || !cfRes.data) {
        const nextFailureStatus: refundRepo.StoredRefundRecord["status"] = cfRes.timedOut
          ? "PENDING"
          : "FAILED";
        const saved = await withTransaction(async (client) => {
          await client.query(
            "SELECT id FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
            [refund.orderId],
          );
          return refundRepo.updateRefundStatus(
            refund.id,
            {
              status: nextFailureStatus,
              failureReason: cfRes.error || "Cashfree refund gateway error.",
              gatewayResponse: {
                ...(refund.gatewayResponse || {}),
                idempotencyKey,
                inFlight: false,
                timedOut: Boolean(cfRes.timedOut),
                error: cfRes.error || "Cashfree refund failed",
              },
            },
            client,
          );
        });
        return jsonResponse(cfRes.timedOut ? 504 : 502, {
          success: false,
          timedOut: Boolean(cfRes.timedOut),
          refundFailed: !cfRes.timedOut,
          error: cfRes.error || "Cashfree refund gateway error.",
          refund: saved,
        });
      }

      const rawGatewayStatus = String(cfRes.data.refundStatus || "PENDING").toUpperCase();
      // Validate gateway response matches requested orderId and refundAmount (within 1 paise)
      if (
        cfRes.data.orderId &&
        String(cfRes.data.orderId).trim() !== String(gatewayOrderId).trim()
      ) {
        await auditLogRepo
          .recordAuditLog({
            action: "REFUND_RESPONSE_MISMATCH",
            entityType: "REFUND",
            entityId: refund.id,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: {
              orderId: refund.orderId,
              expectedOrderId: gatewayOrderId,
              reason: "orderId",
            },
          })
          .catch(() => {});
        return jsonResponse(502, {
          success: false,
          error: "Cashfree refund response orderId mismatch flagged for manual review.",
        });
      }
      if (cfRes.data.refundAmount !== undefined && cfRes.data.refundAmount !== null) {
        const returnedPaise = Math.round(Number(cfRes.data.refundAmount) * 100);
        const requestedPaise = Math.round(requestedAmount * 100);
        if (!Number.isFinite(returnedPaise) || Math.abs(returnedPaise - requestedPaise) > 0) {
          await auditLogRepo
            .recordAuditLog({
              action: "REFUND_RESPONSE_MISMATCH",
              entityType: "REFUND",
              entityId: refund.id,
              actorId: auth.user.id,
              actorEmail: auth.user.email,
              actorRole: auth.user.role,
              details: { orderId: refund.orderId, requestedPaise, returnedPaise, reason: "amount" },
            })
            .catch(() => {});
          return jsonResponse(502, {
            success: false,
            error: "Cashfree refund response amount mismatch flagged for manual review.",
          });
        }
      }
      const finalStatus: "SUCCESS" | "PENDING" | "FAILED" | "CANCELLED" =
        rawGatewayStatus === "SUCCESS"
          ? "SUCCESS"
          : rawGatewayStatus === "FAILED"
            ? "FAILED"
            : rawGatewayStatus === "CANCELLED"
              ? "CANCELLED"
              : "PENDING";

      const isFullRefund =
        finalStatus === "SUCCESS" &&
        Math.round(otherCommitted * 100) + Math.round(requestedAmount * 100) >=
          Math.round(totalPaid * 100);

      const updated = await withTransaction(async (client) => {
        await client.query(
          "SELECT id FROM orders WHERE id = $1 OR order_number = $1 LIMIT 1 FOR UPDATE;",
          [refund.orderId],
        );
        const updRef = await refundRepo.updateRefundStatus(
          refund.id,
          {
            status: finalStatus,
            cfRefundId: (cfRes.data!.cfRefundId || refund.cfRefundId) ?? null,
            gatewayReference: cfRes.data!.refundArn || null,
            gatewayResponse: {
              ...(cfRes.data!.rawResponse || {}),
              idempotencyKey,
            },
            failureReason:
              finalStatus === "FAILED" || finalStatus === "CANCELLED"
                ? `Cashfree reported refund status ${finalStatus}.`
                : null,
          },
          client,
        );
        if (isFullRefund) {
          await orderRepo.updateOrderStatusInDb(
            refund.orderId,
            {
              paymentStatus: "REFUNDED",
              adminNotes: `Full refund completed via Cashfree (${refund.id}).`,
              _allowManualPaymentStatus: true,
            } as any,
            client,
          );
        }
        return updRef;
      });

      if (finalStatus === "FAILED" || finalStatus === "CANCELLED") {
        await auditLogRepo
          .recordAuditLog({
            action: "REFUND_GATEWAY_REJECTED",
            entityType: "REFUND",
            entityId: refund.id,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: { orderId: refund.orderId, amount: requestedAmount, status: finalStatus },
          })
          .catch(() => {});
        return jsonResponse(502, {
          success: false,
          error: `Cashfree refund was ${finalStatus.toLowerCase()}.`,
          refund: updated,
        });
      }

      await auditLogRepo
        .recordAuditLog({
          action: "REFUND_APPROVED_BY_ADMIN",
          entityType: "REFUND",
          entityId: refund.id,
          actorId: auth.user.id,
          actorEmail: auth.user.email,
          actorRole: auth.user.role,
          details: {
            orderId: refund.orderId,
            amount: requestedAmount,
            status: finalStatus,
            isFullRefund,
          },
        })
        .catch(() => {});

      return jsonResponse(200, {
        success: true,
        message:
          finalStatus === "SUCCESS"
            ? isFullRefund
              ? "Full refund completed via Cashfree."
              : "Partial refund completed via Cashfree."
            : "Refund submitted to Cashfree and awaiting settlement.",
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
      const paymentId = safeDecodeURIComponent(adminPaymentDetailMatch[1]!);
      if (paymentId === null) {
        return jsonResponse(400, { success: false, error: "Invalid payment ID encoding." });
      }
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
      const paymentId = safeDecodeURIComponent(adminPaymentReconcileMatch[1]!);
      if (paymentId === null) {
        return jsonResponse(400, { success: false, error: "Invalid payment ID encoding." });
      }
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

      const supportedActions = new Set([
        "VERIFY_OFFLINE_SETTLEMENT",
        "FLAG_UNRESOLVED",
        "RESET_PENDING",
        "RETRY_RECONCILIATION",
        "VERIFY_GATEWAY",
      ]);
      if (!supportedActions.has(action)) {
        return jsonResponse(400, {
          success: false,
          error: `Unsupported reconciliation action: ${action}`,
        });
      }

      const isCashfreeOnline = isOnlineCashfreeMethod(detail.paymentMethod, detail.gateway);
      const isSyntheticId = detail.id.startsWith("pay-") || paymentId.startsWith("pay-");
      const effectiveRef = settlementRef || detail.transactionRef || detail.paymentId;

      const writeReconcileAuditLog = async (params: {
        paymentRecordId?: string | undefined;
        settlementRefUsed?: string | null | undefined;
        verifiedWithCashfree: boolean;
        cfPaymentId?: string | null | undefined;
        previousStatus?: string | undefined;
        newStatus?: string | undefined;
        outcome?: string | undefined;
        error?: string | undefined;
      }) => {
        await auditLogRepo
          .recordAuditLog({
            action: "PAYMENT_RECONCILED",
            entityType: "ORDER",
            entityId: detail.orderId,
            actorId: auth.user.id,
            actorEmail: auth.user.email,
            actorRole: auth.user.role,
            details: {
              paymentId: params.paymentRecordId || detail.id,
              action,
              notes,
              settlementRef: params.settlementRefUsed || effectiveRef,
              verifiedWithCashfree: params.verifiedWithCashfree,
              cfPaymentId: params.cfPaymentId ?? null,
              previousStatus: params.previousStatus ?? detail.paymentStatus,
              newStatus: params.newStatus ?? detail.paymentStatus,
              ...(params.outcome ? { outcome: params.outcome } : {}),
              ...(params.error ? { error: params.error } : {}),
            },
          })
          .catch(() => {});
      };

      const respondFromLockReconcile = async (
        res: paymentRepo.ReconcilePaymentResult,
        opts: { verifiedWithCashfree?: boolean; cfPaymentId?: string | null } = {},
      ) => {
        if (!res.success) {
          if (res.notFound) {
            return jsonResponse(404, {
              success: false,
              error: res.error || "Payment transaction not found.",
            });
          }
          if (res.ineligibleOfflineMethod) {
            return jsonResponse(400, {
              success: false,
              error:
                res.error ||
                "Offline settlement override cannot mark an online Cashfree or non-offline payment as PAID.",
            });
          }
          await writeReconcileAuditLog({
            paymentRecordId: res.paymentId,
            verifiedWithCashfree: Boolean(opts.verifiedWithCashfree),
            cfPaymentId: opts.cfPaymentId,
            previousStatus: res.previousStatus,
            newStatus: res.newStatus,
            outcome: "REJECTED",
            error: res.error,
          });
          return jsonResponse(409, {
            success: false,
            error: res.error || "Reconciliation transition rejected.",
          });
        }

        if (res.alreadyPaid && res.newStatus === "PAID") {
          return jsonResponse(200, {
            success: true,
            duplicate: true,
            status: "PAID",
            message: "Payment is already reconciled and verified as PAID.",
          });
        }

        await writeReconcileAuditLog({
          paymentRecordId: res.paymentId,
          settlementRefUsed: res.paymentRecord?.transactionRef || effectiveRef,
          verifiedWithCashfree: Boolean(opts.verifiedWithCashfree),
          cfPaymentId: opts.cfPaymentId,
          previousStatus: res.previousStatus,
          newStatus: res.newStatus,
        });

        return jsonResponse(200, {
          success: true,
          status: res.newStatus || "PENDING",
          message: "Payment reconciliation saved successfully.",
        });
      };

      if (
        action === "VERIFY_OFFLINE_SETTLEMENT" ||
        action === "FLAG_UNRESOLVED" ||
        action === "RESET_PENDING"
      ) {
        const lockRes = await paymentRepo.reconcilePaymentWithRowLock({
          paymentId: detail.id,
          orderId: detail.orderId,
          action,
          isSynthetic: isSyntheticId,
          transactionRef: effectiveRef,
          environment: detail.environment || "sandbox",
          notes,
        });
        return respondFromLockReconcile(lockRes);
      }

      // RETRY_RECONCILIATION or VERIFY_GATEWAY
      if (!isCashfreeOnline) {
        const noopRes = await paymentRepo.reconcilePaymentWithRowLock({
          paymentId: detail.id,
          orderId: detail.orderId,
          action: "NOOP_PENDING",
          isSynthetic: isSyntheticId,
          environment: detail.environment || "sandbox",
          notes,
        });
        return respondFromLockReconcile(noopRes, { verifiedWithCashfree: false });
      }

      const gatewayOrderId = detail.cfOrderId || detail.orderId;
      if (!gatewayOrderId) {
        return jsonResponse(400, {
          success: false,
          error: "Missing Cashfree order reference for gateway verification.",
        });
      }

      const cfPayRes = await getCashfreeOrderPayments(gatewayOrderId);
      if (!cfPayRes.success) {
        return jsonResponse(cfPayRes.timedOut ? 504 : 502, {
          success: false,
          error: cfPayRes.error || "Unable to verify payment status with Cashfree.",
        });
      }

      const gwPayments = cfPayRes.payments || [];
      const matchedGwPay =
        gwPayments.find((p) => p.paymentStatus === "SUCCESS") ||
        (detail.cfPaymentId
          ? gwPayments.find((p) => p.cfPaymentId === detail.cfPaymentId)
          : undefined) ||
        gwPayments[0];

      if (!matchedGwPay) {
        const cfOrdRes = await getCashfreeOrder(gatewayOrderId);
        if (!cfOrdRes.success) {
          return jsonResponse(cfOrdRes.timedOut ? 504 : 502, {
            success: false,
            error: cfOrdRes.error || "Unable to retrieve Cashfree order status.",
          });
        }
        const ordSt = String(cfOrdRes.order?.orderStatus || "").toUpperCase();
        if (ordSt === "EXPIRED" || ordSt === "TERMINATED") {
          const failRes = await paymentRepo.reconcilePaymentWithRowLock({
            paymentId: detail.id,
            orderId: detail.orderId,
            action: "GATEWAY_FAILURE",
            isSynthetic: isSyntheticId,
            gatewayResponse: cfOrdRes.order?.rawResponse || null,
            environment: detail.environment || "sandbox",
            notes,
            failureReason: `Cashfree order status is ${ordSt}`,
          });
          return respondFromLockReconcile(failRes, { verifiedWithCashfree: true });
        }

        const pendingRes = await paymentRepo.reconcilePaymentWithRowLock({
          paymentId: detail.id,
          orderId: detail.orderId,
          action: "NOOP_PENDING",
          isSynthetic: isSyntheticId,
          environment: detail.environment || "sandbox",
          notes,
        });
        return respondFromLockReconcile(pendingRes, { verifiedWithCashfree: true });
      }

      if (matchedGwPay.paymentStatus === "SUCCESS") {
        const txnRefUsed = matchedGwPay.bankReference || matchedGwPay.cfPaymentId || effectiveRef;
        const captureRes = await paymentRepo.capturePaymentWithRowLock({
          paymentId: detail.id,
          orderId: detail.orderId,
          cfPaymentId: matchedGwPay.cfPaymentId,
          gatewayOrderId: matchedGwPay.orderId,
          expectedGatewayOrderId: gatewayOrderId,
          gatewayCurrency: matchedGwPay.paymentCurrency,
          gatewayAmount: matchedGwPay.paymentAmount,
          requireStrictGatewayFields: true,
          isSynthetic: isSyntheticId,
          transactionRef: txnRefUsed,
          gatewayResponse: matchedGwPay.rawResponse || null,
          environment: detail.environment || "sandbox",
          bankReference: matchedGwPay.bankReference || null,
          paymentMethodType: matchedGwPay.paymentMethod || null,
          paymentCompletionTime: matchedGwPay.paymentTime || null,
          adminNotesNote: notes
            ? `Verified via Cashfree PG reconciliation (Payment ID: ${matchedGwPay.cfPaymentId || "N/A"}): ${notes}`
            : undefined,
        });

        if (!captureRes.success) {
          if (captureRes.error === "Order not found" || captureRes.error === "Payment not found") {
            return jsonResponse(404, {
              success: false,
              error: captureRes.error,
            });
          }
          await writeReconcileAuditLog({
            paymentRecordId: captureRes.paymentId,
            settlementRefUsed: txnRefUsed,
            verifiedWithCashfree: true,
            cfPaymentId: matchedGwPay.cfPaymentId || null,
            previousStatus: captureRes.previousStatus,
            newStatus: captureRes.newStatus,
            outcome: "REJECTED_FOR_REVIEW",
            error: captureRes.error,
          });
          return jsonResponse(409, {
            success: false,
            error: captureRes.error || "Cashfree payment reconciliation rejected.",
          });
        }

        if (captureRes.alreadyPaid) {
          return jsonResponse(200, {
            success: true,
            duplicate: true,
            status: "PAID",
            message: "Payment is already reconciled and verified as PAID.",
          });
        }

        await writeReconcileAuditLog({
          paymentRecordId: captureRes.paymentId,
          settlementRefUsed: txnRefUsed,
          verifiedWithCashfree: true,
          cfPaymentId: matchedGwPay.cfPaymentId || null,
          previousStatus: captureRes.previousStatus,
          newStatus: captureRes.newStatus || "PAID",
        });

        return jsonResponse(200, {
          success: true,
          status: captureRes.newStatus || "PAID",
          message: "Payment reconciliation saved successfully.",
        });
      }

      if (["FAILED", "CANCELLED", "EXPIRED", "USER_DROPPED"].includes(matchedGwPay.paymentStatus)) {
        const failRes = await paymentRepo.reconcilePaymentWithRowLock({
          paymentId: detail.id,
          orderId: detail.orderId,
          action: "GATEWAY_FAILURE",
          isSynthetic: isSyntheticId,
          gatewayResponse: matchedGwPay.rawResponse || null,
          environment: detail.environment || "sandbox",
          notes,
          failureReason: `Cashfree payment status is ${matchedGwPay.paymentStatus}`,
        });
        return respondFromLockReconcile(failRes, {
          verifiedWithCashfree: true,
          cfPaymentId: matchedGwPay.cfPaymentId || null,
        });
      }

      const pendingRes = await paymentRepo.reconcilePaymentWithRowLock({
        paymentId: detail.id,
        orderId: detail.orderId,
        action: "NOOP_PENDING",
        isSynthetic: isSyntheticId,
        environment: detail.environment || "sandbox",
        notes,
      });
      return respondFromLockReconcile(pendingRes, {
        verifiedWithCashfree: true,
        cfPaymentId: matchedGwPay.cfPaymentId || null,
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
    const evidenceId = safeDecodeURIComponent(adminEvidenceMatch[1]!);
    if (evidenceId === null) {
      return jsonResponse(400, { success: false, error: "Invalid evidence ID encoding." });
    }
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
      const safeInlineImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
      const rawMime = String(payload.mimeType || "")
        .trim()
        .toLowerCase();
      const allowInline = safeInlineImageTypes.has(rawMime);
      return new Response(new Uint8Array(payload.buffer), {
        status: 200,
        headers: {
          ...getCorsHeaders(request),
          "Content-Type": allowInline ? rawMime : "application/octet-stream",
          "Content-Disposition": `${allowInline ? "inline" : "attachment"}; filename="${safeName}"`,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox",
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
