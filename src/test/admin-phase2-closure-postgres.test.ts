import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closePool, query } from "../server/db";
import * as userRepo from "../server/db/repositories/userRepository";
import * as sessionRepo from "../server/db/repositories/sessionRepository";
import * as orderRepo from "../server/db/repositories/orderRepository";
import * as paymentRepo from "../server/db/repositories/paymentRepository";
import * as refundRepo from "../server/db/repositories/refundRepository";
import * as claimsRepo from "../server/db/repositories/claimsRepository";
import * as cashfreeClient from "../server/payments/cashfreeClient";
import { hashPassword, sha256 } from "../server/crypto";
import { handlePaymentsFetchApi } from "../server/paymentsApi";

describe("Admin Phase 2 Closure PostgreSQL 17 Real Concurrency & Monotonicity Suite", () => {
  const ts = Date.now();
  const adminId = `adm_p2c_${ts}`;
  const adminEmail = `admin.p2c.${ts}@hvvertex.in`;
  const adminToken = `adm_p2c_tok_${ts}`;
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${adminToken}`,
  };

  beforeAll(async () => {
    const pwHash = await hashPassword(`AdminPass!${ts}`);
    await userRepo.createUser({
      id: adminId,
      name: "Admin Closure Tester",
      email: adminEmail,
      phone: "+91 98765 00099",
      role: "ADMIN",
      passwordHash: pwHash,
      isActive: true,
      mfaEnabled: true,
      emailVerified: true,
    });
    await sessionRepo.createSession({
      id: `sess_adm_p2c_${ts}`,
      userId: adminId,
      tokenHash: sha256(adminToken),
      role: "ADMIN",
      expiresAt: new Date(Date.now() + 3600_000),
    });
  });

  afterAll(async () => {
    await closePool();
  });

  async function seedPaidOnlineOrder(suffix: string, amount = 500) {
    const orderId = `ord_p2c_${suffix}_${ts}`;
    const paymentId = `pay_p2c_${suffix}_${ts}`;
    const cfOrderId = `CF-P2C-${suffix}-${ts}`;
    await query(
      `INSERT INTO orders (
        id, order_number, customer_id, customer_name, customer_email, customer_phone,
        order_status, payment_status, subtotal, shipping_fee, tax_amount, discount_amount, total_amount,
        payment_method, shipping_recipient, shipping_phone, shipping_line1, shipping_city, shipping_state, shipping_postal_code, shipping_country,
        created_at, updated_at
      ) VALUES (
        $1, $2, NULL, 'Buyer', 'buyer@example.com', '9876543210',
        'CONFIRMED', 'PAID', $3, 0, 0, 0, $3,
        'CASHFREE', 'Buyer', '9876543210', 'Plot 1', 'Bengaluru', 'Karnataka', '560058', 'India',
        NOW(), NOW()
      );`,
      [orderId, `HV-P2C-${suffix}-${ts}`, amount],
    );
    await query(
      `INSERT INTO payments (
        id, order_id, customer_id, method, amount, status, cf_order_id, cf_payment_id, currency, gateway_name, created_at, updated_at
      ) VALUES (
        $1, $2, NULL, 'CASHFREE', $3, 'PAID', $4, $5, 'INR', 'CASHFREE', NOW(), NOW()
      );`,
      [paymentId, orderId, amount, cfOrderId, `cf_pay_${suffix}_${ts}`],
    );
    return { orderId, paymentId, cfOrderId, amount };
  }

  it("serializes concurrent /api/admin/cancellations/:id/approve calls via orders FOR UPDATE with a single refund & single gateway call", async () => {
    const { orderId, cfOrderId, amount } = await seedPaidOnlineOrder("cnc", 600);
    const cancelReq = await claimsRepo.createCancellationRequest({
      id: `cnc_p2c_${ts}`,
      orderId,
      reason: "Concurrent admin approval check",
    });

    const cfSpy = vi.spyOn(cashfreeClient, "createCashfreeRefund").mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 40));
      return {
        success: true,
        data: {
          cfRefundId: `cf_ref_cnc_p2c_${ts}`,
          refundId: `ref_cancel_${orderId}`,
          orderId: cfOrderId,
          refundAmount: amount,
          refundCurrency: "INR",
          refundStatus: "SUCCESS",
          rawResponse: {},
        },
      };
    });

    const req = () =>
      new Request(`http://localhost:3001/api/admin/cancellations/${cancelReq.id}/approve`, {
        method: "POST",
        headers: authHeaders,
      });

    const [r1, r2] = await Promise.all([
      handlePaymentsFetchApi(req()),
      handlePaymentsFetchApi(req()),
    ]);
    const statuses = [r1?.status, r2?.status].sort();
    expect(statuses).toEqual([200, 409]);
    expect(cfSpy).toHaveBeenCalledTimes(1);
    cfSpy.mockRestore();

    const refunds = await refundRepo.findRefundsByOrderId(orderId);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]?.status).toBe("SUCCESS");
    const finalOrder = await orderRepo.findOrderById(orderId);
    expect(finalOrder.order?.orderStatus).toBe("CANCELLED");
    expect(finalOrder.order?.paymentStatus).toBe("REFUNDED");
  });

  it("prevents concurrent damage-claim REFUND_EXCEPTION + standalone refund approval from over-refunding an order", async () => {
    const { orderId, cfOrderId } = await seedPaidOnlineOrder("bal", 500);
    await query(
      `INSERT INTO order_items (id, order_id, product_name, variant_name, sku, quantity, unit_price, line_total)
       VALUES ($1, $2, 'Part X', 'Standard', 'SKU-PX', 1, 500, 500);`,
      [`oi_p2c_${ts}`, orderId],
    );
    const claim = await claimsRepo.createDamageClaim({
      id: `clm_p2c_${ts}`,
      orderId,
      orderItemId: `oi_p2c_${ts}`,
      quantity: 1,
      description: "Damaged piece",
    });
    const standaloneRefund = await refundRepo.createRefundRecord({
      id: `rfnd_std_p2c_${ts}`,
      orderId,
      amount: 350,
      reason: "Partial goodwill refund",
      status: "REQUESTED",
      initiatedBy: adminId,
      initiatedByRole: "ADMIN",
    });

    const cfSpy = vi
      .spyOn(cashfreeClient, "createCashfreeRefund")
      .mockImplementation(async (inp) => {
        await new Promise((r) => setTimeout(r, 35));
        return {
          success: true,
          data: {
            cfRefundId: `cf_ref_${inp.refundId}`,
            refundId: inp.refundId,
            orderId: cfOrderId,
            refundAmount: inp.refundAmount,
            refundCurrency: "INR",
            refundStatus: "SUCCESS",
            rawResponse: {},
          },
        };
      });

    // Claim asks for 300 while standalone asks for 350 on a 500 order -> total committed must never exceed 500!
    const [resClaim, resStd] = await Promise.all([
      handlePaymentsFetchApi(
        new Request(`http://localhost:3001/api/admin/damage-claims/${claim.id}/approve`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ resolutionType: "REFUND_EXCEPTION", refundAmount: 300 }),
        }),
      ),
      handlePaymentsFetchApi(
        new Request(`http://localhost:3001/api/admin/refunds/${standaloneRefund.id}/approve`, {
          method: "POST",
          headers: authHeaders,
        }),
      ),
    ]);
    cfSpy.mockRestore();

    const codes = [resClaim?.status, resStd?.status].sort();
    expect(codes).toEqual([200, 400]);

    const committed = await refundRepo.getTotalRefundedAmountForOrder(orderId);
    expect(committed).toBeLessThanOrEqual(500);
  });

  it("keeps refund PENDING on gateway timeout in PG17 and enforces monotonic terminal protection", async () => {
    const { orderId } = await seedPaidOnlineOrder("to", 400);
    const stdRef = await refundRepo.createRefundRecord({
      id: `rfnd_to_pg_${ts}`,
      orderId,
      amount: 400,
      reason: "Timeout test",
      status: "REQUESTED",
      initiatedBy: adminId,
      initiatedByRole: "ADMIN",
    });

    const toSpy = vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValueOnce({
      success: false,
      timedOut: true,
      error: "Gateway read timeout",
    });
    const toRes = await handlePaymentsFetchApi(
      new Request(`http://localhost:3001/api/admin/refunds/${stdRef.id}/approve`, {
        method: "POST",
        headers: authHeaders,
      }),
    );
    toSpy.mockRestore();
    expect(toRes?.status).toBe(504);

    const afterTimeout = await refundRepo.findRefundById(stdRef.id);
    expect(afterTimeout?.status).toBe("PENDING");

    // Promote to SUCCESS then verify downgrade to PENDING or FAILED is rejected cleanly
    await refundRepo.transitionRefundStatusWithLock(stdRef.id, { status: "SUCCESS" });
    const downgrade = await refundRepo.transitionRefundStatusWithLock(stdRef.id, {
      status: "PENDING",
    });
    expect(downgrade.ignored).toBe(true);
    expect(downgrade.refund?.status).toBe("SUCCESS");
  });
});
