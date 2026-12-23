import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleFetchApi } from "../server/ordersApi";
import * as sessionRepo from "../server/db/repositories/sessionRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import * as inventoryRepo from "../server/db/repositories/inventoryRepository";
import * as orderRepo from "../server/db/repositories/orderRepository";

function mockAdminSession() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
    id: "sess_admin_1",
    userId: "admin_1",
    tokenHash: "hash",
    role: "ADMIN",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    lastActiveAt: new Date(),
  });
  vi.spyOn(userRepo, "findUserById").mockResolvedValue({
    id: "admin_1",
    name: "Admin",
    fullName: "Admin",
    email: "admin@example.com",
    phone: "9876543210",
    role: "ADMIN",
    status: "ACTIVE",
    isActive: true,
    mfaEnabled: true,
    emailVerified: true,
    createdAt: new Date().toISOString(),
    passwordHash: "pbkdf2:sha512:220000:00:00",
  });
  vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
}

function mockCustomerSession() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
    id: "sess_cust_1",
    userId: "cust_1",
    tokenHash: "hash",
    role: "CUSTOMER",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    lastActiveAt: new Date(),
  });
  vi.spyOn(userRepo, "findUserById").mockResolvedValue({
    id: "cust_1",
    name: "Customer",
    fullName: "Customer",
    email: "customer@example.com",
    phone: "9876543210",
    role: "CUSTOMER",
    status: "ACTIVE",
    isActive: true,
    mfaEnabled: true,
    emailVerified: true,
    createdAt: new Date().toISOString(),
    passwordHash: "pbkdf2:sha512:220000:00:00",
  });
  vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
}

describe("Admin Hardening — RBAC, Health Details & Error Sanitization", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env["DATABASE_PROVIDER"] = "local";
    process.env["DATABASE_URL"] ||=
      "postgresql://postgres:postgres@localhost:5432/hv_vertex_ecommerce";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requires ADMIN role on GET /api/inventory/movements and GET /api/inventory/low-stock", async () => {
    const anonMovements = await handleFetchApi(
      new Request("http://localhost:3001/api/inventory/movements"),
    );
    expect(anonMovements!.status).toBe(403);

    const anonLowStock = await handleFetchApi(
      new Request("http://localhost:3001/api/inventory/low-stock"),
    );
    expect(anonLowStock!.status).toBe(403);

    mockCustomerSession();
    const custMovements = await handleFetchApi(
      new Request("http://localhost:3001/api/inventory/movements", {
        headers: { Authorization: "Bearer cust_token" },
      }),
    );
    expect(custMovements!.status).toBe(403);

    mockAdminSession();
    vi.spyOn(inventoryRepo, "getStockMovements").mockResolvedValue({
      movements: [],
      total: 0,
      page: 1,
      limit: 50,
    });
    vi.spyOn(inventoryRepo, "getLowStockProducts").mockResolvedValue([]);

    const adminMovements = await handleFetchApi(
      new Request("http://localhost:3001/api/inventory/movements", {
        headers: { Authorization: "Bearer admin_token" },
      }),
    );
    expect(adminMovements!.status).toBe(200);

    const adminLowStock = await handleFetchApi(
      new Request("http://localhost:3001/api/inventory/low-stock", {
        headers: { Authorization: "Bearer admin_token" },
      }),
    );
    expect(adminLowStock!.status).toBe(200);
  });

  it("blocks customer tokens from /api/admin/dashboard-stats and /api/customers with 403", async () => {
    mockCustomerSession();

    const dashRes = await handleFetchApi(
      new Request("http://localhost:3001/api/admin/dashboard-stats", {
        headers: { Authorization: "Bearer cust_token" },
      }),
    );
    expect(dashRes!.status).toBe(403);

    const custRes = await handleFetchApi(
      new Request("http://localhost:3001/api/customers", {
        headers: { Authorization: "Bearer cust_token" },
      }),
    );
    expect(custRes!.status).toBe(403);
  });

  it("does not leak raw internal err.message on /api/admin/dashboard-stats 500 responses", async () => {
    mockAdminSession();
    vi.spyOn(orderRepo, "getDashboardStatsAdmin").mockRejectedValue(
      new Error("SENSITIVE_PG_RELATION_DETAILS_LEAK"),
    );

    const res = await handleFetchApi(
      new Request("http://localhost:3001/api/admin/dashboard-stats", {
        headers: { Authorization: "Bearer admin_token" },
      }),
    );
    expect(res!.status).toBe(500);
    const json = await res!.json();
    expect(json.error).not.toContain("SENSITIVE_PG_RELATION_DETAILS_LEAK");
  });
});
