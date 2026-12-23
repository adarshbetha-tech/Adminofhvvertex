import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import React from "react";
import { validateSocialUrl } from "@/lib/socialLinks";
import { handleAdminModulesFetchApi } from "@/server/adminModulesApi";
import * as settingsRepo from "@/server/db/repositories/settingsRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import { ToastProvider } from "@/admin/context/ToastContext";
import { setStoredSession } from "@/admin/services/authApi";
import AdminSettings from "@/admin/pages/Settings";
import type { AdminUser } from "@/admin/types";

const TEST_ADMIN_USER: AdminUser = {
  id: "admin-test-01",
  fullName: "Test Administrator",
  email: "admin-test@example.com",
  role: "ADMIN",
  status: "ACTIVE",
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("HV VERTEX Admin — Store Social Media Links & Settings API", () => {
  let inMemorySettings: Record<string, any>;

  beforeEach(() => {
    localStorage.clear();

    inMemorySettings = {
      store_info: {
        storeName: "HV VERTEX Industrial E-Commerce",
        contactEmail: "support@vertex.in",
        contactPhone: "+91 98765 43210",
        address: "Plot 42, Peenya",
        gstin: "29AABCH1234F1Z5",
        linkedinUrl: "",
        instagramUrl: "",
      },
      consignor_settings: {
        companyName: "HV VERTEX PRIVATE LIMITED",
      },
    };

    vi.spyOn(settingsRepo, "getAllSettings").mockImplementation(async () => ({
      ...inMemorySettings,
    }));
    vi.spyOn(settingsRepo, "getSetting").mockImplementation(async (key: string) => {
      return inMemorySettings[key] ? { ...inMemorySettings[key] } : null;
    });
    vi.spyOn(settingsRepo, "updateMultipleSettings").mockImplementation(
      async (updates: Record<string, any>) => {
        for (const [k, v] of Object.entries(updates)) {
          if (v && typeof v === "object") {
            inMemorySettings[k] = { ...v };
          }
        }
        return { ...inMemorySettings };
      },
    );
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      user: {
        id: "admin-1",
        email: "hr@hvvertex.in",
        role: "ADMIN",
      } as any,
      session: { id: "sess-1" } as any,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setStoredSession(null);
    localStorage.clear();
  });

  it("accepts empty values and valid https LinkedIn/Instagram URLs and rejects invalid ones", () => {
    expect(validateSocialUrl("", "linkedin")).toEqual({ valid: true, value: "" });
    expect(validateSocialUrl("https://www.linkedin.com/company/hv-vertex", "linkedin").valid).toBe(
      true,
    );
    expect(validateSocialUrl("https://www.instagram.com/hvvertex", "instagram").valid).toBe(true);
    expect(validateSocialUrl("http://www.linkedin.com/company/hv-vertex", "linkedin").valid).toBe(
      false,
    );
    expect(validateSocialUrl("javascript:alert(1)", "instagram").valid).toBe(false);
    expect(validateSocialUrl("https://evil.com/hvvertex", "instagram").valid).toBe(false);
  });

  it("allows ADMIN to save valid social URLs and merges with existing store_info", async () => {
    const req = new Request("http://localhost:3001/api/admin/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        store_info: {
          linkedinUrl: "https://www.linkedin.com/company/hv-vertex",
          instagramUrl: "https://www.instagram.com/hvvertex",
        },
      }),
    });

    const res = await handleAdminModulesFetchApi(req);
    expect(res!.status).toBe(200);
    const data = await res!.json();
    expect(data.settings.store_info.linkedinUrl).toBe("https://www.linkedin.com/company/hv-vertex");
    expect(data.settings.store_info.instagramUrl).toBe("https://www.instagram.com/hvvertex");
    expect(data.settings.store_info.storeName).toBe("HV VERTEX Industrial E-Commerce");
  });

  it("rejects non-admin updates with 403 and invalid URLs with 400", async () => {
    vi.mocked(authMiddleware.requireAdmin).mockResolvedValueOnce({
      authenticated: false,
      status: 403,
      error: "Forbidden: Administrator role required.",
    });
    const nonAdminRes = await handleAdminModulesFetchApi(
      new Request("http://localhost:3001/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          store_info: { linkedinUrl: "https://www.linkedin.com/company/hv-vertex" },
        }),
      }),
    );
    expect(nonAdminRes!.status).toBe(403);

    const badUrlRes = await handleAdminModulesFetchApi(
      new Request("http://localhost:3001/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ store_info: { instagramUrl: "http://instagram.com/hv" } }),
      }),
    );
    expect(badUrlRes!.status).toBe(400);
  });

  it("renders Settings > Store > Social media form with inline validation and Save", async () => {
    setStoredSession(TEST_ADMIN_USER);
    let putPayload: any = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const method = (init?.method || "GET").toUpperCase();
      if (url.includes("/api/admin/settings") && method === "GET") {
        return new Response(
          JSON.stringify({
            success: true,
            settings: { store_info: { linkedinUrl: "", instagramUrl: "" } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/admin/settings") && method === "PUT") {
        putPayload = JSON.parse(String(init?.body || "{}"));
        return new Response(
          JSON.stringify({ success: true, settings: { store_info: putPayload.store_info } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });

    await act(async () => {
      render(
        <ToastProvider>
          <AdminSettings healthStatus={{ status: "UP" }} currentAdminUser={TEST_ADMIN_USER} />
        </ToastProvider>,
      );
    });

    const linkedinInput = await screen.findByTestId("social-linkedin-input");
    const instagramInput = screen.getByTestId("social-instagram-input");
    const saveBtn = screen.getByTestId("save-social-links-btn");

    fireEvent.change(instagramInput, { target: { value: "javascript:alert(1)" } });
    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(screen.getByText(/Instagram URL must use https:\/\//i)).toBeInTheDocument();
    });
    expect(putPayload).toBeNull();

    fireEvent.change(linkedinInput, {
      target: { value: "https://www.linkedin.com/company/hv-vertex" },
    });
    fireEvent.change(instagramInput, { target: { value: "https://www.instagram.com/hvvertex" } });
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    await waitFor(() => {
      expect(putPayload).toEqual({
        store_info: {
          linkedinUrl: "https://www.linkedin.com/company/hv-vertex",
          instagramUrl: "https://www.instagram.com/hvvertex",
        },
      });
    });
  });
});
