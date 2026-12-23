import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { closePool, query, withTransaction } from "../server/db";
import * as catalogRepo from "../server/db/repositories/catalogRepository";
import * as orderRepo from "../server/db/repositories/orderRepository";

describe("Admin Phase 3A PostgreSQL 17 — CF-15 Atomic Inventory & CF-26 Retry Verification", () => {
  const ts = Date.now();
  const catSlug = `adm-p3a-cat-${ts}`;
  const prodMissingSlug = `adm-p3a-noinv-${ts}`;
  const prodRaceSlug = `adm-p3a-race-${ts}`;
  const skuMissingInv = `ADM-P3A-NOINV-${ts}`;
  const skuRace = `ADM-P3A-RACE-${ts}`;

  let categoryId = "";
  let prodMissingId = "";
  let variantMissingId = "";
  let prodRaceId = "";
  let variantRaceId = "";

  const baseShipping = {
    recipientName: "Admin Phase 3A Buyer",
    line1: "Plot 8, Industrial Park",
    city: "Visakhapatnam",
    state: "Andhra Pradesh",
    postalCode: "530012",
    country: "India",
    phone: "9876543210",
  };

  beforeAll(async () => {
    const cat = await catalogRepo.createCategory({
      name: `Admin P3A Bolts ${ts}`,
      slug: catSlug,
      isActive: true,
    });
    categoryId = cat.id;

    const pMissing = await catalogRepo.createProduct({
      categoryId,
      name: `Admin P3A Missing Inventory Bolt ${ts}`,
      slug: prodMissingSlug,
      price: 250,
      mrp: 300,
      inStock: true,
    });
    prodMissingId = pMissing.id;
    variantMissingId = `adm_var_noinv_${ts}`;
    await query(
      `INSERT INTO product_variants (id, product_id, name, sku, pack_size, pack_quantity, price, mrp, created_at, updated_at)
       VALUES ($1, $2, 'M8 x 30', $3, 'Pack of 100', 100, 250, 300, NOW(), NOW());`,
      [variantMissingId, prodMissingId, skuMissingInv],
    );
    await query("DELETE FROM inventory WHERE variant_id = $1;", [variantMissingId]);

    const pRace = await catalogRepo.createProduct({
      categoryId,
      name: `Admin P3A Atomic Stock Bolt ${ts}`,
      slug: prodRaceSlug,
      price: 500,
      mrp: 600,
      inStock: true,
      variants: [
        {
          name: "M10 x 40",
          sku: skuRace,
          packSize: "Pack of 100",
          packQuantity: 100,
          price: 500,
          mrp: 600,
          stockQuantity: 1,
          inStock: true,
        },
      ],
    });
    prodRaceId = pRace.id;
    variantRaceId = pRace.variants![0]!.id;
  });

  afterAll(async () => {
    try {
      await query(
        "DELETE FROM inventory_movements WHERE order_id IN (SELECT id FROM orders WHERE order_number LIKE $1);",
        [`HV-AP3A-${ts}%`],
      );
      await query(
        "DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE order_number LIKE $1);",
        [`HV-AP3A-${ts}%`],
      );
      await query("DELETE FROM orders WHERE order_number LIKE $1;", [`HV-AP3A-${ts}%`]);
      await query("DELETE FROM inventory WHERE variant_id IN ($1, $2);", [
        variantMissingId,
        variantRaceId,
      ]);
      await query("DELETE FROM product_variants WHERE id IN ($1, $2);", [
        variantMissingId,
        variantRaceId,
      ]);
      await query("DELETE FROM products WHERE id IN ($1, $2);", [prodMissingId, prodRaceId]);
      await query("DELETE FROM categories WHERE id = $1;", [categoryId]);
    } catch {}
    await closePool();
  });

  it("CF-15: fails closed when a variant lacks an inventory row and rolls back order insertion", async () => {
    const orderNumber = `HV-AP3A-${ts}-NOINV`;
    const res = await orderRepo.createOrderInDb({
      orderNumber,
      customerName: "Admin NoInv",
      customerEmail: "adm-noinv@example.com",
      customerPhone: "9876543210",
      shippingAddress: baseShipping,
      items: [
        {
          productId: prodMissingId,
          productName: "Admin P3A Missing Inventory Bolt",
          variantId: variantMissingId,
          sku: skuMissingInv,
          packSize: "Pack of 100",
          quantity: 1,
          unitPrice: 250,
        },
      ],
      paymentMethod: "COD",
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/inventory unavailable/i);

    const persisted = await query("SELECT id FROM orders WHERE order_number = $1;", [orderNumber]);
    expect(persisted.rowCount).toBe(0);
  });

  it("CF-15: rolls back order creation on insufficient stock and serializes concurrent PG17 orders", async () => {
    // 1. Single insufficient-quantity attempt leaves zero order rows
    const failOrderNum = `HV-AP3A-${ts}-OVER`;
    const overRes = await orderRepo.createOrderInDb({
      orderNumber: failOrderNum,
      customerName: "Admin OverQty",
      customerEmail: "adm-over@example.com",
      customerPhone: "9876543210",
      shippingAddress: baseShipping,
      items: [
        {
          productId: prodRaceId,
          productName: "Admin P3A Atomic Stock Bolt",
          variantId: variantRaceId,
          sku: skuRace,
          packSize: "Pack of 100",
          quantity: 5,
          unitPrice: 500,
        },
      ],
      paymentMethod: "COD",
    });
    expect(overRes.success).toBe(false);
    expect(overRes.error).toMatch(/insufficient stock/i);
    const persistedOver = await query("SELECT id FROM orders WHERE order_number = $1;", [
      failOrderNum,
    ]);
    expect(persistedOver.rowCount).toBe(0);

    // 2. Concurrent single-unit attempts: strictly 1 wins, 2 roll back with 0 orders persisted
    const attempt = (idx: number) =>
      orderRepo.createOrderInDb({
        id: `ord_ap3a_${ts}_${idx}_${randomUUID().slice(0, 6)}`,
        orderNumber: `HV-AP3A-${ts}-RACE-${idx}`,
        customerName: `Admin Race ${idx}`,
        customerEmail: `adm-race${idx}@example.com`,
        customerPhone: "9876543210",
        shippingAddress: baseShipping,
        items: [
          {
            productId: prodRaceId,
            productName: "Admin P3A Atomic Stock Bolt",
            variantId: variantRaceId,
            sku: skuRace,
            packSize: "Pack of 100",
            quantity: 1,
            unitPrice: 500,
          },
        ],
        paymentMethod: "COD",
      });

    const results = await Promise.all([attempt(1), attempt(2), attempt(3)]);
    const successes = results.filter((r) => r.success);
    const failures = results.filter((r) => !r.success);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(2);

    const raceOrderCount = await query("SELECT id FROM orders WHERE order_number LIKE $1;", [
      `HV-AP3A-${ts}-RACE-%`,
    ]);
    expect(raceOrderCount.rowCount).toBe(1);

    const invCheck = await query<any>(
      "SELECT quantity_available, quantity_reserved FROM inventory WHERE variant_id = $1;",
      [variantRaceId],
    );
    expect(Number(invCheck.rows[0].quantity_available)).toBe(0);
    expect(Number(invCheck.rows[0].quantity_reserved)).toBe(1);
  });

  it("CF-26: retries PG 40P01 deadlock inside withTransaction against live PostgreSQL 17", async () => {
    let attempts = 0;
    const outcome = await withTransaction(async (client) => {
      attempts += 1;
      const res = await client.query<{ ok: number }>("SELECT 1 AS ok;");
      if (attempts === 1) {
        const err: any = new Error("deadlock detected");
        err.code = "40P01";
        throw err;
      }
      return res.rows[0]!.ok;
    });

    expect(attempts).toBe(2);
    expect(outcome).toBe(1);
  });
});
