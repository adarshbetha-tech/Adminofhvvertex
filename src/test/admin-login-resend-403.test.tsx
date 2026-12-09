import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import AdminLogin from "@/admin/pages/Login";
import { getStoredSession, loginUser, setStoredSession } from "@/admin/services/authApi";

describe("HV VERTEX Admin — Resend 403 Domain Error & Login Security", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setStoredSession(null);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("Admin loginUser and AdminLogin surface Resend 403 error instead of falling back to frontend-dev", async () => {
    const resend403Msg =
      "Resend error (403): The hvvertex.in domain is not verified.";

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({
        success: false,
        error: resend403Msg,
      }),
    });

    await expect(
      loginUser({
        email: "admin",
        password: "AdminPassword123!",
      }),
    ).rejects.toThrow(/Resend error \(403\)/i);

    const onLoginSuccess = vi.fn();
    render(<AdminLogin onLoginSuccess={onLoginSuccess} />);

    fireEvent.change(screen.getByPlaceholderText(/Enter username or email/i), {
      target: { value: "admin@hvvertex.in" },
    });
    fireEvent.change(screen.getByPlaceholderText(/••••••••••••/i), {
      target: { value: "ValidAdminPass123!" },
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("login-submit-btn"));
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(/Resend error \(403\)/i);
    expect(screen.queryByTestId("mfa-code-input")).toBeNull();
    expect(onLoginSuccess).not.toHaveBeenCalled();
    expect(getStoredSession()).toBeNull();
  });

  it("AdminLogin supports Resend OTP and surfaces email delivery errors clearly", async () => {
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url === "/api/auth/login-step1") {
        return {
          ok: true,
          json: async () => ({
            success: true,
            step: "2fa",
            challengeId: "ch_admin_resend_1",
            emailMasked: "h***@hvvertex.in",
            resendCooldownSeconds: 0,
          }),
        };
      }
      if (url === "/api/auth/resend-2fa") {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            success: false,
            error: "Resend error (403): The hvvertex.in domain is not verified.",
          }),
        };
      }
      return { ok: false, json: async () => ({ success: false }) };
    });

    render(<AdminLogin onLoginSuccess={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText(/Enter username or email/i), {
      target: { value: "admin@hvvertex.in" },
    });
    fireEvent.change(screen.getByPlaceholderText(/••••••••••••/i), {
      target: { value: "ValidAdminPass123!" },
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("login-submit-btn"));
    });

    const resendBtn = await screen.findByTestId("mfa-resend-btn");
    await act(async () => {
      fireEvent.click(resendBtn);
    });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Resend error \(403\)/i);
    });
  });

  it("Keeps Resend credentials strictly server-side and avoids hardcoded dev password backdoors in admin frontend auth", () => {
    const authApiSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/admin/services/authApi.ts"),
      "utf-8",
    );
    expect(authApiSource).not.toContain("RESEND_API_KEY");
    expect(authApiSource).not.toContain("AdminPassword123!");
    expect(authApiSource).not.toContain("admin123");
  });
});
