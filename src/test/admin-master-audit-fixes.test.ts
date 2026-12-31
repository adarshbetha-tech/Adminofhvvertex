import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "../server/db";
import * as catalogRepo from "../server/db/repositories/catalogRepository";
import * as orderRepo from "../server/db/repositories/orderRepository";
import * as paymentRepo from "../server/db/repositories/paymentRepository";
import * as claimsRepo from "../server/db/repositories/claimsRepository";
import * as refundRepo from "../server/db/repositories/refundRepository";
import * as quoteRepo from "../server/db/repositories/quoteRepository";
import * as otpRepo from "../server/db/repositories/otpRepository";
import * as auditLogRepo from "../server/db/repositories/auditLogRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import { setCustomTransporter } from "../server/email/emailService";
import * as authMiddleware from "../server/middleware/authMiddleware";
import * as cashfreeClient from "../server/payments/cashfreeClient";
import { createCashfreeRefund } from "../server/payments/cashfreeClient";
import { handlePaymentsFetchApi } from "../server/paymentsApi";
import { handleCatalogFetchApi } from "../server/catalogApi";
import { handleAdminModulesFetchApi } from "../server/adminModulesApi";
import { handleFetchApi } from "../server/ordersApi";
import {
  handleForgotPassword,
  checkOtpRateLimit,
  consumeOtpRateLimit,
} from "../server/authServerApi";

const originalNodeEnv = process.env["NODE_ENV"];

afterEach(() => {
  setCustomTransporter(null);
  vi.restoreAllMocks();
  process.env["NODE_ENV"] = originalNodeEnv;
});

describe("Admin Master Audit Security & Synchronization Fixes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setCustomTransporter({ sendMail: async () => ({ messageId: "mock-admin-msg" }) } as any);
  });

  it("fails closed on production createCashfreeRefund without credentials and passes cfOrderId + rejects 502 on Admin refund errors", async () => {
    process.env["NODE_ENV"] = "production";
    const prodMissing = await createCashfreeRefund(
      { orderId: "CF_ADMIN_1", refundId: "ref_admin_1", refundAmount: 150 },
      {
        env: "production",
        baseUrl: "https://api.cashfree.com/pg",
        clientId: "",
        clientSecret: "",
        apiVersion: "2023-08-01",
      },
    );
    expect(prodMissing.success).toBe(false);

    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm" } as any,
      user: { id: "adm_1", email: "hr@hvvertex.in", role: "SUPER_ADMIN" } as any,
    });
    vi.spyOn(refundRepo, "findRefundById").mockResolvedValue({
      id: "rfnd_1",
      orderId: "ord_internal_99",
      cfRefundId: null,
      gatewayResponse: { idempotencyKey: "ref_99" },
      amount: 250,
      status: "REQUESTED",
      reason: "Test",
    } as any);
    vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValue({
      id: "pay_99",
      cfOrderId: "CF_REAL_99",
      method: "CASHFREE",
      gatewayName: "CASHFREE",
    } as any);
    vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValue(250);
    vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValue(250);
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
    const updateRefundSpy = vi.spyOn(refundRepo, "updateRefundStatus").mockResolvedValue({
      id: "rfnd_1",
      status: "FAILED",
    } as any);
    const cfRefundSpy = vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValue({
      success: false,
      error: "Gateway declined refund",
    });

    const req = new Request("https://admin.hvvertex.in/api/admin/refunds/rfnd_1/approve", {
      method: "POST",
    });
    const res = await handlePaymentsFetchApi(req);
    expect(res?.status).toBe(502);
    expect(cfRefundSpy).toHaveBeenCalledWith(expect.objectContaining({ orderId: "CF_REAL_99" }));
    expect(updateRefundSpy).toHaveBeenCalledWith(
      "rfnd_1",
      expect.objectContaining({ status: "FAILED" }),
      expect.anything(),
    );
  });

  it("handles UPI_QR refunds & blocks REFUNDED claim transition on Cashfree failure", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm" } as any,
      user: { id: "adm_1", email: "hr@hvvertex.in", role: "ADMIN" } as any,
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValue({
      id: "adm_1",
      email: "hr@hvvertex.in",
    } as any);
    vi.spyOn(claimsRepo, "findDamageClaimById").mockResolvedValue({
      id: "clm_1",
      orderId: "ord_qr_1",
      orderItemId: "oi_qr_1",
      quantity: 1,
      status: "PENDING_INSPECTION",
    } as any);
    vi.spyOn(orderRepo, "findOrderById").mockResolvedValue({
      order: { id: "ord_qr_1", paymentMethod: "UPI_QR", totalAmount: 300 } as any,
    });
    vi.spyOn(paymentRepo, "getTotalPaidAmountForOrder").mockResolvedValue(300);
    vi.spyOn(refundRepo, "getTotalRefundedAmountForOrder").mockResolvedValue(0);
    vi.spyOn(refundRepo, "findRefundByIdempotencyKey").mockResolvedValue(null);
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
    vi.spyOn(refundRepo, "createRefundRecord").mockResolvedValue({ id: "rfnd_qr" } as any);
    vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValue({
      cfOrderId: "CF_QR_1",
    } as any);
    vi.spyOn(refundRepo, "updateRefundStatus").mockResolvedValue({
      id: "rfnd_qr",
      status: "FAILED",
    } as any);
    const claimUpdateSpy = vi.spyOn(claimsRepo, "updateDamageClaimStatus");
    const cfSpy = vi.spyOn(cashfreeClient, "createCashfreeRefund").mockResolvedValue({
      success: false,
      error: "Cashfree unreachable",
    });

    const req = new Request("https://admin.hvvertex.in/api/admin/damage-claims/clm_1/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resolutionType: "REFUND_EXCEPTION", refundAmount: 300 }),
    });
    const res = await handlePaymentsFetchApi(req);
    expect(res?.status).toBe(502);
    expect(cfSpy).toHaveBeenCalledWith(expect.objectContaining({ orderId: "CF_QR_1" }));
    expect(claimUpdateSpy).not.toHaveBeenCalled();
  });

  it("delegates /api/products/:id/reviews past catalogApi, returns products in category inspect, and accepts specifications", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm" } as any,
      user: { id: "adm_1", email: "hr@hvvertex.in", role: "SUPER_ADMIN" } as any,
    });

    const passthrough = await handleCatalogFetchApi(
      new Request("https://admin.hvvertex.in/api/products/hex-nut/reviews", { method: "GET" }),
    );
    expect(passthrough).toBeNull();

    vi.spyOn(catalogRepo, "findCategoryById").mockResolvedValue(null);
    vi.spyOn(catalogRepo, "findCategoryBySlug").mockResolvedValue({
      id: "cat_1",
      name: "Hex Nuts",
      slug: "hex-nuts",
    } as any);
    vi.spyOn(catalogRepo, "getAllProducts").mockResolvedValue({
      products: [{ id: "prod_1", name: "SS304 Hex Nut M6" } as any],
      total: 1,
      page: 1,
      limit: 200,
    });
    const catRes = await handleCatalogFetchApi(
      new Request("https://admin.hvvertex.in/api/categories/hex-nuts", { method: "GET" }),
    );
    expect(catRes?.status).toBe(200);
    const catJson = await catRes!.json();
    expect(catJson.products).toHaveLength(1);

    let capturedSql = "";
    let capturedParams: any[] = [];
    vi.spyOn(dbModule, "query").mockImplementation(async (sql: string) => {
      if (/FROM products/i.test(sql)) {
        return {
          rowCount: 1,
          rows: [{ id: "prod_1", name: "Nut", slug: "nut", specs: {}, status: "ACTIVE" }],
        } as any;
      }
      return { rowCount: 0, rows: [] } as any;
    });
    const txSpy = vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => {
      const fakeClient = {
        query: vi.fn().mockImplementation(async (sql: string, params: any[]) => {
          if (/UPDATE products/i.test(sql)) {
            capturedSql = sql;
            capturedParams = params || [];
            return {
              rowCount: 1,
              rows: [
                {
                  id: "prod_1",
                  name: "Nut",
                  slug: "nut",
                  specs: { Material: "SS304" },
                  status: "ACTIVE",
                },
              ],
            };
          }
          return { rowCount: 0, rows: [] };
        }),
      };
      return fn(fakeClient);
    });
    const updated = await catalogRepo.updateProduct("prod_1", {
      specifications: { Material: "SS304" },
    });
    expect(txSpy).toHaveBeenCalledTimes(1);
    expect(capturedSql).toContain("specs =");
    expect(capturedParams).toContain(JSON.stringify({ Material: "SS304" }));
    expect(updated?.specs).toEqual({ Material: "SS304" });
  });

  it("persists RFQ attachments with magic-byte verification, redacts tokenHash on /api/auth/me, and supports SUPER_ADMIN", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: {
        id: "s_super",
        userId: "adm_s",
        role: "SUPER_ADMIN",
        tokenHash: "secret-hash",
      } as any,
      user: {
        id: "adm_s",
        email: "super@hvvertex.in",
        role: "SUPER_ADMIN",
        status: "ACTIVE",
        isActive: true,
      } as any,
    });

    const meRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/me", { method: "GET" }),
    );
    expect(meRes?.status).toBe(200);
    const meJson = await meRes!.json();
    expect(meJson.session).toBeDefined();
    expect(meJson.session).not.toHaveProperty("tokenHash");

    const getLogoutRes = await handleFetchApi(
      new Request("https://admin.hvvertex.in/api/auth/logout", { method: "GET" }),
    );
    expect(getLogoutRes?.status).toBe(404);

    // RFQ upload rejects mismatched magic bytes
    const badRfqRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/rfq/upload-attachment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: "drawing.pdf",
          fileData: `data:application/pdf;base64,${Buffer.from("NOT_A_PDF").toString("base64")}`,
        }),
      }),
    );
    expect(badRfqRes?.status).toBe(400);

    // Valid PDF persists via quoteRepo.saveRfqAttachment
    const saveSpy = vi.spyOn(quoteRepo, "saveRfqAttachment").mockResolvedValue({
      id: "rfqatt_1",
      fileName: "drawing.pdf",
      fileType: "application/pdf",
      fileSize: 9,
      dataUrl: "data:application/pdf;base64,JVBERi0xLjQ=",
      createdAt: new Date().toISOString(),
    });
    const okRfqRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/rfq/upload-attachment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: "drawing.pdf",
          fileData: `data:application/pdf;base64,${Buffer.from("%PDF-1.4\n").toString("base64")}`,
        }),
      }),
    );
    expect(okRfqRes?.status).toBe(200);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Per-IP OTP rate limit no longer exempts 127.0.0.1
    const email = `rl-${Date.now()}@hvvertex.in`;
    for (let i = 0; i < 10; i++) {
      consumeOtpRateLimit(`u${i}@hvvertex.in`, "127.0.0.1");
    }
    const rl = checkOtpRateLimit(email, "127.0.0.1");
    expect(rl.allowed).toBe(false);

    // SUPER_ADMIN allowed on forgot-password (mock DB + audit + OTP + email transporter)
    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue({
      id: "adm_s",
      email: "super@hvvertex.in",
      role: "SUPER_ADMIN",
      isActive: true,
      status: "ACTIVE",
    } as any);
    vi.spyOn(userRepo, "findUserById").mockResolvedValue(null);
    vi.spyOn(otpRepo, "deleteOtpChallengesForEmail").mockResolvedValue(0 as any);
    vi.spyOn(otpRepo, "createOtpChallenge").mockResolvedValue({} as any);
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    const fp = await handleForgotPassword({ email: "super@hvvertex.in" }, "10.0.0.5");
    expect(fp.success).toBe(true);
  });

  it("excludes CANCELLED and unpaid DELIVERED orders from getDashboardStatsAdmin and ships Disallow: / robots.txt", async () => {
    const sqlSpy = vi
      .spyOn(dbModule, "adminQuery")
      .mockResolvedValue({ rowCount: 0, rows: [] } as any);
    await orderRepo.getDashboardStatsAdmin();
    const ordSql = String(sqlSpy.mock.calls[0]?.[0] || "");
    expect(ordSql).toContain("payment_status = 'PAID' AND order_status <> 'CANCELLED'");
    expect(ordSql).toContain("order_status <> 'CANCELLED'");

    const robots = fs.readFileSync(path.resolve(process.cwd(), "public/robots.txt"), "utf-8");
    expect(robots).toContain("Disallow: /");
  });

  it("enforces requireAdmin on GET /api/admin/claims/evidence/:id and serves db:// Data URLs cleanly", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValueOnce({
      authenticated: false,
      status: 403,
      error: "Admin privileges required",
    } as any);
    const blocked = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/claims/evidence/ev_db_1", { method: "GET" }),
    );
    expect(blocked?.status).toBe(403);

    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValueOnce({
      authenticated: true,
      session: { id: "s_adm" } as any,
      user: { id: "adm_1", email: "hr@hvvertex.in", role: "SUPER_ADMIN" } as any,
    });
    vi.spyOn(claimsRepo, "findEvidenceById").mockResolvedValue({
      id: "ev_db_1",
      claimId: "clm_1",
      filePath: "db://claim_evidence/ev_db_1",
      originalName: "damage.png",
      mimeType: "image/png",
      fileSizeBytes: 8,
      uploadedAt: new Date().toISOString(),
    });
    const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    vi.spyOn(dbModule, "query").mockResolvedValueOnce({
      rowCount: 1,
      rows: [
        {
          value: {
            id: "ev_db_1",
            mimeType: "image/png",
            originalName: "damage.png",
            dataUrl: `data:image/png;base64,${pngHead.toString("base64")}`,
          },
        },
      ],
    } as any);

    const okRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/claims/evidence/ev_db_1", { method: "GET" }),
    );
    expect(okRes?.status).toBe(200);
    expect(okRes?.headers.get("content-type")).toBe("image/png");
    expect(okRes?.headers.get("x-content-type-options")).toBe("nosniff");
    const outBuf = Buffer.from(await okRes!.arrayBuffer());
    expect(outBuf.equals(pngHead)).toBe(true);
  });
});
