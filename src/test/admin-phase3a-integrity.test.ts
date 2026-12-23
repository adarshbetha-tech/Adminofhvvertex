import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { safeDecodeURIComponent } from "@/lib/urlSafety";
import * as dbModule from "@/server/db";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";
import { handleCatalogFetchApi } from "@/server/catalogApi";
import { handleInventoryFetchApi } from "@/server/inventoryApi";
import { handleFetchApi as handleOrdersFetchApi } from "@/server/ordersApi";
import { handleAddressAuditFetchApi } from "@/server/addressAuditApi";
import { handleAdminModulesFetchApi } from "@/server/adminModulesApi";

describe("Admin Phase 3A — CF-13 URI Safety & CF-26 Transaction Retry Guarantees", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("CF-13: returns HTTP 400 (never 500 URIError) for malformed %E0%A4%A across Admin Fetch APIs", async () => {
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm", userId: "usr_adm", role: "ADMIN" } as any,
      user: { id: "usr_adm", email: "admin@hvvertex.in", role: "ADMIN" } as any,
    });

    expect(safeDecodeURIComponent("%E0%A4%A")).toBeNull();

    const payCancelRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/cancellations/%E0%A4%A/approve", {
        method: "POST",
      }),
    );
    expect(payCancelRes?.status).toBe(400);

    const claimRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/claims/evidence/%E0%A4%A", {
        method: "GET",
      }),
    );
    expect(claimRes?.status).toBe(400);

    const catRes = await handleCatalogFetchApi(
      new Request("https://admin.hvvertex.in/api/categories/%E0%A4%A", { method: "GET" }),
    );
    expect(catRes?.status).toBe(400);

    const invRes = await handleInventoryFetchApi(
      new Request("https://admin.hvvertex.in/api/inventory/%E0%A4%A", { method: "GET" }),
    );
    expect(invRes?.status).toBe(400);

    const orderRes = await handleOrdersFetchApi(
      new Request("https://admin.hvvertex.in/api/orders/%E0%A4%A", { method: "GET" }),
    );
    expect(orderRes?.status).toBe(400);

    const addrRes = await handleAddressAuditFetchApi(
      new Request("https://admin.hvvertex.in/api/addresses/%E0%A4%A", { method: "GET" }),
    );
    expect(addrRes?.status).toBe(400);

    const modRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/coupons/%E0%A4%A/extend-expiry", {
        method: "POST",
      }),
    );
    expect(modRes?.status).toBe(400);
  });

  it("CF-13: extractToken returns null for malformed vertex_admin_session_token cookie", () => {
    const req = new Request("https://admin.hvvertex.in/api/orders", {
      headers: { Cookie: "vertex_admin_session_token=%E0%A4%A" },
    });
    expect(authMiddleware.extractToken(req)).toBeNull();
  });

  it("CF-26: retries 40001/40P01 SQLSTATEs and never retries after COMMIT fails", async () => {
    const prevProvider = process.env["DATABASE_PROVIDER"];
    process.env["DATABASE_PROVIDER"] = "local";
    const poolQuery = vi.fn(async (sql: string) => {
      void sql;
      return { rows: [] };
    });
    const release = vi.fn();
    vi.spyOn(Pool.prototype, "connect").mockImplementation(
      async () => ({ query: poolQuery, release }) as any,
    );

    try {
      let attempts = 0;
      const ok = await dbModule.withTransaction(async () => {
        attempts += 1;
        if (attempts === 1) {
          const err: any = new Error("deadlock detected");
          err.code = "40P01";
          throw err;
        }
        return "recovered";
      });
      expect(ok).toBe("recovered");
      expect(attempts).toBe(2);

      const sqlLog: string[] = [];
      poolQuery.mockImplementation(async (sql: string) => {
        sqlLog.push(sql);
        if (sql === "COMMIT") {
          const err: any = new Error("ECONNRESET during commit");
          err.code = "ECONNRESET";
          throw err;
        }
        return { rows: [] };
      });

      let commitCallbackCount = 0;
      await expect(
        dbModule.withTransaction(async () => {
          commitCallbackCount += 1;
          return "done";
        }),
      ).rejects.toThrow("ECONNRESET during commit");
      expect(commitCallbackCount).toBe(1);
      expect(sqlLog).toEqual(["BEGIN", "COMMIT"]);
    } finally {
      if (prevProvider === undefined) delete process.env["DATABASE_PROVIDER"];
      else process.env["DATABASE_PROVIDER"] = prevProvider;
      await dbModule.closePool().catch(() => {});
    }
  });
});
