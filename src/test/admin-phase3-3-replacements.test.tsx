import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";
import * as claimsRepo from "@/server/db/repositories/claimsRepository";
import * as dbIndex from "@/server/db/index";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import { sha256 } from "@/server/crypto";
import * as adminApi from "@/admin/services/adminApi";
import AdminReplacements from "@/admin/pages/Replacements";
import { ToastProvider } from "@/admin/context/ToastContext";

const ADMIN_TOKEN = "valid_admin_repl_session_tok";
const CUST_TOKEN = "valid_customer_repl_session_tok";

function setupAuthMocks() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockImplementation(async (hash: string) => {
    if (hash === sha256(ADMIN_TOKEN)) {
      return {
        id: "sess_admin_repl_1",
        userId: "admin-1",
        tokenHash: hash,
        role: "ADMIN",
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };
    }
    if (hash === sha256(CUST_TOKEN)) {
      return {
        id: "sess_cust_repl_1",
        userId: "cust-1",
        tokenHash: hash,
        role: "CUSTOMER",
        expiresAt: new Date(Date.now() + 86_400_000),
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };
    }
    return null;
  });

  vi.spyOn(userRepo, "findUserById").mockImplementation(async (id: string) => {
    if (id === "admin-1") {
      return {
        id: "admin-1",
        name: "HR Admin",
        fullName: "HR Admin",
        email: "hr@hvvertex.in",
        phone: "+919999999999",
        role: "ADMIN" as const,
        status: "ACTIVE" as const,
        isActive: true,
        mfaEnabled: true,
        emailVerified: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        passwordHash: "",
      };
    }
    if (id === "cust-1") {
      return {
        id: "cust-1",
        name: "Customer",
        fullName: "Customer",
        email: "buyer@example.com",
        phone: "+919000000001",
        role: "CUSTOMER" as const,
        status: "ACTIVE" as const,
        isActive: true,
        mfaEnabled: false,
        emailVerified: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        passwordHash: "",
      };
    }
    return null;
  });

  vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
  vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
}

function makeSampleEnrichedClaim(
  overrides: Partial<claimsRepo.EnrichedDamageClaim> = {},
): claimsRepo.EnrichedDamageClaim {
  return {
    id: "clm_live_101",
    claimId: "clm_live_101",
    orderId: "ord_live_101",
    orderNumber: "VTX-2026-8801",
    orderStatus: "DELIVERED",
    deliveryDate: "2026-12-08T10:00:00.000Z",
    orderCreatedAt: "2026-12-05T10:00:00.000Z",
    isWithinWindow: true,
    orderItemId: "oi_101",
    customerId: "cust_101",
    customerName: "Rohan Mehta",
    customerEmail: "rohan@industrial.in",
    customerPhone: "+919811223344",
    companyName: "Mehta Automation Pvt Ltd",
    customer: {
      fullName: "Rohan Mehta",
      email: "rohan@industrial.in",
      phone: "+919811223344",
      companyName: "Mehta Automation Pvt Ltd",
    },
    productId: "prod_1",
    productName: "Hex Socket Head Screw M6 x 20mm",
    variantName: "M6 x 20mm (Pack of 100)",
    sku: "SCR-SHS-M6-20",
    packSize: "Pack of 100",
    quantity: 2,
    orderedQuantity: 5,
    description: "Transit crushed box damaged 2 packs of M6 socket screws.",
    reason: "Transit crushed box damaged 2 packs of M6 socket screws.",
    status: "PENDING",
    resolutionType: null,
    adminNotes: null,
    reviewedBy: null,
    reviewedAt: null,
    evidence: [
      {
        id: "ev_101",
        claimId: "clm_live_101",
        filePath: "/var/private/claims/secret_disk_path_ev_101.jpg",
        originalName: "damage-photo.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 24576,
        uploadedAt: "2026-12-09T11:00:00.000Z",
      },
    ],
    replacementId: null,
    replacementStatus: null,
    carrier: null,
    trackingNumber: null,
    replacementAdminNotes: null,
    dispatchedAt: null,
    deliveredAt: null,
    createdAt: "2026-12-09T11:00:00.000Z",
    updatedAt: "2026-12-09T11:00:00.000Z",
    ...overrides,
  };
}

describe("Phase 3.3: Admin Replacements & Damage Claims DB Integration", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("1. Enforces Admin authentication and ADMIN role across GET, PATCH, and dispatch endpoints", async () => {
    setupAuthMocks();
    const listSpy = vi.spyOn(claimsRepo, "listEnrichedDamageClaims");

    const endpoints: Array<[string, string, string?]> = [
      ["GET", "/api/admin/replacements"],
      ["GET", "/api/admin/damage-claims"],
      ["PATCH", "/api/admin/damage-claims/clm_1", JSON.stringify({ status: "APPROVED" })],
      [
        "POST",
        "/api/admin/replacements/rep_1/dispatch",
        JSON.stringify({ carrier: "Blue Dart", trackingNumber: "BD12345" }),
      ],
    ];

    for (const [method, path, body] of endpoints) {
      const unauth = await handlePaymentsFetchApi(
        new Request(`https://admin.hvvertex.in${path}`, {
          method,
          headers: body ? { "Content-Type": "application/json" } : {},
          ...(body ? { body } : {}),
        }),
      );
      expect(unauth?.status).toBe(401);

      const spoofed = await handlePaymentsFetchApi(
        new Request(`https://admin.hvvertex.in${path}`, {
          method,
          headers: {
            "X-Admin-Role": "ADMIN",
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body } : {}),
        }),
      );
      expect(spoofed?.status).toBe(401);

      const custRes = await handlePaymentsFetchApi(
        new Request(`https://admin.hvvertex.in${path}`, {
          method,
          headers: {
            Cookie: `vertex_admin_session_token=${CUST_TOKEN}`,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body } : {}),
        }),
      );
      expect(custRes?.status).toBe(403);
    }

    expect(listSpy).not.toHaveBeenCalled();
  });

  it("2. Fetches real damage claims and replacements with evidence metadata (no raw disk filePath)", async () => {
    setupAuthMocks();
    const sample = makeSampleEnrichedClaim();

    const listSpy = vi
      .spyOn(claimsRepo, "listEnrichedDamageClaims")
      .mockResolvedValueOnce({
        claims: [sample],
        total: 1,
        counts: { all: 1, PENDING: 1, APPROVED: 0, REJECTED: 0, REPLACED: 0, REFUNDED: 0 },
      })
      .mockResolvedValueOnce({
        claims: [sample],
        total: 1,
        counts: { all: 1, PENDING: 1, APPROVED: 0, REJECTED: 0, REPLACED: 0, REFUNDED: 0 },
      });

    const repRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/replacements?status=PENDING&search=VTX", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(repRes?.status).toBe(200);
    const repBody = await repRes!.json();
    expect(repBody.success).toBe(true);
    expect(repBody.replacements).toHaveLength(1);
    expect(repBody.replacements[0].orderNumber).toBe("VTX-2026-8801");
    expect(repBody.replacements[0].customerEmail).toBe("rohan@industrial.in");
    expect(repBody.replacements[0].evidence[0].originalName).toBe("damage-photo.jpg");
    expect(repBody.replacements[0].evidence[0].filePath).toBeUndefined();
    expect(repBody.replacements[0].evidence[0].hasStoredFile).toBe(true);

    const claimRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/damage-claims", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(claimRes?.status).toBe(200);
    const claimBody = await claimRes!.json();
    expect(claimBody.damageClaims).toHaveLength(1);
    expect(listSpy).toHaveBeenCalledTimes(2);

    const badFilter = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/damage-claims?status=FAKE_STATUS", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(badFilter?.status).toBe(400);
  });

  it("3. PATCH /api/admin/damage-claims/:id validates inputs, handles 404/409, and creates replacement on APPROVED", async () => {
    setupAuthMocks();
    const existingClaim = makeSampleEnrichedClaim();

    vi.spyOn(dbIndex, "withTransaction").mockImplementation(async (fn: any) =>
      fn({
        query: async (sql: string, params: any[]) => {
          if (/SELECT order_id FROM damage_claims/i.test(sql)) {
            const id = params[0];
            if (id === "clm_live_101" || id === "clm_refunded") {
              return { rowCount: 1, rows: [{ order_id: existingClaim.orderId }] };
            }
            return { rowCount: 0, rows: [] };
          }
          if (/FROM order_items WHERE id = \$1/i.test(sql)) {
            return { rowCount: 1, rows: [{ quantity: 5 }] };
          }
          if (/COALESCE\(SUM\(quantity\), 0\)/i.test(sql)) {
            return { rowCount: 1, rows: [{ total_qty: existingClaim.quantity }] };
          }
          if (/FROM damage_claims WHERE id = \$1 FOR UPDATE/i.test(sql)) {
            const id = params[0];
            const found =
              id === "clm_live_101"
                ? existingClaim
                : id === "clm_refunded"
                  ? {
                      ...existingClaim,
                      id: "clm_refunded",
                      status: "REFUNDED",
                      resolutionType: "REFUND_EXCEPTION",
                    }
                  : null;
            return found
              ? {
                  rowCount: 1,
                  rows: [
                    {
                      id: found.id,
                      status: found.status,
                      order_id: found.orderId,
                      order_item_id: found.orderItemId,
                      customer_id: found.customerId,
                      quantity: found.quantity,
                      resolution_type: found.resolutionType ?? null,
                      admin_notes: found.adminNotes ?? null,
                    },
                  ],
                }
              : { rowCount: 0, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        },
      }),
    );
    vi.spyOn(claimsRepo, "findDamageClaimById").mockImplementation(async (id: string) =>
      id === "clm_live_101"
        ? existingClaim
        : id === "clm_refunded"
          ? {
              ...existingClaim,
              id: "clm_refunded",
              status: "REFUNDED",
              resolutionType: "REFUND_EXCEPTION",
            }
          : null,
    );
    vi.spyOn(claimsRepo, "findReplacementByClaimId").mockResolvedValue(null);
    const createRepSpy = vi.spyOn(claimsRepo, "createReplacement").mockResolvedValue({
      id: "rep_created_101",
      claimId: "clm_live_101",
      orderId: "ord_live_101",
      orderItemId: "oi_101",
      customerId: "cust_101",
      quantity: 2,
      status: "PROCESSING",
      adminNotes: "Approved for warehouse dispatch.",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const updateClaimSpy = vi.spyOn(claimsRepo, "updateDamageClaimStatus").mockResolvedValue({
      ...existingClaim,
      status: "APPROVED",
      resolutionType: "REPLACEMENT",
      adminNotes: "Approved for warehouse dispatch.",
    });
    vi.spyOn(claimsRepo, "findEnrichedDamageClaimById").mockResolvedValue({
      ...existingClaim,
      status: "APPROVED",
      resolutionType: "REPLACEMENT",
      replacementId: "rep_created_101",
      replacementStatus: "PROCESSING",
      adminNotes: "Approved for warehouse dispatch.",
    });

    const missingRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/damage-claims/missing_id", {
        method: "PATCH",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "APPROVED" }),
      }),
    );
    expect(missingRes?.status).toBe(404);

    const invalidStatusRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/damage-claims/clm_live_101", {
        method: "PATCH",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "BOGUS_STATE" }),
      }),
    );
    expect(invalidStatusRes?.status).toBe(400);

    const refundedConflictRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/damage-claims/clm_refunded", {
        method: "PATCH",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "APPROVED" }),
      }),
    );
    expect(refundedConflictRes?.status).toBe(409);

    const approveRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/damage-claims/clm_live_101", {
        method: "PATCH",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          status: "APPROVED",
          adminNotes: "Approved for warehouse dispatch.",
        }),
      }),
    );
    expect(approveRes?.status).toBe(200);
    const approveBody = await approveRes!.json();
    expect(approveBody.success).toBe(true);
    expect(approveBody.claim.status).toBe("APPROVED");
    expect(approveBody.replacement.id).toBe("rep_created_101");
    expect(createRepSpy).toHaveBeenCalledTimes(1);
    expect(updateClaimSpy).toHaveBeenCalledTimes(1);
  });

  it("4. POST /api/admin/replacements/:id/dispatch validates courier inputs, handles 404, and persists dispatch", async () => {
    setupAuthMocks();

    vi.spyOn(claimsRepo, "findReplacementById").mockImplementation(async (id: string) =>
      id === "rep_created_101"
        ? {
            id: "rep_created_101",
            claimId: "clm_live_101",
            orderId: "ord_live_101",
            orderItemId: "oi_101",
            customerId: "cust_101",
            quantity: 2,
            status: "PROCESSING",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }
        : null,
    );
    vi.spyOn(dbIndex, "withTransaction").mockImplementation(async (fn: any) =>
      fn({
        query: async (sql: string, params: any[]) => {
          if (/FROM replacements WHERE id = \$1 FOR UPDATE/i.test(sql)) {
            return params[0] === "rep_created_101"
              ? {
                  rowCount: 1,
                  rows: [{ id: "rep_created_101", claim_id: "clm_live_101", status: "PROCESSING" }],
                }
              : { rowCount: 0, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        },
      }),
    );
    const updateRepSpy = vi.spyOn(claimsRepo, "updateReplacementStatus").mockResolvedValue({
      id: "rep_created_101",
      claimId: "clm_live_101",
      orderId: "ord_live_101",
      orderItemId: "oi_101",
      customerId: "cust_101",
      quantity: 2,
      status: "DISPATCHED",
      carrier: "Blue Dart",
      trackingNumber: "BD-AWB-99102",
      dispatchedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const updateClaimSpy = vi.spyOn(claimsRepo, "updateDamageClaimStatus").mockResolvedValue({
      ...makeSampleEnrichedClaim(),
      status: "REPLACED",
      resolutionType: "REPLACEMENT",
    });

    const missingCarrier = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/replacements/rep_created_101/dispatch", {
        method: "POST",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ carrier: "", trackingNumber: "BD12" }),
      }),
    );
    expect(missingCarrier?.status).toBe(400);

    const notFound = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/replacements/rep_missing/dispatch", {
        method: "POST",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ carrier: "Blue Dart", trackingNumber: "BD-AWB-99102" }),
      }),
    );
    expect(notFound?.status).toBe(404);

    const okRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/replacements/rep_created_101/dispatch", {
        method: "POST",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          carrier: "Blue Dart",
          trackingNumber: "BD-AWB-99102",
          notes: "Handed over to courier",
        }),
      }),
    );
    expect(okRes?.status).toBe(200);
    const okBody = await okRes!.json();
    expect(okBody.success).toBe(true);
    expect(okBody.replacement.status).toBe("DISPATCHED");
    expect(okBody.replacement.trackingNumber).toBe("BD-AWB-99102");
    expect(updateRepSpy).toHaveBeenCalledTimes(1);
    expect(updateClaimSpy).toHaveBeenCalledWith(
      "clm_live_101",
      expect.objectContaining({ status: "REPLACED", resolutionType: "REPLACEMENT" }),
      expect.anything(),
    );
  });

  it("5. Sanitizes database errors on GET, PATCH, and dispatch without exposing raw DB messages", async () => {
    setupAuthMocks();
    const dbErr = new Error('FATAL: relation "damage_claims" password mismatch at 10.0.0.5');

    vi.spyOn(dbIndex, "withTransaction").mockRejectedValue(dbErr);
    vi.spyOn(claimsRepo, "listEnrichedDamageClaims").mockRejectedValue(dbErr);
    vi.spyOn(claimsRepo, "findDamageClaimById").mockRejectedValue(dbErr);
    vi.spyOn(claimsRepo, "findReplacementById").mockRejectedValue(dbErr);

    const getRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/replacements", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(getRes?.status).toBe(500);
    const getBody = await getRes!.json();
    expect(getBody.error).not.toContain("10.0.0.5");
    expect(getBody.error).not.toContain("FATAL");

    const patchRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/damage-claims/clm_1", {
        method: "PATCH",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "APPROVED" }),
      }),
    );
    expect(patchRes?.status).toBe(500);
    const patchBody = await patchRes!.json();
    expect(patchBody.error).not.toContain("10.0.0.5");

    const dispatchRes = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/replacements/rep_1/dispatch", {
        method: "POST",
        headers: {
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ carrier: "Blue Dart", trackingNumber: "BD-1001" }),
      }),
    );
    expect(dispatchRes?.status).toBe(500);
    const dispatchBody = await dispatchRes!.json();
    expect(dispatchBody.error).not.toContain("password mismatch");
  });

  it("6. adminApi uses real credentials-included endpoints with zero localStorage fallback or fake success", async () => {
    localStorage.setItem(
      "hv_vertex_admin_store",
      JSON.stringify({
        replacements: [{ id: "FAKE-1", orderNumber: "VTX-FAKE-999", customerName: "Rahul Sharma" }],
      }),
    );

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: "Database unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            count: 1,
            total: 1,
            counts: { all: 1, PENDING: 1, APPROVED: 0, REPLACED: 0 },
            replacements: [makeSampleEnrichedClaim()],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    await expect(adminApi.getAdminReplacements()).rejects.toThrow("Database unavailable");
    await expect(
      adminApi.reviewAdminReplacement("clm_live_101", { status: "APPROVED", adminNotes: "Ok" }),
    ).rejects.toThrow("Unauthorized");

    const okList = await adminApi.getAdminReplacements();
    expect(okList.replacements).toHaveLength(1);
    expect(okList.replacements[0].orderNumber).toBe("VTX-2026-8801");
    expect(fetchSpy.mock.calls[2]?.[1]).toEqual(
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("7. Replacements UI displays real Supabase claims, evidence, status review, and dispatch flow", async () => {
    const pendingClaim = makeSampleEnrichedClaim();
    const approvedClaim = makeSampleEnrichedClaim({
      status: "APPROVED",
      resolutionType: "REPLACEMENT",
      replacementId: "rep_live_101",
      replacementStatus: "PROCESSING",
      adminNotes: "Verified crushed box evidence.",
    });
    const dispatchedClaim = makeSampleEnrichedClaim({
      status: "REPLACED",
      resolutionType: "REPLACEMENT",
      replacementId: "rep_live_101",
      replacementStatus: "DISPATCHED",
      carrier: "Delhivery",
      trackingNumber: "DLV-778899",
      dispatchedAt: "2026-12-10T12:00:00.000Z",
    });

    const getSpy = vi
      .spyOn(adminApi, "getAdminReplacements")
      .mockResolvedValueOnce({
        success: true,
        count: 1,
        total: 1,
        counts: { all: 1, PENDING: 1, APPROVED: 0, REPLACED: 0, REJECTED: 0, REFUNDED: 0 },
        replacements: [pendingClaim],
      })
      .mockResolvedValueOnce({
        success: true,
        count: 1,
        total: 1,
        counts: { all: 1, PENDING: 0, APPROVED: 1, REPLACED: 0, REJECTED: 0, REFUNDED: 0 },
        replacements: [approvedClaim],
      })
      .mockResolvedValueOnce({
        success: true,
        count: 1,
        total: 1,
        counts: { all: 1, PENDING: 0, APPROVED: 0, REPLACED: 1, REJECTED: 0, REFUNDED: 0 },
        replacements: [dispatchedClaim],
      });

    const reviewSpy = vi.spyOn(adminApi, "reviewAdminReplacement").mockResolvedValueOnce({
      success: true,
      claim: approvedClaim,
      replacement: { id: "rep_live_101", status: "PROCESSING" },
      message: "Damage claim clm_live_101 updated to APPROVED.",
    });

    const dispatchSpy = vi.spyOn(adminApi, "dispatchAdminReplacement").mockResolvedValueOnce({
      success: true,
      replacement: {
        id: "rep_live_101",
        status: "DISPATCHED",
        carrier: "Delhivery",
        trackingNumber: "DLV-778899",
      },
      message: "Replacement package dispatched.",
    });

    render(
      <ToastProvider>
        <AdminReplacements />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("VTX-2026-8801")).toBeTruthy();
      expect(screen.getByText("Rohan Mehta")).toBeTruthy();
      expect(screen.getByText(/1 evidence file/)).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId("review-replacement-btn-clm_live_101"));

    await waitFor(() => {
      expect(screen.getByTestId("claim-evidence-list").textContent).toContain("damage-photo.jpg");
    });

    fireEvent.change(screen.getByTestId("admin-review-notes-input"), {
      target: { value: "Verified crushed box evidence." },
    });
    fireEvent.click(screen.getByTestId("confirm-admin-review-btn"));

    await waitFor(() => {
      expect(reviewSpy).toHaveBeenCalledWith("clm_live_101", {
        status: "APPROVED",
        adminNotes: "Verified crushed box evidence.",
      });
      expect(screen.getByTestId("replacement-dispatch-form")).toBeTruthy();
    });

    fireEvent.change(screen.getByTestId("dispatch-carrier-input"), {
      target: { value: "Delhivery" },
    });
    fireEvent.change(screen.getByTestId("dispatch-tracking-input"), {
      target: { value: "DLV-778899" },
    });
    fireEvent.click(screen.getByTestId("confirm-replacement-dispatch-btn"));

    await waitFor(() => {
      expect(dispatchSpy).toHaveBeenCalledWith("rep_live_101", {
        carrier: "Delhivery",
        trackingNumber: "DLV-778899",
        notes: "",
      });
      expect(getSpy).toHaveBeenCalledTimes(3);
    });
  });
});
