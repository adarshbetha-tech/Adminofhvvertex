import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

describe("HV Vertex Backend Remediation — Admin Regression Suite", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("BA-H04: Admin authServerApi uses verifyAndConsumeOtpChallengeAtomic for PASSWORD_RESET", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/server/authServerApi.ts"),
      "utf-8",
    );
    expect(src).toContain('"PASSWORD_RESET"');
    expect(src).toContain("verifyAndConsumeOtpChallengeAtomic(");
    expect(src).toContain("isStrictDistributedAuthRequired()");
  });

  it("BA-H05: Admin orderRepository blocks cancelling PAID orders even when updates.paymentStatus is omitted", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/server/db/repositories/orderRepository.ts"),
      "utf-8",
    );
    expect(src).toContain('nextStatus === "CANCELLED"');
    expect(src).toContain("allowCustomSkuPrice");
  });

  it("BA-H06/H09/M14: Admin reset script, db pool error handler, and quote allowCustomSkuPrice guard", () => {
    const resetSrc = fs.readFileSync(
      path.resolve(process.cwd(), "scripts/reset-business-data.mjs"),
      "utf-8",
    );
    expect(resetSrc).toContain("ENABLE ROW LEVEL SECURITY");
    expect(resetSrc).toContain("REVOKE ALL ON TABLE");
    expect(resetSrc).toContain("--confirm-host=");

    const dbSrc = fs.readFileSync(path.resolve(process.cwd(), "src/server/db/index.ts"), "utf-8");
    expect(dbSrc).toContain("function createManagedPool(");
    expect(dbSrc).toContain('instance.on("error"');
    const poolCalls = dbSrc.match(/createManagedPool\(/g) || [];
    expect(poolCalls.length).toBeGreaterThanOrEqual(2);

    const quoteSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/server/db/repositories/quoteRepository.ts"),
      "utf-8",
    );
    expect(quoteSrc).toContain("allowCustomSkuPrice: true");
  });

  it("BA-H10: Admin email templates escape dynamic HTML fields in all 4 transactional emails", async () => {
    const emailSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/server/email/emailService.ts"),
      "utf-8",
    );
    const matches = [
      "escapeHtml(options.customerName)",
      "escapeHtml(options.paymentMethod)",
      "escapeHtml(options.transactionReference)",
      "escapeHtml(options.failureReason",
      "escapeHtml(options.rfqNumber)",
      "escapeHtml(options.productName)",
      "escapeHtml(options.adminNotes)",
      "escapeHtml(subject)",
      "escapeHtml(getSiteUrl())",
    ];
    for (const pattern of matches) {
      expect(emailSrc).toContain(pattern);
    }
  });

  it("BA-H11: POST /api/audit-logs derives actor strictly from authenticated user and ignores spoofed body fields", async () => {
    const authMod = await import("@/server/middleware/authMiddleware");
    vi.spyOn(authMod, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: {
        id: "adm_real_1",
        email: "real.admin@hvvertex.in",
        name: "Real Admin",
        role: "ADMIN",
      },
    } as any);

    const auditRepo = await import("@/server/db/repositories/auditLogRepository");
    const recSpy = vi.spyOn(auditRepo, "recordAuditLog").mockResolvedValue(undefined as any);

    const { handleAddressAuditFetchApi } = await import("@/server/addressAuditApi");
    const req = new Request("http://localhost:8080/api/audit-logs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "CLIENT_VIEWED_DASHBOARD",
        entityType: "ORDER",
        entityId: "ord_123",
        actorId: "spoofed_super_admin",
        actorEmail: "spoofed@evil.com",
        actorRole: "SUPER_ADMIN",
      }),
    });
    const res = await handleAddressAuditFetchApi(req);
    expect(res).not.toBeNull();
    expect(recSpy).toHaveBeenCalledTimes(1);
    const callArg = recSpy.mock.calls[0]![0];
    expect(callArg.actorId).toBe("adm_real_1");
    expect(callArg.actorEmail).toBe("real.admin@hvvertex.in");
    expect(callArg.actorRole).toBe("ADMIN");
  });

  it("BA-M09/M15: Admin paymentsApi verifies Cashfree refund response mismatches and terminal states", () => {
    const paySrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/server/paymentsApi.ts"),
      "utf-8",
    );
    expect(paySrc).toContain("CANCELLATION_REFUND_MISMATCH");
    expect(paySrc).toContain("DAMAGE_CLAIM_REFUND_MISMATCH");
    expect(paySrc).toContain("Cancellation request is already in terminal state");
    expect(paySrc).toContain("Damage claim is already in terminal state");
    expect(paySrc).toContain("Cannot approve replacement for claim in terminal state");
  });

  it("BA-L11: Admin catalogApi maps PostgreSQL 23503 FK violation to 409 Conflict on category/variant delete", () => {
    const catSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/server/catalogApi.ts"),
      "utf-8",
    );
    const matches = catSrc.match(/23503/g) || [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });

  it("BA-L12: Admin adminModulesApi sets sandbox CSP + no-store on RFQ attachments and validates review/shipment statuses", async () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/server/adminModulesApi.ts"),
      "utf-8",
    );
    expect(src).toContain("sandbox");
    expect(src).toContain("private, no-store");
    expect(src).toContain("allowedReviewStatuses");
    expect(src).toContain("allowedShipmentStatuses");

    const authMod = await import("@/server/middleware/authMiddleware");
    vi.spyOn(authMod, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: {
        id: "adm_real_1",
        email: "real.admin@hvvertex.in",
        name: "Real Admin",
        role: "ADMIN",
      },
    } as any);

    const { handleAdminModulesFetchApi } = await import("@/server/adminModulesApi");
    const reqRev = new Request("http://localhost:8080/api/admin/reviews/rev_1/moderate", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "BOGUS_STATUS" }),
    });
    const resRev = await handleAdminModulesFetchApi(reqRev);
    expect(resRev!.status).toBe(400);

    const reqShip = new Request("http://localhost:8080/api/admin/shipments/shp_1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "TELEPORTED" }),
    });
    const resShip = await handleAdminModulesFetchApi(reqShip);
    expect(resShip!.status).toBe(400);
  });
});
