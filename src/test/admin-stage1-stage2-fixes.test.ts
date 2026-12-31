import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "../server/db";
import * as couponRepo from "../server/db/repositories/couponRepository";
import * as refundRepo from "../server/db/repositories/refundRepository";
import * as claimsRepo from "../server/db/repositories/claimsRepository";
import * as orderRepo from "../server/db/repositories/orderRepository";
import * as paymentRepo from "../server/db/repositories/paymentRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import * as sessionRepo from "../server/db/repositories/sessionRepository";
import * as addressRepo from "../server/db/repositories/addressRepository";
import * as quoteRepo from "../server/db/repositories/quoteRepository";
import * as shipmentRepo from "../server/db/repositories/shipmentRepository";
import * as catalogRepo from "../server/db/repositories/catalogRepository";
import * as auditLogRepo from "../server/db/repositories/auditLogRepository";
import * as cashfreeClient from "../server/payments/cashfreeClient";
import * as authMiddleware from "../server/middleware/authMiddleware";
import { handlePaymentsFetchApi } from "../server/paymentsApi";
import { handleAdminModulesFetchApi } from "../server/adminModulesApi";
import { handleAddressAuditFetchApi } from "../server/addressAuditApi";
import { handleFetchApi } from "../server/ordersApi";
import * as adminApi from "../admin/services/adminApi";

describe("Stage 1 & Stage 2 Admin Fixes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue({} as any);
    vi.spyOn(dbModule, "query").mockResolvedValue({ rowCount: 0, rows: [] } as any);
    vi.spyOn(dbModule, "adminQuery").mockResolvedValue({ rowCount: 0, rows: [] } as any);
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) =>
      fn({
        query: vi.fn(async (sql: string) => {
          if (/FROM order_items WHERE id = \$1/i.test(sql))
            return { rowCount: 1, rows: [{ quantity: 5 }] };
          if (/COALESCE\(SUM\(quantity\), 0\)/i.test(sql))
            return { rowCount: 1, rows: [{ total_qty: 1 }] };
          return { rowCount: 0, rows: [] };
        }),
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // 1a. free_shipping coupon fix
  // =========================================================================
  describe("1a. couponRepository free_shipping discountAmount", () => {
    it("returns discountAmount = 0 and shippingFee = 0 for free_shipping coupons", async () => {
      vi.spyOn(dbModule, "query").mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "coup_fs_1",
            code: "FREESHIP",
            campaign_name: "Free Shipping Promo",
            category: "regular",
            promotion_type: "standard",
            is_unlimited: true,
            discount_type: "free_shipping",
            discount_value: 0,
            min_order_amount: 0,
            max_discount_amount: null,
            total_uses_limit: 999999999,
            per_customer_limit: 10,
            times_used: 0,
            valid_from: new Date(Date.now() - 86400_000).toISOString(),
            valid_until: new Date(Date.now() + 86400_000).toISOString(),
            allowed_categories: "[]",
            eligible_products: "[]",
            customer_restrictions: "[]",
            status: "active",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
      } as any);

      const res = await couponRepo.validateCouponForOrder({
        code: "FREESHIP",
        subtotal: 500,
        shippingFee: 49,
      });

      expect(res.valid).toBe(true);
      expect(res.freeShipping).toBe(true);
      expect(res.shippingFee).toBe(0);
      expect(res.discountAmount).toBe(0);
      expect(res.finalTotal).toBe(500);
    });
  });

  // =========================================================================
  // 1b. Refund idempotency separation
  // =========================================================================
  describe("1b. refund idempotency separation", () => {
    it("stores ref_claim_ key in gatewayResponse.idempotencyKey and keeps cfRefundId null until Cashfree returns one", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_adm" } as any,
        user: { id: "adm_1", email: "admin@hvvertex.in", role: "ADMIN" } as any,
      });
      vi.spyOn(userRepo, "findUserById").mockResolvedValue({
        id: "adm_1",
        email: "admin@hvvertex.in",
      } as any);
      vi.spyOn(claimsRepo, "findDamageClaimById").mockResolvedValue({
        id: "clm_sep_1",
        orderId: "ord_sep_1",
        orderItemId: "item_1",
        quantity: 1,
        status: "PENDING_INSPECTION",
      } as any);
      vi.spyOn(orderRepo, "findOrderById").mockResolvedValue({
        order: { id: "ord_sep_1", paymentMethod: "CASHFREE", totalAmount: 300, items: [] } as any,
      });
      vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValue(300);
      vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValue(0);
      const idempLookupSpy = vi
        .spyOn(refundRepo as any, "findRefundByIdempotencyKey")
        .mockResolvedValue(null);
      const createRefundSpy = vi
        .spyOn(refundRepo, "createRefundRecord")
        .mockImplementation(async (input: any) => ({
          ...input,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }));
      const updateRefundSpy = vi
        .spyOn(refundRepo, "updateRefundStatus")
        .mockResolvedValue({ id: "rfnd_sep_1", status: "PENDING" } as any);
      vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValue({
        cfOrderId: "CF_ORD_1",
      } as any);
      vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValue({
        success: true,
        data: {
          cfRefundId: "CF_REAL_REF_999",
          refundId: "ref_claim_clm_sep_1",
          orderId: "CF_ORD_1",
          refundAmount: 300,
          refundCurrency: "INR",
          refundStatus: "PENDING",
          refundArn: "ARN123",
          rawResponse: { cf_refund_id: "CF_REAL_REF_999" },
        },
      });
      vi.spyOn(claimsRepo, "updateDamageClaimStatus").mockResolvedValue({} as any);

      const req = new Request(
        "https://admin.hvvertex.in/api/admin/damage-claims/clm_sep_1/approve",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ resolutionType: "REFUND_EXCEPTION", refundAmount: 300 }),
        },
      );

      const res = await handlePaymentsFetchApi(req);
      expect(res?.status).toBe(200);
      expect(idempLookupSpy).toHaveBeenCalledWith("ref_claim_clm_sep_1", expect.anything());
      expect(createRefundSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          cfRefundId: null,
          gatewayResponse: expect.objectContaining({ idempotencyKey: "ref_claim_clm_sep_1" }),
        }),
        expect.anything(),
      );
      expect(updateRefundSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          cfRefundId: "CF_REAL_REF_999",
          gatewayResponse: expect.objectContaining({ idempotencyKey: "ref_claim_clm_sep_1" }),
        }),
        expect.anything(),
      );
    });
  });

  // =========================================================================
  // 1d. __cookie_session__ sentinel rejection in extractToken()
  // =========================================================================
  describe("1d. extractToken rejects __cookie_session__ sentinel", () => {
    it("ignores Bearer __cookie_session__ and falls back to cookie or null", () => {
      const reqNoCookie = new Request("https://admin.hvvertex.in/api/auth/me", {
        headers: { Authorization: "Bearer __cookie_session__" },
      });
      expect(authMiddleware.extractToken(reqNoCookie)).toBeNull();

      const reqXHeader = new Request("https://admin.hvvertex.in/api/auth/me", {
        headers: { "X-Session-Token": "__cookie_session__" },
      });
      expect(authMiddleware.extractToken(reqXHeader)).toBeNull();

      const reqWithCookie = new Request("https://admin.hvvertex.in/api/auth/me", {
        headers: {
          Authorization: "Bearer __cookie_session__",
          Cookie: "vertex_admin_session_token=real-cookie-tok",
        },
      });
      expect(authMiddleware.extractToken(reqWithCookie)).toBe("real-cookie-tok");
    });
  });

  // =========================================================================
  // 2. CRIT-08: Customer PATCH allowlist, role RBAC, session revocation, SUPER_ADMIN guards
  // =========================================================================
  describe("2. CRIT-08 RBAC & session revocation", () => {
    it("allowlists PATCH /api/customers/:id fields and revokes sessions on suspend", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_adm" } as any,
        user: { id: "adm_1", email: "admin@hvvertex.in", role: "ADMIN" } as any,
      });
      vi.spyOn(userRepo, "findUserById").mockResolvedValue({
        id: "cust_1",
        email: "cust@example.com",
        role: "CUSTOMER",
        status: "ACTIVE",
        isActive: true,
      } as any);
      const updateSpy = vi.spyOn(userRepo, "updateUserProfile").mockResolvedValue({
        id: "cust_1",
        role: "CUSTOMER",
        status: "SUSPENDED",
        isActive: false,
      } as any);
      const deleteSessionsSpy = vi.spyOn(sessionRepo, "deleteUserSessions").mockResolvedValue();

      const req = new Request("https://admin.hvvertex.in/api/customers/cust_1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Updated Name",
          status: "SUSPENDED",
          passwordHash: "evil",
          mfaEnabled: false,
          email: "hack@evil.com",
        }),
      });

      const res = await handleFetchApi(req);
      expect(res?.status).toBe(200);
      const passedPatch = updateSpy.mock.calls[0]?.[1] as any;
      expect(passedPatch).not.toHaveProperty("passwordHash");
      expect(passedPatch).not.toHaveProperty("mfaEnabled");
      expect(passedPatch).not.toHaveProperty("email");
      expect(passedPatch).toMatchObject({ name: "Updated Name", status: "SUSPENDED" });
      expect(deleteSessionsSpy).toHaveBeenCalledWith("cust_1");
    });

    it("rejects non-SUPER_ADMIN changing roles with 403", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_adm" } as any,
        user: { id: "adm_1", email: "admin@hvvertex.in", role: "ADMIN" } as any,
      });
      vi.spyOn(userRepo, "findUserById").mockResolvedValue({
        id: "cust_1",
        email: "cust@example.com",
        role: "CUSTOMER",
        status: "ACTIVE",
        isActive: true,
      } as any);

      const req = new Request("https://admin.hvvertex.in/api/customers/cust_1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "ADMIN" }),
      });

      const res = await handleFetchApi(req);
      expect(res?.status).toBe(403);
    });

    it("rejects SUPER_ADMIN changing another SUPER_ADMIN's role with 403", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_sup1" } as any,
        user: { id: "sup_1", email: "sup1@hvvertex.in", role: "SUPER_ADMIN" } as any,
      });
      vi.spyOn(userRepo, "findUserById").mockResolvedValue({
        id: "sup_2",
        email: "sup2@hvvertex.in",
        role: "SUPER_ADMIN",
        status: "ACTIVE",
        isActive: true,
      } as any);

      const req = new Request("https://admin.hvvertex.in/api/customers/sup_2", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "CUSTOMER" }),
      });

      const res = await handleFetchApi(req);
      expect(res?.status).toBe(403);
    });

    it("deletes user sessions on role downgrade by SUPER_ADMIN", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_sup1" } as any,
        user: { id: "sup_1", email: "sup1@hvvertex.in", role: "SUPER_ADMIN" } as any,
      });
      vi.spyOn(userRepo, "findUserById").mockResolvedValue({
        id: "adm_2",
        email: "adm2@hvvertex.in",
        role: "ADMIN",
        status: "ACTIVE",
        isActive: true,
      } as any);
      vi.spyOn(userRepo, "updateUserProfile").mockResolvedValue({
        id: "adm_2",
        role: "CUSTOMER",
        status: "ACTIVE",
        isActive: true,
      } as any);
      const deleteSessionsSpy = vi.spyOn(sessionRepo, "deleteUserSessions").mockResolvedValue();

      const req = new Request("https://admin.hvvertex.in/api/customers/adm_2", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "CUSTOMER" }),
      });

      const res = await handleFetchApi(req);
      expect(res?.status).toBe(200);
      expect(deleteSessionsSpy).toHaveBeenCalledWith("adm_2");
    });

    it("allows SUPER_ADMIN on addressAuditApi admin guards", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_sup" } as any,
        user: { id: "sup_1", email: "sup@hvvertex.in", role: "SUPER_ADMIN" } as any,
      });
      const getAddressesSpy = vi.spyOn(addressRepo, "getAddressesByUserId").mockResolvedValue([]);

      const req = new Request("https://admin.hvvertex.in/api/addresses?userId=cust_99", {
        method: "GET",
      });
      const res = await handleAddressAuditFetchApi(req);
      expect(res?.status).toBe(200);
      expect(getAddressesSpy).toHaveBeenCalledWith("cust_99");
    });
  });

  // =========================================================================
  // 3. CRIT-09: settlementReference, synthetic pay-* reconcile, indexed detail query
  // =========================================================================
  describe("3. CRIT-09 payments reconciliation & detail lookup", () => {
    it("reads settlementReference in adminApi.reconcileAdminPayment", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await adminApi.reconcileAdminPayment("pay_123", {
        action: "VERIFY_OFFLINE_SETTLEMENT",
        notes: "Bank statement verified",
        settlementReference: "UTR-987654321",
      });

      const sentBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body || "{}"));
      expect(sentBody.settlementRef).toBe("UTR-987654321");
    });

    it("handles synthetic pay-* id in reconcile by updating order and upserting payments row", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_adm" } as any,
        user: { id: "adm_1", email: "admin@hvvertex.in", role: "ADMIN" } as any,
      });
      vi.spyOn(paymentRepo, "getAdminPaymentDetail").mockResolvedValue({
        id: "pay-ord_100",
        paymentId: "ORD-100",
        orderId: "ord_100",
        paymentMethod: "COD",
        paymentStatus: "PENDING",
        amount: 500,
        currency: "INR",
        environment: "sandbox",
        customer: { id: "cust_1", fullName: "Test", email: "t@e.com", phone: "999" },
      } as any);
      const querySpy = vi.spyOn(dbModule, "query").mockImplementation(async (sql: string) => {
        if (/FROM orders WHERE id = \$1 FOR UPDATE/i.test(sql)) {
          return {
            rowCount: 1,
            rows: [
              {
                id: "ord_100",
                order_status: "PENDING",
                payment_status: "PENDING",
                total_amount: 500,
                order_number: "ORD-100",
                customer_id: "cust_1",
                customer_email: "t@e.com",
                coupon_code: null,
                discount_amount: 0,
                payment_method: "COD",
                cf_order_id: null,
                transaction_reference: "ORD-100",
              },
            ],
          } as any;
        }
        if (/FROM payments WHERE order_id = \$1 ORDER BY id ASC FOR UPDATE/i.test(sql)) {
          return { rowCount: 0, rows: [] } as any;
        }
        return {
          rowCount: 1,
          rows: [
            {
              id: "pay-ord_100",
              order_id: "ord_100",
              method: "COD",
              amount: 500,
              status: "PAID",
              transaction_ref: "UTR-COD-555",
              currency: "INR",
              gateway_name: "OFFLINE_COD",
              environment: "sandbox",
              created_at: new Date(),
              updated_at: new Date(),
            },
          ],
        } as any;
      });
      const fakeClient = {
        query: vi.fn(async (sql: string, params?: any[]) => querySpy(sql, params)),
      } as any;
      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));
      const updatePaymentSpy = vi.spyOn(paymentRepo, "updatePaymentStatus");

      const req = new Request(
        "https://admin.hvvertex.in/api/admin/payments/pay-ord_100/reconcile",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "VERIFY_OFFLINE_SETTLEMENT",
            notes: "Cash collected",
            settlementRef: "UTR-COD-555",
          }),
        },
      );

      const res = await handlePaymentsFetchApi(req);
      expect(res?.status).toBe(200);
      expect(updatePaymentSpy).not.toHaveBeenCalled();
      expect(querySpy).toHaveBeenCalledWith(
        expect.stringMatching(/INSERT INTO payments/i),
        expect.arrayContaining(["ord_100", "UTR-COD-555"]),
      );
      expect(querySpy).toHaveBeenCalledWith(
        expect.stringMatching(/UPDATE orders SET\s+payment_status = 'PAID'/i),
        expect.arrayContaining(["UTR-COD-555", "ord_100"]),
      );
    });

    it("looks up payment detail with an indexed query instead of a 50-row list slice", async () => {
      const listSpy = vi.spyOn(paymentRepo, "listAdminPayments");
      const adminQuerySpy = vi
        .spyOn(dbModule, "adminQuery")
        .mockResolvedValueOnce({
          rowCount: 1,
          rows: [
            {
              payment_id: "pay_real_1",
              display_payment_id: "CF_PAY_1",
              order_id: "ord_1",
              order_number: "HV-1",
              order_status: "CONFIRMED",
              order_created_at: new Date().toISOString(),
              payment_status: "PAID",
              payment_method: "CASHFREE",
              payment_method_type: "upi",
              gateway: "CASHFREE",
              environment: "sandbox",
              amount: 250,
              subtotal: 250,
              shipping_fee: 0,
              tax_amount: 0,
              discount_amount: 0,
              currency: "INR",
              customer_id: "cust_1",
              customer_name: "Test",
              customer_email: "t@e.com",
              customer_phone: "999",
              recipient_name: "Test",
              shipping_phone: "999",
              city: "Hyd",
              state: "TS",
              postal_code: "500001",
              line1: "Street 1",
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        } as any)
        .mockResolvedValueOnce({ rowCount: 0, rows: [] } as any)
        .mockResolvedValueOnce({ rowCount: 0, rows: [] } as any);

      const detail = await paymentRepo.getAdminPaymentDetail("pay_real_1");
      expect(detail?.id).toBe("pay_real_1");
      expect(listSpy).not.toHaveBeenCalled();
      expect(adminQuerySpy.mock.calls[0]?.[0]).toMatch(/WHERE .*= \$1/i);
    });
  });

  // =========================================================================
  // 4. CRIT-10: shipment status sync through orderRepo.updateOrderStatusInDb + OUT_FOR_DELIVERY
  // =========================================================================
  describe("4. CRIT-10 shipment status sync", () => {
    it("calls orderRepo.updateOrderStatusInDb inside a transaction on DELIVERED", async () => {
      const mockClient = {
        query: vi.fn().mockResolvedValue({
          rowCount: 1,
          rows: [
            {
              id: "shp_1",
              order_id: "ord_1",
              status: "DELIVERED",
              created_at: new Date(),
              updated_at: new Date(),
            },
          ],
        }),
      };
      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));
      const orderUpdateSpy = vi
        .spyOn(orderRepo, "updateOrderStatusInDb")
        .mockResolvedValue({ success: true } as any);

      const res = await shipmentRepo.updateShipmentStatus("shp_1", "DELIVERED");
      expect(res?.status).toBe("DELIVERED");
      expect(orderUpdateSpy).toHaveBeenCalledWith(
        "ord_1",
        expect.objectContaining({ orderStatus: "DELIVERED" }),
        mockClient,
      );
    });

    it("maps OUT_FOR_DELIVERY to SHIPPED instead of writing OUT_FOR_DELIVERY to orders", async () => {
      const mockClient = {
        query: vi.fn().mockResolvedValue({
          rowCount: 1,
          rows: [
            {
              id: "shp_2",
              order_id: "ord_2",
              status: "OUT_FOR_DELIVERY",
              created_at: new Date(),
              updated_at: new Date(),
            },
          ],
        }),
      };
      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));
      const orderUpdateSpy = vi
        .spyOn(orderRepo, "updateOrderStatusInDb")
        .mockResolvedValue({ success: true } as any);

      const res = await shipmentRepo.updateShipmentStatus("shp_2", "OUT_FOR_DELIVERY");
      expect(res?.status).toBe("OUT_FOR_DELIVERY");
      expect(orderUpdateSpy).toHaveBeenCalledWith(
        "ord_2",
        expect.objectContaining({ orderStatus: "SHIPPED" }),
        mockClient,
      );
    });
  });

  // =========================================================================
  // 5. HIGH items
  // =========================================================================
  describe("5. HIGH items", () => {
    it("5a. rejects non-finite or non-positive refundAmount (e.g. NaN string, 0, -50)", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_adm" } as any,
        user: { id: "adm_1", email: "admin@hvvertex.in", role: "ADMIN" } as any,
      });
      vi.spyOn(userRepo, "findUserById").mockResolvedValue({
        id: "adm_1",
        email: "admin@hvvertex.in",
      } as any);
      vi.spyOn(claimsRepo, "findDamageClaimById").mockResolvedValue({
        id: "clm_bad",
        orderId: "ord_bad",
        orderItemId: "oi_bad",
        quantity: 1,
        status: "PENDING_INSPECTION",
      } as any);
      vi.spyOn(orderRepo, "findOrderById").mockResolvedValue({
        order: { id: "ord_bad", paymentMethod: "CASHFREE", totalAmount: 300, items: [] } as any,
      });
      vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValue(300);
      vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValue(0);

      for (const badVal of ["abc", 0, -50]) {
        const req = new Request(
          "https://admin.hvvertex.in/api/admin/damage-claims/clm_bad/approve",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ resolutionType: "REFUND_EXCEPTION", refundAmount: badVal }),
          },
        );
        const res = await handlePaymentsFetchApi(req);
        expect(res?.status).toBe(400);
      }
    });

    it("5b. rejects converting an already converted quote", async () => {
      vi.spyOn(dbModule, "query").mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "rfq_conv_1",
            rfq_number: "RFQ-2026-001",
            customer_name: "ACME",
            email: "a@b.com",
            phone: "999",
            product_name: "Bolts",
            quantity: 100,
            quoted_price: 50,
            quoted_amount: 5000,
            status: "CONVERTED_TO_ORDER",
            order_id: "ord_existing_1",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
      } as any);

      const res = await quoteRepo.convertQuoteToOrder("rfq_conv_1", {
        id: "adm_1",
        email: "a@hv.in",
      });
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/already.*converted/i);
    });

    it("5c. returns /api/admin/quotes/attachments/:id from upload-attachment", async () => {
      vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
        authenticated: true,
        session: { id: "s_adm" } as any,
        user: { id: "adm_1", email: "admin@hvvertex.in", role: "ADMIN" } as any,
      });
      vi.spyOn(quoteRepo, "saveRfqAttachment").mockResolvedValue({
        id: "rfqatt_route_1",
        fileName: "spec.pdf",
        fileType: "application/pdf",
        fileSize: 9,
        dataUrl: "data:application/pdf;base64,JVBERi0xLjQK",
        createdAt: new Date().toISOString(),
      });

      const req = new Request("https://admin.hvvertex.in/api/rfq/upload-attachment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: "spec.pdf",
          fileData: `data:application/pdf;base64,${Buffer.from("%PDF-1.4\n").toString("base64")}`,
        }),
      });
      const res = await handleAdminModulesFetchApi(req);
      const data = await res!.json();
      expect(res?.status).toBe(200);
      expect(data.attachment.fileUrl).toBe("/api/admin/quotes/attachments/rfqatt_route_1");
    });

    it("5e. skips inventory insert when product_variants INSERT hits ON CONFLICT (sku) DO NOTHING", async () => {
      const queries: string[] = [];
      vi.spyOn(dbModule, "query").mockImplementation(async (sql: string) => {
        if (sql.includes("FROM products")) {
          return {
            rowCount: 1,
            rows: [
              {
                id: "prod_1",
                name: "Bolt",
                slug: "bolt",
                price: 10,
                unit: "1 Piece",
                images: "[]",
                category_name: "Bolts",
              },
            ],
          } as any;
        }
        return { rowCount: 0, rows: [] } as any;
      });
      const mockClient = {
        query: vi.fn(async (sql: string) => {
          queries.push(sql);
          if (sql.includes("UPDATE products SET")) {
            return {
              rowCount: 1,
              rows: [
                {
                  id: "prod_1",
                  name: "Bolt",
                  slug: "bolt",
                  price: 10,
                  unit: "1 Piece",
                  images: "[]",
                },
              ],
            };
          }
          if (sql.includes("INSERT INTO product_variants")) {
            return { rowCount: 0, rows: [] }; // SKU conflict
          }
          if (sql.includes("FROM product_variants")) {
            return { rowCount: 0, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        }),
      };
      vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(mockClient));

      await catalogRepo.updateProduct("prod_1", {
        variants: [{ sku: "DUP-SKU-1", name: "Dup Variant", price: 10, stockQuantity: 25 }],
      } as any);

      const variantInserts = queries.filter((q) => q.includes("INSERT INTO product_variants"));
      const inventoryInserts = queries.filter((q) => q.includes("INSERT INTO inventory"));
      expect(variantInserts.length).toBeGreaterThanOrEqual(1);
      expect(inventoryInserts).toHaveLength(0);
    });
  });
});
