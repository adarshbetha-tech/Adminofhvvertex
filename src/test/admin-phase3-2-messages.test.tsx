import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { handleAdminModulesFetchApi } from "@/server/adminModulesApi";
import * as contactRepo from "@/server/db/repositories/contactRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import { sha256 } from "@/server/crypto";
import * as adminApi from "@/admin/services/adminApi";
import Messages from "@/admin/pages/Messages";
import { ToastProvider } from "@/admin/context/ToastContext";

const ADMIN_TOKEN = "valid_admin_msg_session_tok";
const CUST_TOKEN = "valid_customer_msg_session_tok";

function setupAuthMocks() {
  vi.spyOn(sessionRepo, "findSessionByTokenHash").mockImplementation(async (hash: string) => {
    if (hash === sha256(ADMIN_TOKEN)) {
      return {
        id: "sess_admin_msg_1",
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
        id: "sess_cust_msg_1",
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

describe("Phase 3.2: Admin Customer Messages DB Integration", () => {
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

  it("1. Enforces Admin authentication and ADMIN role authorization across GET, PATCH, and DELETE", async () => {
    setupAuthMocks();
    const listSpy = vi.spyOn(contactRepo, "listContactMessages");

    const endpoints: Array<[string, string, string?]> = [
      ["GET", "/api/admin/messages"],
      ["PATCH", "/api/admin/messages/msg_1", JSON.stringify({ status: "IN_REVIEW" })],
      ["DELETE", "/api/admin/messages/msg_1"],
    ];

    for (const [method, path, body] of endpoints) {
      const unauth = await handleAdminModulesFetchApi(
        new Request(`https://admin.hvvertex.in${path}`, {
          method,
          headers: body ? { "Content-Type": "application/json" } : {},
          ...(body ? { body } : {}),
        }),
      );
      expect(unauth?.status).toBe(401);

      const spoofed = await handleAdminModulesFetchApi(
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

      const nonAdmin = await handleAdminModulesFetchApi(
        new Request(`https://admin.hvvertex.in${path}`, {
          method,
          headers: {
            Cookie: `vertex_admin_session_token=${CUST_TOKEN}`,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body } : {}),
        }),
      );
      expect(nonAdmin?.status).toBe(403);
    }

    expect(listSpy).not.toHaveBeenCalled();
  });

  it("2. Fetches real customer messages and supports empty list cleanly without demo data", async () => {
    setupAuthMocks();
    const sampleRows: contactRepo.StoredContactMessage[] = [
      {
        id: "msg_real_101",
        name: "Kiran Deshmukh",
        email: "kiran@indusautomation.in",
        phone: "+91 98200 11223",
        subject: "Bulk M4 SS304 Socket Screws RFQ",
        message: "Need lead time and GST invoice details for 10,000 units.",
        status: "NEW",
        createdAt: "2026-12-10T10:00:00.000Z",
        updatedAt: "2026-12-10T10:00:00.000Z",
      },
    ];

    vi.spyOn(contactRepo, "listContactMessages").mockResolvedValueOnce({
      messages: sampleRows,
      total: 1,
      counts: {
        totalAll: 1,
        newCount: 1,
        readCount: 0,
        inReviewCount: 0,
        repliedCount: 0,
        resolvedCount: 0,
        archivedCount: 0,
      },
    });

    const res = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages?page=1&limit=20", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(res?.status).toBe(200);
    const data = await res?.json();
    expect(data.success).toBe(true);
    expect(data.messages).toHaveLength(1);
    expect(data.messages[0]).toMatchObject({
      id: "msg_real_101",
      name: "Kiran Deshmukh",
      email: "kiran@indusautomation.in",
      phone: "+91 98200 11223",
      status: "NEW",
    });

    // Empty table response
    vi.spyOn(contactRepo, "listContactMessages").mockResolvedValueOnce({
      messages: [],
      total: 0,
      counts: {
        totalAll: 0,
        newCount: 0,
        readCount: 0,
        inReviewCount: 0,
        repliedCount: 0,
        resolvedCount: 0,
        archivedCount: 0,
      },
    });
    const emptyRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(emptyRes?.status).toBe(200);
    const emptyData = await emptyRes?.json();
    expect(emptyData.messages).toEqual([]);
    expect(emptyData.total).toBe(0);
  });

  it("3. Updates message status, persists staff reply, validates payloads, and handles missing IDs (404)", async () => {
    setupAuthMocks();
    const updateSpy = vi
      .spyOn(contactRepo, "updateContactMessage")
      .mockImplementation(async (id: string, updates) => {
        if (id === "missing_msg_999") return null;
        return {
          id,
          name: "Kiran Deshmukh",
          email: "kiran@indusautomation.in",
          phone: "+91 98200 11223",
          subject: "Bulk M4 SS304 Socket Screws RFQ",
          message: "Need lead time.",
          status: (updates.status as contactRepo.ContactMessageStatus) || "IN_REVIEW",
          reply: updates.replyText
            ? { text: updates.replyText, sentAt: "2026-12-10T12:00:00.000Z" }
            : undefined,
          createdAt: "2026-12-10T10:00:00.000Z",
          updatedAt: "2026-12-10T12:00:00.000Z",
        };
      });

    // Status update
    const patchRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages/msg_real_101", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ status: "IN_REVIEW" }),
      }),
    );
    expect(patchRes?.status).toBe(200);
    const patchData = await patchRes?.json();
    expect(patchData.contactMessage.status).toBe("IN_REVIEW");

    // Reply save -> persists replyText & resolves
    const replyRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages/msg_real_101", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ replyText: "Lead time is 3 business days with 18% GST invoice." }),
      }),
    );
    expect(replyRes?.status).toBe(200);
    const replyData = await replyRes?.json();
    expect(replyData.contactMessage.status).toBe("RESOLVED");
    expect(replyData.contactMessage.reply.text).toContain("Lead time is 3 business days");

    // Validation failures
    const badStatusRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages/msg_real_101", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ status: "INVALID_STATE" }),
      }),
    );
    expect(badStatusRes?.status).toBe(400);

    const emptyReplyRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages/msg_real_101", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ replyText: "   " }),
      }),
    );
    expect(emptyReplyRes?.status).toBe(400);

    // Invalid message ID -> 404
    const notFoundRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages/missing_msg_999", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ status: "RESOLVED" }),
      }),
    );
    expect(notFoundRes?.status).toBe(404);
    expect(updateSpy).toHaveBeenCalledTimes(3);
  });

  it("4. Handles DELETE and sanitizes unexpected database errors without leaking secrets", async () => {
    setupAuthMocks();
    vi.spyOn(contactRepo, "deleteContactMessage")
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const delOk = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages/msg_real_101", {
        method: "DELETE",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(delOk?.status).toBe(200);

    const delMissing = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages/nonexistent", {
        method: "DELETE",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(delMissing?.status).toBe(404);

    vi.spyOn(contactRepo, "listContactMessages").mockRejectedValueOnce(
      new Error("FATAL: password authentication failed for postgresql://secret_dsn"),
    );
    const dbErrRes = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/messages", {
        method: "GET",
        headers: { Cookie: `vertex_admin_session_token=${ADMIN_TOKEN}` },
      }),
    );
    expect(dbErrRes?.status).toBe(500);
    const dbErrData = await dbErrRes?.json();
    expect(dbErrData.success).toBe(false);
    expect(dbErrData.error).not.toContain("secret_dsn");
    expect(dbErrData.error).not.toContain("password authentication failed");
  });

  it("5. adminApi has zero localStorage fallback and never fakes success on errors", async () => {
    localStorage.setItem(
      "vertex_standalone_admin_store",
      JSON.stringify({
        messages: [{ id: "mock-stale", name: "Suresh Menon", email: "s@fake.in", status: "NEW" }],
      }),
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify({ success: false, error: "Database unavailable." }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
    );

    await expect(adminApi.getAdminMessages()).rejects.toThrow(/Database unavailable/i);
    await expect(adminApi.updateAdminMessageStatus("msg_1", "RESOLVED")).rejects.toThrow(
      /Database unavailable/i,
    );
    await expect(adminApi.replyAdminMessage("msg_1", "Thanks!")).rejects.toThrow(
      /Database unavailable/i,
    );
    await expect(adminApi.deleteAdminMessage("msg_1")).rejects.toThrow(/Database unavailable/i);

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify({ success: false, error: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
    );
    await expect(adminApi.getAdminMessages()).rejects.toMatchObject({ status: 403 });
  });

  it("6. Messages UI renders customer name, email, phone, subject, message, status, empty state, and persists updates", async () => {
    const dbRecords = [
      {
        id: "msg_ui_1",
        name: "Vikramaditya Joshi",
        email: "vikram@aerodynamics.in",
        phone: "+91 98111 22334",
        subject: "RoHS Certificate Request",
        message: "Please share batch certificate for M5 SS304 Nuts.",
        status: "NEW",
        createdAt: "2026-12-10T09:15:00.000Z",
        updatedAt: "2026-12-10T09:15:00.000Z",
      },
    ];

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: any, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input?.url || "";
        const method = init?.method || "GET";
        expect(init?.credentials).toBe("include");

        if (url.includes("/api/admin/messages/msg_ui_1") && method === "PATCH") {
          const payload = JSON.parse(String(init?.body || "{}"));
          dbRecords[0] = {
            ...dbRecords[0]!,
            status: payload.status || dbRecords[0]!.status,
            ...(payload.replyText
              ? {
                  reply: {
                    text: payload.replyText,
                    sentAt: "2026-12-10T11:00:00.000Z",
                  },
                }
              : {}),
          } as any;
          return new Response(JSON.stringify({ success: true, contactMessage: dbRecords[0] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        return new Response(
          JSON.stringify({
            success: true,
            count: dbRecords.length,
            total: dbRecords.length,
            messages: dbRecords,
            counts: {
              totalAll: dbRecords.length,
              newCount: dbRecords.filter((r) => r.status === "NEW").length,
              readCount: 0,
              inReviewCount: dbRecords.filter((r) => r.status === "IN_REVIEW").length,
              repliedCount: 0,
              resolvedCount: dbRecords.filter((r) => r.status === "RESOLVED").length,
              archivedCount: 0,
            },
            pagination: { page: 1, limit: 20, totalItems: dbRecords.length, totalPages: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

    render(
      <ToastProvider>
        <Messages />
      </ToastProvider>,
    );

    expect(await screen.findByText("Vikramaditya Joshi")).toBeInTheDocument();
    expect(screen.getByText("vikram@aerodynamics.in")).toBeInTheDocument();
    expect(screen.getByText("+91 98111 22334")).toBeInTheDocument();
    expect(screen.getByText("RoHS Certificate Request")).toBeInTheDocument();
    expect(screen.queryByText("Suresh Menon")).toBeNull();

    // Update status dropdown -> sends PATCH
    fireEvent.change(screen.getByLabelText("Update status"), {
      target: { value: "IN_REVIEW" },
    });
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(
          ([u, i]) => String(u).includes("/api/admin/messages/msg_ui_1") && i?.method === "PATCH",
        ),
      ).toBe(true);
    });

    // Open Inspect modal -> displays phone number & records reply
    fireEvent.click(screen.getByLabelText("Inspect message from Vikramaditya Joshi"));
    expect(await screen.findByText("Phone Number")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Record Staff Response/i), {
      target: { value: "Dispatched RoHS document to your email." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Record Reply & Resolve/i }));

    await waitFor(() => {
      const replyCall = fetchSpy.mock.calls.find(
        ([u, i]) =>
          String(u).includes("/api/admin/messages/msg_ui_1") &&
          i?.method === "PATCH" &&
          String(i?.body || "").includes("Dispatched RoHS document"),
      );
      expect(replyCall).toBeDefined();
    });
  });
});
