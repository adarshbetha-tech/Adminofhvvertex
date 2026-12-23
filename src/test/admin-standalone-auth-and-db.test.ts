import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { extractToken } from "@/server/middleware/authMiddleware";
import { handleLoginStep1, handleDirectLogin } from "@/server/authServerApi";
import { handleFetchApi } from "@/server/ordersApi";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";
import { createCashfreeRefund } from "@/server/payments/cashfreeClient";
import { verifyAdminDatabaseStartup, maskDbHost } from "@/server/db/startupCheck";
import * as db from "@/server/db";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import { hashPassword } from "@/server/crypto";

describe("HV VERTEX Standalone Admin — Cookie Isolation, ADMIN-Only Auth, Cashfree Scope & DB Startup", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts only vertex_admin_session_token cookie and ignores Store vertex_session_token cookie", () => {
    const storeOnlyReq = new Request("http://localhost:3001/api/admin/orders", {
      headers: { Cookie: "vertex_session_token=store_tok_123" },
    });
    expect(extractToken(storeOnlyReq)).toBeNull();

    const adminCookieReq = new Request("http://localhost:3001/api/admin/orders", {
      headers: {
        Cookie: "vertex_session_token=store_tok_123; vertex_admin_session_token=adm_tok_456",
      },
    });
    expect(extractToken(adminCookieReq)).toBe("adm_tok_456");
  });

  it("rejects non-ADMIN users in handleLoginStep1 and handleDirectLogin even with valid password", async () => {
    const pwHash = await hashPassword("CustomerPass123!");
    vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue({
      id: "cust_1",
      name: "Buyer",
      fullName: "Buyer",
      email: "buyer@example.com",
      phone: "+919999999999",
      role: "CUSTOMER",
      status: "ACTIVE",
      isActive: true,
      mfaEnabled: false,
      emailVerified: true,
      createdAt: new Date().toISOString(),
      passwordHash: pwHash,
    });
    const sessionSpy = vi.spyOn(sessionRepo, "createSession");

    const step1 = await handleLoginStep1({
      email: "buyer@example.com",
      password: "CustomerPass123!",
    });
    expect(step1.success).toBe(false);
    expect(step1.error).toMatch(/Administrator/i);

    const direct = await handleDirectLogin({
      email: "buyer@example.com",
      password: "CustomerPass123!",
    });
    expect(direct.success).toBe(false);
    expect(direct.error).toMatch(/Administrator/i);
    expect(sessionSpy).not.toHaveBeenCalled();
  });

  it("disables Storefront registration/ensure-session and Storefront Cashfree checkout/webhook routes", async () => {
    const regRes = await handleFetchApi(
      new Request("http://localhost:3001/api/auth/register", { method: "POST", body: "{}" }),
    );
    expect(regRes!.status).toBe(404);

    const ensureRes = await handleFetchApi(
      new Request("http://localhost:3001/api/auth/ensure-session", { method: "POST", body: "{}" }),
    );
    expect(ensureRes!.status).toBe(404);

    for (const storePath of [
      "/api/payments/create-order",
      "/api/payments/verify",
      "/api/payments/check-status",
      "/api/payments/create-upi-qr",
      "/api/webhooks/cashfree",
    ]) {
      const res = await handlePaymentsFetchApi(
        new Request(`http://localhost:3001${storePath}`, { method: "POST", body: "{}" }),
      );
      expect(res).toBeNull();
    }

    expect(typeof createCashfreeRefund).toBe("function");
  });

  it("verifyAdminDatabaseStartup runs SELECT 1 + schema_migrations check cleanly and masks host", async () => {
    expect(maskDbHost("aws-0-ap-south-1.pooler.supabase.com")).toBe("aws-***se.com");
    const prevProvider = process.env["DATABASE_PROVIDER"];
    process.env["DATABASE_PROVIDER"] = "local";

    const querySpy = vi.spyOn(db, "query").mockImplementation(async (sql: any) => {
      const text = String(sql);
      if (text.includes("SELECT 1")) {
        return { rows: [{ ok: 1 }], rowCount: 1 } as any;
      }
      if (text.includes("schema_migrations")) {
        return { rows: [{ exists: true }], rowCount: 1 } as any;
      }
      return { rows: [], rowCount: 0 } as any;
    });

    try {
      const status = await verifyAdminDatabaseStartup({ force: true, logOnly: true });
      expect(status.ok).toBe(true);
      expect(status.selectOneOk).toBe(true);
      expect(status.schemaMigrationsExists).toBe(true);
      expect(querySpy).toHaveBeenCalledTimes(2);
    } finally {
      if (prevProvider === undefined) delete process.env["DATABASE_PROVIDER"];
      else process.env["DATABASE_PROVIDER"] = prevProvider;
    }
  });
});
