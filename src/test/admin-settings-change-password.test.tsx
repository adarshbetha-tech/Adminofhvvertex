import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import AdminSettings from "@/admin/pages/Settings";
import { ToastProvider } from "@/admin/context/ToastContext";

const CURRENT_PW = "OldAdminSecret!123";
const NEW_PW = "NewAdminSecret!456";

function mockSettingsPageDefaults(
  changePasswordHandler?: (url: string, init?: RequestInit) => Promise<Response>,
) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input: any, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input?.url || "";
      if (url.includes("/api/admin/settings")) {
        return new Response(
          JSON.stringify({
            success: true,
            settings: { store_info: { linkedinUrl: "", instagramUrl: "" } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/auth/change-password") && changePasswordHandler) {
        return changePasswordHandler(url, init);
      }
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
}

function renderSettings() {
  return render(
    <ToastProvider>
      <AdminSettings
        healthStatus={{ status: "UP" }}
        currentAdminUser={{
          id: "admin-1",
          email: "hr@hvvertex.in",
          fullName: "HR Admin",
          role: "ADMIN",
        }}
      />
    </ToastProvider>,
  );
}

describe("Phase 2.3: Admin Settings Change Password UI", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("toggles Show/Hide visibility on password fields and submits successfully with credentials: include", async () => {
    let resolvePending!: (res: Response) => void;
    const fetchSpy = mockSettingsPageDefaults(
      () =>
        new Promise<Response>((resolve) => {
          resolvePending = resolve;
        }),
    );

    renderSettings();

    const currentInput = screen.getByTestId("settings-current-password-input") as HTMLInputElement;
    const newInput = screen.getByTestId("settings-new-password-input") as HTMLInputElement;
    const confirmInput = screen.getByTestId("settings-confirm-password-input") as HTMLInputElement;

    expect(currentInput.type).toBe("password");
    expect(newInput.type).toBe("password");
    expect(confirmInput.type).toBe("password");

    fireEvent.click(screen.getByTestId("toggle-current-password-visibility"));
    fireEvent.click(screen.getByTestId("toggle-new-password-visibility"));
    fireEvent.click(screen.getByTestId("toggle-confirm-password-visibility"));

    expect(currentInput.type).toBe("text");
    expect(newInput.type).toBe("text");
    expect(confirmInput.type).toBe("text");

    fireEvent.change(currentInput, { target: { value: CURRENT_PW } });
    fireEvent.change(newInput, { target: { value: NEW_PW } });
    fireEvent.change(confirmInput, { target: { value: NEW_PW } });

    const submitBtn = screen.getByTestId("settings-change-password-submit") as HTMLButtonElement;
    fireEvent.click(submitBtn);

    // Button disables while processing
    await waitFor(() => {
      expect(submitBtn.disabled).toBe(true);
      expect(submitBtn.textContent).toContain("Updating Password");
    });

    resolvePending(
      new Response(
        JSON.stringify({
          success: true,
          message: "Password updated successfully. Other active sessions have been signed out.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const successBanner = await screen.findByTestId("change-password-success");
    expect(successBanner.textContent).toContain("Password updated successfully");

    await waitFor(() => {
      expect(submitBtn.disabled).toBe(false);
    });

    // Inputs cleared and reset to hidden
    expect(currentInput.value).toBe("");
    expect(newInput.value).toBe("");
    expect(confirmInput.value).toBe("");
    expect(currentInput.type).toBe("password");

    // Verify request payload & credentials: include
    const changeCall = fetchSpy.mock.calls.find(([u]) =>
      String(u).includes("/api/auth/change-password"),
    );
    expect(changeCall).toBeDefined();
    expect(changeCall?.[1]?.method).toBe("POST");
    expect(changeCall?.[1]?.credentials).toBe("include");
    expect(JSON.parse(String(changeCall?.[1]?.body))).toEqual({
      currentPassword: CURRENT_PW,
      newPassword: NEW_PW,
      confirmPassword: NEW_PW,
    });

    // Never store passwords in localStorage or sessionStorage
    const allLocal = JSON.stringify(localStorage);
    const allSession = JSON.stringify(sessionStorage);
    expect(allLocal).not.toContain(CURRENT_PW);
    expect(allLocal).not.toContain(NEW_PW);
    expect(allSession).not.toContain(CURRENT_PW);
    expect(allSession).not.toContain(NEW_PW);
  });

  it("validates required fields and mismatched password confirmation before calling the server", async () => {
    const fetchSpy = mockSettingsPageDefaults();
    renderSettings();

    // Missing required fields
    fireEvent.click(screen.getByTestId("settings-change-password-submit"));
    const requiredErr = await screen.findByTestId("change-password-error");
    expect(requiredErr.textContent).toMatch(/required/i);

    // Mismatched passwords
    fireEvent.change(screen.getByTestId("settings-current-password-input"), {
      target: { value: CURRENT_PW },
    });
    fireEvent.change(screen.getByTestId("settings-new-password-input"), {
      target: { value: NEW_PW },
    });
    fireEvent.change(screen.getByTestId("settings-confirm-password-input"), {
      target: { value: "DifferentPassword!789" },
    });

    fireEvent.click(screen.getByTestId("settings-change-password-submit"));
    const mismatchErr = await screen.findByTestId("change-password-error");
    expect(mismatchErr.textContent).toMatch(/do not match/i);

    const changeCalls = fetchSpy.mock.calls.filter(([u]) =>
      String(u).includes("/api/auth/change-password"),
    );
    expect(changeCalls).toHaveLength(0);
    expect(screen.queryByTestId("change-password-success")).toBeNull();
  });

  it("displays server error on incorrect current password (401) and never simulates success", async () => {
    mockSettingsPageDefaults(
      async () =>
        new Response(JSON.stringify({ success: false, error: "Current password is incorrect." }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
    );

    renderSettings();

    fireEvent.change(screen.getByTestId("settings-current-password-input"), {
      target: { value: "WrongCurrent!999" },
    });
    fireEvent.change(screen.getByTestId("settings-new-password-input"), {
      target: { value: NEW_PW },
    });
    fireEvent.change(screen.getByTestId("settings-confirm-password-input"), {
      target: { value: NEW_PW },
    });
    fireEvent.click(screen.getByTestId("settings-change-password-submit"));

    const errorBanner = await screen.findByTestId("change-password-error");
    expect(errorBanner.textContent).toContain("Current password is incorrect.");
    expect(screen.queryByTestId("change-password-success")).toBeNull();
  });

  it("displays API/network errors clearly and never simulates success", async () => {
    mockSettingsPageDefaults(async () => {
      throw new Error("Connection reset");
    });

    renderSettings();

    fireEvent.change(screen.getByTestId("settings-current-password-input"), {
      target: { value: CURRENT_PW },
    });
    fireEvent.change(screen.getByTestId("settings-new-password-input"), {
      target: { value: NEW_PW },
    });
    fireEvent.change(screen.getByTestId("settings-confirm-password-input"), {
      target: { value: NEW_PW },
    });
    fireEvent.click(screen.getByTestId("settings-change-password-submit"));

    const errorBanner = await screen.findByTestId("change-password-error");
    expect(errorBanner.textContent).toMatch(/Unable to reach the authentication service/i);
    expect(screen.queryByTestId("change-password-success")).toBeNull();
  });
});
