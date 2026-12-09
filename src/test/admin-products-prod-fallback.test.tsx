import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import React from "react";
import AdminProducts from "@/admin/pages/Products";
import { ToastProvider } from "@/admin/context/ToastContext";
import { getAdminProducts } from "@/admin/services/adminApi";

describe("HV VERTEX — getAdminProducts Production Error Handling", () => {
  const originalNodeEnv = process.env["NODE_ENV"];

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    process.env["NODE_ENV"] = originalNodeEnv;
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("throws instead of falling back to localStorage when /api/products fails in production", async () => {
    process.env["NODE_ENV"] = "production";
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, error: "Database connection lost" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(getAdminProducts({ limit: 10 })).rejects.toThrow(/HTTP 500/);
  });

  it("keeps the localStorage fallback when NODE_ENV is not production", async () => {
    process.env["NODE_ENV"] = "development";
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("Network offline"));

    const res = await getAdminProducts({ limit: 10 });
    expect(Array.isArray(res.products)).toBe(true);
    expect(res.products.length).toBeGreaterThan(0);
  });

  it("shows Products error state with Retry in production and recovers when Retry succeeds", async () => {
    process.env["NODE_ENV"] = "production";

    let productCalls = 0;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/api/categories")) {
        return new Response(JSON.stringify({ success: true, categories: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      productCalls += 1;
      if (productCalls === 1) {
        return new Response(JSON.stringify({ success: false, error: "Catalog unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          success: true,
          products: [
            {
              id: "prod-slotted-chhd",
              slug: "slotted-chhd-screw",
              name: "Slotted CHHD Screw",
              price: 1,
              mrp: 16,
              status: "ACTIVE",
              variants: [{ id: "v1", sku: "NCHM306-1P", price: 1, stockQuantity: 50 }],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    render(
      <ToastProvider>
        <AdminProducts />
      </ToastProvider>,
    );

    const errorBanner = await screen.findByTestId("products-error-banner");
    expect(errorBanner.textContent).toContain("HTTP 503");

    const retryBtn = screen.getByTestId("products-retry-btn");
    expect(retryBtn).toHaveTextContent("Retry");

    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.queryByTestId("products-error-banner")).toBeNull();
    });
    expect(fetchSpy).toHaveBeenCalled();
  });
});
