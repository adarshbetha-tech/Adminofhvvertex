import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as couponRepo from "../server/db/repositories/couponRepository";
import * as catalogRepo from "../server/db/repositories/catalogRepository";
import * as db from "../server/db/index";
import { createCashfreeRefund } from "../server/payments/cashfreeClient";
import { getClientIp } from "../server/middleware/authMiddleware";
import { handleAdminModulesFetchApi } from "../server/adminModulesApi";
import * as authMiddleware from "../server/middleware/authMiddleware";

describe("Prompt 3 — Admin High-Severity Remediation Tests", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("NEW-03: deleteCoupon maps PG 23503 to CouponHasRedemptionsError and API returns HTTP 409", async () => {
    vi.spyOn(db, "query").mockRejectedValueOnce(
      Object.assign(new Error("fk violation"), { code: "23503" }),
    );
    await expect(couponRepo.deleteCoupon("cpn_used")).rejects.toMatchObject({
      code: "COUPON_HAS_REDEMPTIONS",
      status: 409,
    });

    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: { id: "adm_1", email: "admin@test.local", role: "ADMIN" } as any,
      session: { id: "s_1" } as any,
    });
    vi.spyOn(couponRepo, "deleteCoupon").mockRejectedValueOnce(
      new couponRepo.CouponHasRedemptionsError(),
    );

    const res = await handleAdminModulesFetchApi(
      new Request("http://localhost/api/admin/coupons/cpn_used", { method: "DELETE" }),
    );
    expect(res).not.toBeNull();
    expect(res!.status).toBe(409);
    const body = await res!.json();
    expect(body.code).toBe("COUPON_HAS_REDEMPTIONS");
  });

  it("NEW-04 D4: releaseCouponRedemptionForOrderTx cancels completed redemptions and decrements times_used", async () => {
    const mockClient: any = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("UPDATE coupon_redemptions")) {
          return { rowCount: 1, rows: [{ id: "red_1", coupon_id: "cpn_1" }] };
        }
        return { rowCount: 1, rows: [] };
      }),
    };
    const released = await couponRepo.releaseCouponRedemptionForOrderTx(mockClient, "ord_123");
    expect(released).toBe(1);
    expect(mockClient.query).toHaveBeenCalledTimes(2);
    expect(mockClient.query.mock.calls[1][0]).toContain("GREATEST(0, times_used - 1)");
  });

  it("NEW-05: Admin Products.tsx and adminApi.ts have no hardcoded '8542' fallback on import, export, or display", () => {
    const src = fs.readFileSync(path.resolve("src/admin/pages/Products.tsx"), "utf8");
    expect(src).not.toContain('r["hsn"] || "8542"');
    expect(src).not.toContain('product.hsnCode || "8542"');
    expect(src).not.toContain('row.hsnCode || "8542"');
    expect(src).toContain("Missing HSN code (explicit verified classification required)");

    const apiSrc = fs.readFileSync(path.resolve("src/admin/services/adminApi.ts"), "utf8");
    expect(apiSrc).not.toContain('p.hsnCode || "8542"');
    expect(apiSrc).not.toContain('r.hsnCode || "8542"');
  });

  it("H-01: createCashfreeRefund refuses silent simulation without ALLOW_SIMULATED_PAYMENTS=true", async () => {
    delete process.env["ALLOW_SIMULATED_PAYMENTS"];
    const res = await createCashfreeRefund(
      { orderId: "CF-1", refundId: "ref-1", refundAmount: 100 },
      {
        env: "sandbox",
        clientId: "",
        clientSecret: "",
        baseUrl: "https://sandbox.cashfree.com/pg",
        apiVersion: "2023-08-01",
      },
    );
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/credentials are not configured/i);
  });

  it("H-05: getClientIp walks TRUSTED_PROXY_IPS right-to-left", () => {
    process.env["TRUST_PROXY"] = "true";
    process.env["TRUSTED_PROXY_IPS"] = "10.0.0.1";
    const req = new Request("https://admin.hvvertex.in/api/test", {
      headers: { "x-forwarded-for": "8.8.8.8, 198.51.100.7, 10.0.0.1" },
    });
    expect(getClientIp(req)).toBe("198.51.100.7");
  });

  it("H-14: otpRepository updates created_at = NOW() on resend conflict", () => {
    const otpSrc = fs.readFileSync(
      path.resolve("src/server/db/repositories/otpRepository.ts"),
      "utf8",
    );
    expect(otpSrc).toMatch(/ON CONFLICT[\s\S]*created_at\s*=\s*NOW\(\)/);
  });

  it("H-17: assertValidCatalogPrice blocks 0, negative, NaN, Infinity, and INR 1; deleteProduct blocks order-referenced rows", async () => {
    expect(() => catalogRepo.assertValidCatalogPrice(0)).toThrow();
    expect(() => catalogRepo.assertValidCatalogPrice(-5)).toThrow();
    expect(() => catalogRepo.assertValidCatalogPrice(Number.NaN)).toThrow();
    expect(() => catalogRepo.assertValidCatalogPrice(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => catalogRepo.assertValidCatalogPrice(1)).toThrow(/INR 1\.00/);
    expect(catalogRepo.assertValidCatalogPrice(199.5)).toBe(199.5);

    vi.spyOn(db, "query").mockResolvedValueOnce({ rows: [{ cnt: 2 }], rowCount: 1 } as any);
    await expect(catalogRepo.deleteProduct("prod_sold")).rejects.toMatchObject({
      code: "PRODUCT_IN_USE",
      status: 409,
    });
  });

  it("H-18 / NEW-04: paymentsApi uses exact integer paise math and inventoryRepository exposes stockConversionStatus", () => {
    const paySrc = fs.readFileSync(path.resolve("src/server/paymentsApi.ts"), "utf8");
    expect(paySrc).not.toContain("remainingBalance + 0.01");
    expect(paySrc).not.toContain("requestedAmount + 0.01 >= totalPaid");

    const invSrc = fs.readFileSync(
      path.resolve("src/server/db/repositories/inventoryRepository.ts"),
      "utf8",
    );
    expect(invSrc).toContain("stockConversionStatus");
  });
});
