import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import React from "react";
import AdminShell from "@/admin/layouts/AdminShell";
import { ADMIN_THEME_STORAGE_KEY } from "@/admin/context/AdminThemeContext";
import { setStoredSession } from "@/admin/services/authApi";
import { OFFICIAL_LOGO_SRC } from "@/components/Logo";
import type { AdminUser } from "@/admin/types";

const TEST_ADMIN_USER: AdminUser = {
  id: "admin-test-01",
  fullName: "Test Administrator",
  email: "admin-test@example.com",
  role: "ADMIN",
  status: "ACTIVE",
  createdAt: "2026-01-01T00:00:00.000Z",
};

vi.mock("@/admin/pages/Dashboard", () => ({
  default: () => <div data-testid="mock-dashboard-page">Mock Dashboard</div>,
}));

vi.mock("@/admin/pages/Orders", () => ({
  default: () => <div data-testid="mock-orders-page">Mock Orders</div>,
}));

vi.mock("@/admin/pages/Products", () => ({
  default: () => <div data-testid="mock-products-page">Mock Products</div>,
}));

describe("HV VERTEX — AdminShell, Theme Toggle & Sidebar Navigation", () => {
  beforeEach(() => {
    localStorage.clear();
    setStoredSession(TEST_ADMIN_USER);

    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as any;
    }
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            user: TEST_ADMIN_USER,
            status: "UP",
            products: [],
            orders: [],
            payments: [],
            messages: [],
            quotes: [],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setStoredSession(null);
    localStorage.clear();
    document.documentElement.removeAttribute("data-admin-theme");
  });

  it("renders unified shell with grouped sidebar sections, shared Logo, and plain labels", async () => {
    const { unmount } = render(
      <AdminShell initialSection="dashboard" currentUser={TEST_ADMIN_USER} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("mock-dashboard-page")).toBeInTheDocument();
    });

    // Grouped labels use plain terminology (Operations, Catalog, Management)
    expect(screen.getByText("Operations")).toBeInTheDocument();
    expect(screen.getByText("Catalog")).toBeInTheDocument();
    expect(screen.getByText("Management")).toBeInTheDocument();

    // Header title uses plain "Dashboard", never jargon
    expect(screen.getByTestId("admin-header-title")).toHaveTextContent("Dashboard");
    expect(screen.queryByText(/Advanced Business Intelligence/i)).toBeNull();
    expect(screen.queryByText(/Telemetry/i)).toBeNull();

    // Shared Logo component renders official transparent logo
    const logoImg = screen.getByAltText("HV Vertex") as HTMLImageElement;
    expect(logoImg.getAttribute("src")).toBe(OFFICIAL_LOGO_SRC);

    // Active section indicator
    const dashNav = screen.getByTestId("adm-nav-dashboard");
    expect(dashNav).toHaveAttribute("aria-current", "page");

    // Scope isolation: unmounting AdminShell removes data-admin-theme from documentElement
    unmount();
    expect(document.documentElement.hasAttribute("data-admin-theme")).toBe(false);
  });

  it("persists light/dark theme toggle under versioned localStorage key", async () => {
    const { container } = render(
      <AdminShell initialSection="dashboard" currentUser={TEST_ADMIN_USER} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("admin-theme-toggle")).toBeInTheDocument();
    });

    const themedRoot = container.querySelector("[data-admin-theme]");
    expect(themedRoot).toHaveAttribute("data-admin-theme", "light");
    expect(document.documentElement.getAttribute("data-admin-theme")).toBe("light");

    fireEvent.click(screen.getByTestId("admin-theme-toggle"));

    expect(themedRoot).toHaveAttribute("data-admin-theme", "dark");
    expect(document.documentElement.getAttribute("data-admin-theme")).toBe("dark");
    expect(localStorage.getItem(ADMIN_THEME_STORAGE_KEY)).toBe("dark");
  });

  it("navigates between admin sections via sidebar and command palette", async () => {
    render(<AdminShell initialSection="dashboard" currentUser={TEST_ADMIN_USER} />);

    await waitFor(() => {
      expect(screen.getByTestId("adm-nav-orders")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("adm-nav-orders"));

    await waitFor(() => {
      expect(screen.getByTestId("mock-orders-page")).toBeInTheDocument();
    });
    expect(screen.getByTestId("admin-header-title")).toHaveTextContent("Orders");
    expect(screen.getByTestId("adm-nav-orders")).toHaveAttribute("aria-current", "page");

    // Open command palette and jump to Products
    fireEvent.click(screen.getByTestId("admin-command-trigger"));
    const searchInput = await screen.findByPlaceholderText("Search admin sections...");
    fireEvent.change(searchInput, { target: { value: "Products" } });

    const productsOption = await screen.findByRole("option", { name: /Products/i });
    fireEvent.click(productsOption);

    await waitFor(() => {
      expect(screen.getByTestId("mock-products-page")).toBeInTheDocument();
    });
    expect(screen.getByTestId("admin-header-title")).toHaveTextContent("Products");
  });
});
