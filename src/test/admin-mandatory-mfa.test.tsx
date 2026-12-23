import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import AdminLogin from "@/admin/pages/Login";
import {
  getStoredSession,
  setStoredSession,
  loginUser,
  verifyMfaLogin,
} from "@/admin/services/authApi";
import { handleLoginStep1, handleVerify2Fa } from "@/server/authServerApi";
import * as userRepo from "@/server/db/repositories/userRepository";
import * as otpRepo from "@/server/db/repositories/otpRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as emailModule from "@/server/email";
import { hashPassword, hashVerificationCode } from "@/server/crypto";

const TEST_ADMIN_EMAIL = "test-admin@example.com";
const TEST_ADMIN_PASSWORD = "TestAdminPassword!99";
const TEST_OTP_CODE = "482913";

function mockAdminFetchSuccess() {
  return vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/auth/login-step1") {
      return {
        ok: true,
        json: async () => ({
          success: true,
          step: "2fa",
          challengeId: "ch_admin_test_1",
          emailMasked: "t*********n@example.com",
        }),
      };
    }
    if (url === "/api/auth/verify-2fa") {
      const parsed = JSON.parse(String(init?.body || "{}"));
      if (parsed.code === TEST_OTP_CODE) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            token: "sess_admin_mock_tok",
            user: {
              id: "admin-test-01",
              fullName: "Administrator",
              name: "Administrator",
              email: TEST_ADMIN_EMAIL,
              role: "ADMIN",
              status: "ACTIVE",
              createdAt: new Date().toISOString(),
            },
          }),
        };
      }
      return {
        ok: false,
        json: async () => ({
          success: false,
          error: "Invalid verification code. Please check and try again.",
        }),
      };
    }
    return { ok: false, json: async () => ({ success: false }) };
  });
}

describe("HV VERTEX — Admin Login: Mandatory Two-Step Verification", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setStoredSession(null);
    vi.restoreAllMocks();
  });

  describe("1. Default Checked State & Checkbox Visibility", () => {
    it("automatically enables Two-Step Verification by default on mount", () => {
      render(<AdminLogin onLoginSuccess={vi.fn()} />);

      const mfaCheckbox = screen.getByTestId("admin-mfa-checkbox") as HTMLInputElement;
      expect(mfaCheckbox).toBeInTheDocument();
      expect(mfaCheckbox.checked).toBe(true);
      expect(screen.queryByTestId("admin-mfa-inline-error")).toBeNull();
    });
  });

  describe("2. Manually Unchecking & Inline Validation Message", () => {
    it("displays inline validation message when Two-Step Verification is unchecked", () => {
      render(<AdminLogin onLoginSuccess={vi.fn()} />);

      const mfaCheckbox = screen.getByTestId("admin-mfa-checkbox") as HTMLInputElement;
      expect(mfaCheckbox.checked).toBe(true);

      fireEvent.click(mfaCheckbox);
      expect(mfaCheckbox.checked).toBe(false);

      const inlineError = screen.getByTestId("admin-mfa-inline-error");
      expect(inlineError).toBeInTheDocument();
      expect(inlineError.textContent).toContain(
        "Two-step verification is required for Admin Portal access. Please enable it to continue.",
      );
    });

    it("removes the validation message automatically when checkbox is enabled again", () => {
      render(<AdminLogin onLoginSuccess={vi.fn()} />);

      const mfaCheckbox = screen.getByTestId("admin-mfa-checkbox") as HTMLInputElement;
      fireEvent.click(mfaCheckbox);
      expect(screen.getByTestId("admin-mfa-inline-error")).toBeInTheDocument();

      fireEvent.click(mfaCheckbox);
      expect(mfaCheckbox.checked).toBe(true);
      expect(screen.queryByTestId("admin-mfa-inline-error")).toBeNull();
    });

    it("stops login process and displays validation message if submitted while unchecked", async () => {
      const onLoginSuccess = vi.fn();
      render(<AdminLogin onLoginSuccess={onLoginSuccess} />);

      const mfaCheckbox = screen.getByTestId("admin-mfa-checkbox") as HTMLInputElement;
      fireEvent.click(mfaCheckbox);

      const submitBtn = screen.getByTestId("login-submit-btn");
      await act(async () => {
        fireEvent.click(submitBtn);
      });

      const inlineError = screen.getByTestId("admin-mfa-inline-error");
      expect(inlineError).toBeInTheDocument();
      expect(inlineError.textContent).toContain(
        "Two-step verification is required for Admin Portal access. Please enable it to continue.",
      );
      expect(onLoginSuccess).not.toHaveBeenCalled();
      expect(getStoredSession()).toBeNull();
    });
  });

  describe("3. Login Flow & Verification Code Requirement", () => {
    it("transitions to verification view when valid credentials are submitted with 2FA enabled", async () => {
      globalThis.fetch = mockAdminFetchSuccess();
      render(<AdminLogin onLoginSuccess={vi.fn()} />);

      fireEvent.change(screen.getByPlaceholderText(/Enter username or email/i), {
        target: { value: TEST_ADMIN_EMAIL },
      });
      fireEvent.change(screen.getByPlaceholderText(/••••••••••••/i), {
        target: { value: TEST_ADMIN_PASSWORD },
      });

      const submitBtn = screen.getByTestId("login-submit-btn");
      await act(async () => {
        fireEvent.click(submitBtn);
      });

      expect(await screen.findByTestId("mfa-code-input")).toBeInTheDocument();
      expect(screen.getByTestId("mfa-verify-btn")).toBeInTheDocument();
      expect(getStoredSession()).toBeNull();
    });

    it("successfully logs in when valid 6-digit verification code is entered", async () => {
      globalThis.fetch = mockAdminFetchSuccess();
      const onLoginSuccess = vi.fn();
      render(<AdminLogin onLoginSuccess={onLoginSuccess} />);

      fireEvent.change(screen.getByPlaceholderText(/Enter username or email/i), {
        target: { value: TEST_ADMIN_EMAIL },
      });
      fireEvent.change(screen.getByPlaceholderText(/••••••••••••/i), {
        target: { value: TEST_ADMIN_PASSWORD },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId("login-submit-btn"));
      });

      const codeInput = await screen.findByTestId("mfa-code-input");
      fireEvent.change(codeInput, { target: { value: TEST_OTP_CODE } });

      const verifyBtn = screen.getByTestId("mfa-verify-btn");
      await act(async () => {
        fireEvent.click(verifyBtn);
      });

      await waitFor(() => {
        expect(onLoginSuccess).toHaveBeenCalledTimes(1);
      });
      const session = getStoredSession();
      expect(session).not.toBeNull();
      expect(session?.role).toBe("ADMIN");
      expect(session?.email).toBe(TEST_ADMIN_EMAIL);
    });

    it("rejects invalid verification code and does NOT grant admin session", async () => {
      globalThis.fetch = mockAdminFetchSuccess();
      const onLoginSuccess = vi.fn();
      render(<AdminLogin onLoginSuccess={onLoginSuccess} />);

      fireEvent.change(screen.getByPlaceholderText(/Enter username or email/i), {
        target: { value: TEST_ADMIN_EMAIL },
      });
      fireEvent.change(screen.getByPlaceholderText(/••••••••••••/i), {
        target: { value: TEST_ADMIN_PASSWORD },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId("login-submit-btn"));
      });

      const codeInput = await screen.findByTestId("mfa-code-input");
      fireEvent.change(codeInput, { target: { value: "000000" } });

      const verifyBtn = screen.getByTestId("mfa-verify-btn");
      await act(async () => {
        fireEvent.click(verifyBtn);
      });

      expect(await screen.findByText(/Invalid verification code/i)).toBeInTheDocument();
      expect(onLoginSuccess).not.toHaveBeenCalled();
      expect(getStoredSession()).toBeNull();
    });
  });

  describe("4. Security & Direct Bypass Prevention", () => {
    it("calling loginUser directly does NOT grant an admin session", async () => {
      globalThis.fetch = mockAdminFetchSuccess();
      const result = await loginUser({
        email: TEST_ADMIN_EMAIL,
        password: TEST_ADMIN_PASSWORD,
      });

      expect(result.success).toBe(true);
      expect(result.step).toBe("2fa");
      expect(getStoredSession()).toBeNull();
    });

    it("verifyMfaLogin rejects invalid codes without writing to session storage", async () => {
      globalThis.fetch = mockAdminFetchSuccess();
      await expect(verifyMfaLogin({ code: "999999" })).rejects.toThrow(
        /Invalid verification code/i,
      );

      expect(getStoredSession()).toBeNull();
    });

    it("backend handleLoginStep1 issues 2FA challenge without granting session token", async () => {
      const passwordHash = await hashPassword(TEST_ADMIN_PASSWORD);
      vi.spyOn(userRepo, "findUserByEmail").mockResolvedValue({
        id: "admin-test-01",
        name: "Administrator",
        fullName: "Administrator",
        email: TEST_ADMIN_EMAIL,
        phone: "+919876543210",
        role: "ADMIN",
        status: "ACTIVE",
        isActive: true,
        mfaEnabled: true,
        emailVerified: true,
        createdAt: new Date().toISOString(),
        passwordHash,
      });
      vi.spyOn(otpRepo, "deleteOtpChallengesForEmail").mockResolvedValue(undefined);
      vi.spyOn(otpRepo, "createOtpChallenge").mockResolvedValue(undefined);
      vi.spyOn(emailModule, "sendOtpEmail").mockResolvedValue({
        success: true,
        transport: "SMTP",
        recipientMasked: "t***@example.com",
      });
      vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);

      const step1Result = await handleLoginStep1({
        email: TEST_ADMIN_EMAIL,
        password: TEST_ADMIN_PASSWORD,
      });

      expect(step1Result.success).toBe(true);
      expect(step1Result.step).toBe("2fa");
      expect(step1Result.challengeId).toBeDefined();
      expect(step1Result.user).toBeUndefined();
    });

    it("backend handleVerify2Fa rejects wrong verification code", async () => {
      vi.spyOn(otpRepo, "findOtpChallenge").mockResolvedValue({
        challengeId: "ch_test_wrong_otp",
        userId: "admin-test-01",
        email: TEST_ADMIN_EMAIL,
        role: "ADMIN",
        codeHash: hashVerificationCode(TEST_OTP_CODE),
        expiresAt: Date.now() + 300_000,
        attemptsRemaining: 5,
        lastSentAt: Date.now(),
        resendCooldownSeconds: 60,
      });
      vi.spyOn(otpRepo, "decrementOtpAttempts").mockResolvedValue(4);
      vi.spyOn(sessionRepo, "createSession").mockResolvedValue(undefined);

      const verifyResult = await handleVerify2Fa({
        challengeId: "ch_test_wrong_otp",
        code: "000000",
      });

      expect(verifyResult.success).toBe(false);
      expect(verifyResult.error).toContain("Incorrect verification code");
      expect(verifyResult.user).toBeUndefined();
    });
  });
});
