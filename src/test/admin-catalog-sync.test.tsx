import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { MOCK_PRODUCTS } from "@/admin/mock-data/mockData";
import { getAdminProducts } from "@/admin/services/adminApi";
import { handleCatalogFetchApi } from "@/server/catalogApi";
import * as catalogRepo from "@/server/db/repositories/catalogRepository";
import * as sessionRepo from "@/server/db/repositories/sessionRepository";
import * as userRepo from "@/server/db/repositories/userRepository";

describe("Admin Catalog Sync: Mock Data, Image Paths & Catalog Write Endpoints", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("contains exact 39 canonical products with local product images", async () => {
    expect(MOCK_PRODUCTS).toHaveLength(39);
    const publicDir = path.resolve(process.cwd(), "public/images/products");
    const filesOnDisk = fs.readdirSync(publicDir);
    expect(filesOnDisk.length).toBeGreaterThanOrEqual(39);

    for (const p of MOCK_PRODUCTS) {
      const imgUrl = p.imageUrl || "";
      expect(imgUrl).toBeTruthy();
      if (imgUrl.startsWith("/images/products/")) {
        const filePath = path.resolve(process.cwd(), "public", imgUrl.replace(/^\//, ""));
        expect(fs.existsSync(filePath)).toBe(true);
      }
      expect(Number(p.price)).toBe(1);
    }

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("offline unit test"));
    await expect(getAdminProducts({ page: 1, limit: 100 })).rejects.toThrow("offline unit test");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          products: [
            {
              id: "prod-pan-head-screw",
              slug: "pan-head-screw",
              name: "Pan Head Screw",
              price: 1,
              mrp: 16,
              status: "ACTIVE",
              imageUrl: "/images/products/pan-head-screw.jpg",
              variants: [
                { id: "var-1", name: "M4 - 1 Piece", sku: "PHS-1", price: 1, stockQuantity: 100 },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const adminRes = await getAdminProducts({ page: 1, limit: 100 });
    expect(adminRes.success).toBe(true);
    expect(adminRes.products).toHaveLength(1);
    expect(adminRes.products[0].slug).toBe("pan-head-screw");
  });

  it("enforces admin auth on PATCH /api/products/:id and persists updates via catalogRepository", async () => {
    const unauthRes = await handleCatalogFetchApi(
      new Request("http://localhost:3001/api/products/prod-pan-head-screw", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price: 99 }),
      }),
    );
    expect(unauthRes?.status).toBe(403);

    vi.spyOn(sessionRepo, "findSessionByTokenHash").mockResolvedValue({
      id: "sess_adm_cat",
      userId: "adm_cat_1",
      tokenHash: "hash",
      role: "ADMIN",
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      lastActiveAt: new Date(),
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValue({
      id: "adm_cat_1",
      name: "Admin",
      fullName: "Admin",
      email: "hr@hvvertex.in",
      phone: "+919876543210",
      role: "ADMIN",
      status: "ACTIVE",
      isActive: true,
      mfaEnabled: true,
      emailVerified: true,
      createdAt: new Date().toISOString(),
      passwordHash: "pbkdf2:sha512:220000:00:00",
    });
    vi.spyOn(sessionRepo, "touchSession").mockResolvedValue(undefined);
    const updateSpy = vi.spyOn(catalogRepo, "updateProduct").mockResolvedValue({
      id: "prod-pan-head-screw",
      slug: "pan-head-screw",
      name: "Pan Head Screw",
      price: 42,
      imageUrl: "/images/products/plain-washer.jpg",
      variants: [
        { id: "var-1", name: "M4 - 1 Piece", sku: "PHS-1", price: 42, stockQuantity: 100 },
      ],
    } as any);

    const authRes = await handleCatalogFetchApi(
      new Request("http://localhost:3001/api/products/prod-pan-head-screw", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-admin-session",
        },
        body: JSON.stringify({
          price: 42,
          applyPriceToAllVariants: true,
          imageUrl: "/images/products/plain-washer.jpg",
        }),
      }),
    );
    expect(authRes?.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    const json = await authRes?.json();
    expect(json.product.price).toBe(42);
    expect(json.product.imageUrl).toBe("/images/products/plain-washer.jpg");
  });
});
