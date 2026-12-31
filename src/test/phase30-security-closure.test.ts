import { describe, it, expect, vi, afterEach } from "vitest";
import * as dbIndex from "../server/db/index";
import {
  assertValidCatalogPrice,
  deleteVariant,
} from "../server/db/repositories/catalogRepository";

describe("Phase 30 Admin Security Closure Tests", () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
  });

  it("F-07: assertValidCatalogPrice rejects <= INR 1.00 even when ALLOW_ONE_RUPEE_PRICE is set", () => {
    for (const envVal of [undefined, "", "  ", "true", " TRUE ", "false", "1"]) {
      if (envVal === undefined) delete process.env["ALLOW_ONE_RUPEE_PRICE"];
      else process.env["ALLOW_ONE_RUPEE_PRICE"] = envVal;

      expect(() => assertValidCatalogPrice(1.0, "price")).toThrow(/placeholder/i);
      expect(() => assertValidCatalogPrice(0.99, "price")).toThrow(/placeholder/i);
      expect(() => assertValidCatalogPrice(0, "price")).toThrow(/positive/i);
      expect(() => assertValidCatalogPrice(-5, "price")).toThrow(/positive/i);
      expect(() => assertValidCatalogPrice("abc", "price")).toThrow(/positive/i);
    }
    expect(assertValidCatalogPrice(12.5, "price")).toBe(12.5);
  });

  it("F-08: deleteVariant locks product_variants FOR UPDATE before order_items and inventory checks", async () => {
    const order: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        order.push(sql);
        if (/FROM product_variants WHERE id = \$1 FOR UPDATE/i.test(sql)) {
          return { rowCount: 1, rows: [{ id: "var_lock_ad" }] };
        }
        if (/FROM order_items/i.test(sql)) return { rowCount: 0, rows: [] };
        if (/FROM inventory/i.test(sql)) return { rowCount: 1, rows: [{ quantity_reserved: 0 }] };
        return { rowCount: 1, rows: [] };
      }),
    };
    vi.spyOn(dbIndex, "withTransaction").mockImplementationOnce(async (fn: any) => fn(client));
    expect(await deleteVariant("var_lock_ad")).toBe(true);
    expect(order[0]).toMatch(/FROM product_variants WHERE id = \$1 FOR UPDATE/i);
    expect(order[1]).toMatch(/FROM order_items/i);
    expect(order[2]).toMatch(/FROM inventory/i);
    expect(order[3]).toMatch(/DELETE FROM inventory/i);
    expect(order[4]).toMatch(/DELETE FROM product_variants/i);
  });
});
