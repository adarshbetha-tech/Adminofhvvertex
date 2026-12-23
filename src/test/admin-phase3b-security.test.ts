import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySecurityHeaders,
  getSecurityHeaders,
  SECURITY_HEADERS,
} from "@/server/middleware/securityHeaders";
import {
  handleChangePassword,
  handleRegister,
  handleResetPassword,
  MIN_PASSWORD_LENGTH,
} from "@/server/authServerApi";
import { resolveNodeRequestProtocol } from "@/server/middleware/authMiddleware";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import * as quoteRepo from "@/server/db/repositories/quoteRepository";
import { handleAdminModulesFetchApi } from "@/server/adminModulesApi";

describe("Admin Phase 3B — Security Hardening (CF-17, CF-18, CF-21, CF-32)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("CF-17: Admin CSP omits unsafe-inline and wildcard https: in script-src and attaches nonces cleanly", () => {
    const staticCsp = SECURITY_HEADERS["Content-Security-Policy"] || "";
    const scriptSrc =
      staticCsp
        .split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith("script-src")) || "";
    expect(scriptSrc).toBe("script-src 'self'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toMatch(/\shttps:(?:$|;|\s)/);

    process.env["NODE_ENV"] = "production";
    const nonce = "AdmNonce_12345";
    const res = applySecurityHeaders(
      new Response("<html></html>"),
      new Request("https://admin.hvvertex.in/"),
      { cspNonce: nonce },
    );
    expect(res.headers.get("Content-Security-Policy")).toContain(
      `script-src 'self' 'nonce-${nonce}'`,
    );

    const httpSpoof = getSecurityHeaders(
      new Request("http://admin.hvvertex.in/", { headers: { "x-forwarded-proto": "https" } }),
    );
    expect(httpSpoof["Strict-Transport-Security"]).toBeUndefined();
  });

  it("CF-21: Admin enforces MIN_PASSWORD_LENGTH=8 on registration, reset, and password change", async () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);

    const regRes = await handleRegister({
      name: "Admin Candidate",
      email: "cand@hvvertex.in",
      phone: "9876543210",
      password: "1234567",
    });
    expect(regRes.success).toBe(false);
    expect(regRes.error).toMatch(/at least 8 characters/i);

    const resetRes = await handleResetPassword({
      challengeId: "ch_1",
      code: "123456",
      newPassword: "1234567",
    });
    expect(resetRes.success).toBe(false);
    expect(resetRes.error).toMatch(/at least 8 characters/i);

    const chgRes = await handleChangePassword({
      userId: "adm_1",
      currentSessionId: "s_1",
      body: {
        currentPassword: "OldPassword!1",
        newPassword: "short77",
        confirmPassword: "short77",
      },
    });
    expect(chgRes.success).toBe(false);
    expect(chgRes.statusCode).toBe(400);
    expect(chgRes.error).toMatch(/at least 8 characters/i);
  });

  it("CF-18: Admin downloads RFQ attachments stored via R2 object storage", async () => {
    process.env["STORAGE_PROVIDER"] = "r2";
    process.env["R2_ACCOUNT_ID"] = "acc123";
    process.env["R2_BUCKET"] = "hv-bucket";
    process.env["R2_ACCESS_KEY_ID"] = "ak_test";
    process.env["R2_SECRET_ACCESS_KEY"] = "sk_test";

    const pdfBytes = Buffer.from("%PDF-1.4\n%Admin R2 Download\n%%EOF", "ascii");
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm", userId: "usr_adm", role: "ADMIN" } as any,
      user: { id: "usr_adm", email: "admin@hvvertex.in", role: "ADMIN" } as any,
    });
    vi.spyOn(quoteRepo, "findRfqAttachmentById").mockResolvedValue({
      id: "rfqatt_r2_1",
      fileName: "blueprint.pdf",
      fileType: "application/pdf",
      fileSize: pdfBytes.length,
      storagePath: "r2://hv-bucket/rfq/rfqatt_r2_1/blueprint.pdf",
      storageBackend: "r2",
      createdAt: new Date().toISOString(),
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(new Uint8Array(pdfBytes), {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      }),
    );

    const res = await handleAdminModulesFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/quotes/attachments/rfqatt_r2_1?download=1"),
    );
    expect(res?.status).toBe(200);
    expect(Buffer.from(await res!.arrayBuffer()).equals(pdfBytes)).toBe(true);
  });

  it("CF-32: Admin resolveNodeRequestProtocol trusts x-forwarded-proto only when TRUST_PROXY=true", () => {
    delete process.env["TRUST_PROXY"];
    const req = { headers: { "x-forwarded-proto": "https" }, socket: {} } as any;
    expect(resolveNodeRequestProtocol(req)).toBe("http");

    process.env["TRUST_PROXY"] = "true";
    expect(resolveNodeRequestProtocol(req)).toBe("https");
  });
});
