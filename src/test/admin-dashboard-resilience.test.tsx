import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getAdminProducts: vi.fn(),
  getAdminCategories: vi.fn(),
  getSystemHealth: vi.fn(),
  getAdminOrders: vi.fn(),
  getAdminReplacements: vi.fn(),
  getAdminCustomers: vi.fn(),
  getAdminQuotes: vi.fn(),
  getAdminDashboardStats: vi.fn(),
}));

vi.mock("../admin/services/adminApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../admin/services/adminApi")>();
  return {
    ...actual,
    getAdminProducts: mocks.getAdminProducts,
    getAdminCategories: mocks.getAdminCategories,
    getSystemHealth: mocks.getSystemHealth,
    getAdminOrders: mocks.getAdminOrders,
    getAdminReplacements: mocks.getAdminReplacements,
    getAdminCustomers: mocks.getAdminCustomers,
    getAdminQuotes: mocks.getAdminQuotes,
    getAdminDashboardStats: mocks.getAdminDashboardStats,
  };
});

import AdminDashboard from "../admin/pages/Dashboard";

function seedHealthyDefaults() {
  mocks.getAdminProducts.mockResolvedValue({
    products: [
      {
        id: "prod-1",
        name: "M3 SS304 Screw",
        slug: "m3-screw",
        sku: "SCR-M3",
        price: 1,
        isOfficialCatalog: true,
        category: { name: "Screws" },
        variants: [{ id: "v1", sku: "SCR-M3", price: 1, stockQuantity: 100 }],
      },
    ],
    pagination: { page: 1, limit: 100, totalItems: 1, totalPages: 1 },
  });
  mocks.getAdminCategories.mockResolvedValue({
    categories: [{ id: "cat-1", name: "Screws", slug: "screws" }],
  });
  mocks.getSystemHealth.mockResolvedValue({
    status: "UP",
    mode: "LIVE_POSTGRESQL",
    database: { connected: true, type: "PostgreSQL", name: "hv_vertex_ecommerce" },
    timestamp: "2026-11-28T10:00:00.000Z",
  });
  mocks.getAdminOrders.mockResolvedValue({
    orders: [
      {
        id: "ord-1",
        orderNumber: "VTX-101",
        customerName: "Anil Kumar",
        customerEmail: "anil@example.com",
        totalAmount: 149,
        orderStatus: "DELIVERED",
        paymentStatus: "PAID",
        paymentMethod: "CASHFREE",
        createdAt: new Date().toISOString(),
        items: [{ productName: "M3 SS304 Screw", sku: "SCR-M3", quantity: 100, lineTotal: 100 }],
      },
    ],
    pagination: { page: 1, limit: 50, totalItems: 1, totalPages: 1 },
    isImplemented: true,
    isLive: true,
  });
  mocks.getAdminReplacements.mockResolvedValue({ replacements: [] });
  mocks.getAdminCustomers.mockResolvedValue({
    customers: [{ id: "c1", fullName: "Anil Kumar", email: "anil@example.com", role: "CUSTOMER" }],
    total: 42,
    pagination: { page: 1, limit: 50, totalItems: 42, totalPages: 1 },
  });
  mocks.getAdminQuotes.mockResolvedValue({ quotes: [] });
  mocks.getAdminDashboardStats.mockResolvedValue({
    payments: { successful: 5, pending: 1, failed: 0, refunded: 0 },
    customers: { total: 42, recent: [] },
    recentTransactions: [],
  });
}

describe("AdminDashboard Resilient Independent Loading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedHealthyDefaults();
  });

  afterEach(() => {
    cleanup();
  });

  it("never freezes on full-page Initializing when one telemetry endpoint fails and recovers cleanly via Retry", async () => {
    mocks.getAdminDashboardStats.mockRejectedValueOnce(new Error("Column name does not exist"));

    render(<AdminDashboard requestTimeoutMs={200} />);

    // Full-screen blocking loader should never lock out the dashboard
    expect(screen.queryByText(/Initializing Advanced Business Intelligence Telemetry/i)).toBeNull();

    // Healthy widgets render live data while failed widget displays inline error + Retry
    await waitFor(
      () => {
        expect(screen.getByTestId("kpi-total-revenue")).toBeTruthy();
        expect(screen.getByTestId("live-payments-widget-error")).toBeTruthy();
      },
      { timeout: 5000 },
    );

    expect(screen.getByTestId("live-payments-widget-error").textContent).toContain(
      "Could not load this section.",
    );

    // Clicking Retry recovers only the failed stats widget
    mocks.getAdminDashboardStats.mockResolvedValueOnce({
      payments: { successful: 9, pending: 2, failed: 0, refunded: 0 },
      customers: { total: 42, recent: [] },
      recentTransactions: [],
    });

    fireEvent.click(screen.getByTestId("live-payments-widget-retry"));

    await waitFor(() => {
      expect(screen.queryByTestId("live-payments-widget-error")).toBeNull();
    });
    expect(mocks.getAdminDashboardStats).toHaveBeenCalledTimes(2);
    expect(mocks.getAdminOrders).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, limit: 50, strict: true }),
    );
  });

  it("shows a visible timeout state and Retry button when an endpoint stalls past requestTimeoutMs", async () => {
    // Orders feed stalls forever on first attempt while other widgets resolve immediately
    mocks.getAdminOrders.mockImplementationOnce(() => new Promise(() => {}));

    render(<AdminDashboard requestTimeoutMs={50} />);

    // Healthy widgets render immediately even while orders widget is waiting on timeout
    expect(screen.getByTestId("live-payments-card")).toBeTruthy();
    expect(screen.getByTestId("revenue-chart-widget-loading").textContent).toContain("timeout:");

    await waitFor(
      () => {
        expect(screen.getByTestId("revenue-chart-widget-error")).toBeTruthy();
      },
      { timeout: 5000 },
    );

    expect(screen.getByTestId("revenue-chart-widget-error").textContent).toContain(
      "Could not load this section.",
    );
    expect(screen.getByTestId("revenue-chart-widget-error").textContent).toContain("Timed out");
    expect(screen.getByTestId("revenue-chart-widget-retry")).toBeTruthy();
  });
});
