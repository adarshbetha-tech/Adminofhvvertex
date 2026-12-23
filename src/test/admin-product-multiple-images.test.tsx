import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import AdminProducts from "@/admin/pages/Products";
import { ToastProvider } from "@/admin/context/ToastContext";
import { MOCK_PRODUCTS } from "@/admin/mock-data/mockData";

class MockFileReader {
  onload: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  readAsDataURL(file: File) {
    setTimeout(() => {
      if (this.onload) {
        this.onload({
          target: {
            result: `data:${file.type || "image/jpeg"};base64,mock_${file.name}`,
          },
        });
      }
    }, 10);
  }
}

describe("HV VERTEX — Admin Product Synchronization & Multiple Image Upload", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("FileReader", MockFileReader);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any) => {
      const url = typeof input === "string" ? input : input?.url || "";
      if (url.includes("/api/categories")) {
        return new Response(
          JSON.stringify({
            success: true,
            categories: [{ id: "cat-fasteners", name: "Fasteners", slug: "fasteners" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/products")) {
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
                categoryId: "cat-fasteners",
                categoryName: "Fasteners",
                categorySlug: "fasteners",
                imageUrl: "/images/products/slotted-chhd.jpg",
                imageGallery: ["/images/products/slotted-chhd.jpg"],
                variants: [
                  { id: "v-1", sku: "CHHD-M3", name: "M3 - 1 Piece", price: 1, stockQuantity: 100 },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  describe("Phase 1 & Phase 2: Admin Mock Catalogue Counts", () => {
    it("verifies Admin MOCK_PRODUCTS contains all 39 canonical products and 391 variants", () => {
      expect(MOCK_PRODUCTS.length).toBe(39);

      let totalAdminVariants = 0;
      MOCK_PRODUCTS.forEach((p) => {
        if (p.variants) totalAdminVariants += p.variants.length;
      });

      expect(totalAdminVariants).toBe(391);
    });
  });

  describe("Phase 4 & Phase 5: Multiple Picture Upload & Management", () => {
    it("renders Add Product form with multiple image upload file input", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("add-new-product-btn")).toBeDefined();
      });

      act(() => {
        fireEvent.click(screen.getByTestId("add-new-product-btn"));
      });

      const fileInput = (await screen.findByTestId("prod-image-file-input")) as HTMLInputElement;
      expect(fileInput).toBeDefined();
      expect(fileInput.multiple).toBe(true);
      expect(fileInput.accept).toContain(".jpg");
      expect(fileInput.accept).toContain(".png");
      expect(fileInput.accept).toContain(".webp");
    });

    it("supports selecting multiple files together and displays gallery cards with filenames", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("add-new-product-btn")).toBeDefined();
      });

      act(() => {
        fireEvent.click(screen.getByTestId("add-new-product-btn"));
      });

      const fileInput = await screen.findByTestId("prod-image-file-input");

      const file1 = new File(["dummy content 1"], "chhd_main.jpg", { type: "image/jpeg" });
      const file2 = new File(["dummy content 2"], "chhd_cad_view.png", { type: "image/png" });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [file1, file2] } });
      });

      // Wait for FileReader to resolve and render cards
      await waitFor(() => {
        expect(screen.getAllByText("chhd_main.jpg").length).toBeGreaterThan(0);
        expect(screen.getAllByText("chhd_cad_view.png").length).toBeGreaterThan(0);
      });

      expect(screen.getByText("★ Primary")).toBeDefined();
      expect(screen.getByText("2 Images")).toBeDefined();
    });

    it("appends newly selected images without removing previously selected images", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("add-new-product-btn")).toBeDefined();
      });

      act(() => {
        fireEvent.click(screen.getByTestId("add-new-product-btn"));
      });

      const fileInput = await screen.findByTestId("prod-image-file-input");

      const file1 = new File(["content 1"], "first_photo.jpg", { type: "image/jpeg" });
      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [file1] } });
      });

      await waitFor(() => {
        expect(screen.getAllByText("first_photo.jpg").length).toBeGreaterThan(0);
      });

      // Select another file later
      const file2 = new File(["content 2"], "second_photo.webp", { type: "image/webp" });
      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [file2] } });
      });

      // Both images must be present in gallery
      await waitFor(() => {
        expect(screen.getAllByText("first_photo.jpg").length).toBeGreaterThan(0);
        expect(screen.getAllByText("second_photo.webp").length).toBeGreaterThan(0);
        expect(screen.getByText("2 Images")).toBeDefined();
      });
    });

    it("supports designating a new primary product image", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("add-new-product-btn")).toBeDefined();
      });

      act(() => {
        fireEvent.click(screen.getByTestId("add-new-product-btn"));
      });

      const fileInput = await screen.findByTestId("prod-image-file-input");
      const file1 = new File(["1"], "photo_a.jpg", { type: "image/jpeg" });
      const file2 = new File(["2"], "photo_b.png", { type: "image/png" });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [file1, file2] } });
      });

      await waitFor(() => {
        expect(screen.getAllByText("photo_a.jpg").length).toBeGreaterThan(0);
        expect(screen.getAllByText("photo_b.png").length).toBeGreaterThan(0);
      });

      // Click "Set as Primary" on the second image
      const setPrimaryButtons = screen.getAllByRole("button", { name: /set as primary/i });
      act(() => {
        fireEvent.click(setPrimaryButtons[0]!);
      });

      // Photo B should now be designated primary in header summary
      await waitFor(() => {
        const primarySummary = screen.getByText(/Primary:/);
        expect(primarySummary.textContent).toContain("photo_b.png");
      });
    });

    it("supports reordering images with Move controls", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("add-new-product-btn")).toBeDefined();
      });

      act(() => {
        fireEvent.click(screen.getByTestId("add-new-product-btn"));
      });

      const fileInput = await screen.findByTestId("prod-image-file-input");
      const file1 = new File(["1"], "img_alpha.jpg", { type: "image/jpeg" });
      const file2 = new File(["2"], "img_beta.png", { type: "image/png" });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [file1, file2] } });
      });

      await waitFor(() => {
        expect(screen.getAllByText("img_alpha.jpg").length).toBeGreaterThan(0);
        expect(screen.getAllByText("img_beta.png").length).toBeGreaterThan(0);
      });

      // Move first image to right
      const moveRightButtons = screen.getAllByRole("button", { name: /move →/i });
      act(() => {
        fireEvent.click(moveRightButtons[0]!);
      });

      // Beta should now be first (index 0, primary)
      await waitFor(() => {
        const primarySummary = screen.getByText(/Primary:/);
        expect(primarySummary.textContent).toContain("img_beta.png");
      });
    });

    it("supports removing an individual image from the gallery", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("add-new-product-btn")).toBeDefined();
      });

      act(() => {
        fireEvent.click(screen.getByTestId("add-new-product-btn"));
      });

      const fileInput = await screen.findByTestId("prod-image-file-input");
      const file1 = new File(["1"], "keep_me.jpg", { type: "image/jpeg" });
      const file2 = new File(["2"], "delete_me.png", { type: "image/png" });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [file1, file2] } });
      });

      await waitFor(() => {
        expect(screen.getAllByText("keep_me.jpg").length).toBeGreaterThan(0);
        expect(screen.getAllByText("delete_me.png").length).toBeGreaterThan(0);
      });

      // Click remove button on image 2
      const removeBtn = screen.getByRole("button", { name: "Remove image 2" });
      act(() => {
        fireEvent.click(removeBtn);
      });

      // delete_me should be gone, keep_me remains
      await waitFor(() => {
        expect(screen.queryByText("delete_me.png")).toBeNull();
        expect(screen.getAllByText("keep_me.jpg").length).toBeGreaterThan(0);
        expect(screen.getByText("1 Image")).toBeDefined();
      });
    });

    it("validates file extensions and rejects unsupported formats", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("add-new-product-btn")).toBeDefined();
      });

      act(() => {
        fireEvent.click(screen.getByTestId("add-new-product-btn"));
      });

      const fileInput = await screen.findByTestId("prod-image-file-input");
      const badFile = new File(["invalid content"], "document.pdf", { type: "application/pdf" });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [badFile] } });
      });

      await waitFor(() => {
        expect(screen.getAllByText(/Unsupported format/i).length).toBeGreaterThan(0);
      });
    });

    it("validates maximum file size limit (5 MB) and rejects oversized files", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("add-new-product-btn")).toBeDefined();
      });

      act(() => {
        fireEvent.click(screen.getByTestId("add-new-product-btn"));
      });

      const fileInput = await screen.findByTestId("prod-image-file-input");
      const bigFile = new File(["x".repeat(1024)], "huge_photo.jpg", { type: "image/jpeg" });
      Object.defineProperty(bigFile, "size", { value: 6 * 1024 * 1024 });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [bigFile] } });
      });

      await waitFor(() => {
        expect(screen.getAllByText(/exceeds the 5 MB maximum limit/i).length).toBeGreaterThan(0);
      });
    });

    it("Edit Product loads existing product image gallery without erasing images", async () => {
      render(
        <ToastProvider>
          <AdminProducts />
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getAllByRole("button", { name: /^edit$/i }).length).toBeGreaterThan(0);
      });

      // Click edit on the first product
      const editButtons = screen.getAllByRole("button", { name: /^edit$/i });
      act(() => {
        fireEvent.click(editButtons[0]!);
      });

      // Verify Edit Product modal has loaded the existing product image in gallery
      await waitFor(() => {
        expect(screen.getByTestId("edit-image-preview")).toBeDefined();
        expect(screen.getByText("★ Primary")).toBeDefined();
      });
    });
  });
});
