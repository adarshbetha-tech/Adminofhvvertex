import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as inventoryRepo from "../server/db/repositories/inventoryRepository";
import * as catalogRepo from "../server/db/repositories/catalogRepository";
import * as orderRepo from "../server/db/repositories/orderRepository";
import * as sessionRepo from "../server/db/repositories/sessionRepository";
import * as userRepo from "../server/db/repositories/userRepository";
import { hashPassword, sha256 } from "../server/crypto";
import { query, closePool } from "../server/db";
import { handleInventoryFetchApi } from "../server/inventoryApi";

describe("Phase 3, Module 4: PostgreSQL Real-Time Inventory & Stock Movement Audit Ledger", () => {
  const runTag = Date.now();
  const testVariantSku = `INV-TEST-SKU-${runTag}`;
  const testProdId = `inv_prod_${runTag}`;
  const batchProdIds: string[] = [];
  const batchSkus: string[] = [];
  const testAdminId = `inv_admin_${runTag}`;
  const testSessionId = `inv_sess_${runTag}`;
  const testAdminSessionToken = `inv_test_sess_tok_${runTag}`;
  let testVariantId = "";

  beforeAll(async () => {
    // 1. Ensure catalog is seeded
    await catalogRepo.seedCatalogIfEmpty();

    // 1b. Provision isolated test administrator & session for REST auth tests
    const passwordHash = await hashPassword(`InvTestPass!${Date.now()}`);
    await userRepo.createUser({
      id: testAdminId,
      name: "Inventory Test Admin",
      email: `inv.admin.${Date.now()}@example.com`,
      phone: "+91 98765 00001",
      role: "ADMIN",
      passwordHash,
      isActive: true,
      mfaEnabled: true,
      emailVerified: true,
    });
    await sessionRepo.createSession({
      id: testSessionId,
      userId: testAdminId,
      tokenHash: sha256(testAdminSessionToken),
      role: "ADMIN",
      expiresAt: new Date(Date.now() + 3600_000),
    });

    // 2. Create dedicated isolated test product & variant for inventory tests
    const prod = await catalogRepo.createProduct({
      id: testProdId,
      name: "Inventory Test Precision Screw SS304",
      slug: `inv-test-screw-${Date.now()}`,
      categoryId: "sub-screws-hex",
      price: 150,
      variants: [
        {
          name: "M5 × 15 mm Inventory Test Variant",
          sku: testVariantSku,
          price: 150,
          stockQuantity: 100, // Initial stock: 100
        },
      ],
    });

    const v = prod.variants?.[0];
    if (v) testVariantId = v.id;

    // 3. Seed 15 deterministic paginated catalog fixtures across IN_STOCK / LOW_STOCK / OUT_OF_STOCK
    for (let i = 0; i < 15; i++) {
      const bProdId = `inv_batch_${runTag}_${i}`;
      const bSku = `INV-BATCH-${runTag}-${i}`;
      const stockQty = i < 10 ? 100 : i < 13 ? 5 : 0;
      await catalogRepo.createProduct({
        id: bProdId,
        name: `Inventory Batch Screw ${i}`,
        slug: `inv-batch-screw-${runTag}-${i}`,
        categoryId: "sub-screws-hex",
        price: 120 + i,
        variants: [
          {
            name: `M4 × ${10 + i} mm Batch Variant`,
            sku: bSku,
            price: 120 + i,
            stockQuantity: stockQty,
          },
        ],
      });
      batchProdIds.push(bProdId);
      batchSkus.push(bSku);
    }
  });

  afterAll(async () => {
    try {
      await query(
        "DELETE FROM stock_movements WHERE sku = $1 OR sku LIKE 'INV-TEST-%' OR sku LIKE 'INV-BATCH-%';",
        [testVariantSku],
      );
      await query("DELETE FROM order_items WHERE order_id LIKE 'inv_ord_%';");
      await query("DELETE FROM orders WHERE id LIKE 'inv_ord_%';");
      await query("DELETE FROM sessions WHERE id = $1 OR id LIKE 'inv_sess_%';", [testSessionId]);
      await query("DELETE FROM users WHERE id = $1 OR id LIKE 'inv_admin_%';", [testAdminId]);
      if (testProdId) {
        await catalogRepo.deleteProduct(testProdId);
      }
      for (const bProdId of batchProdIds) {
        await catalogRepo.deleteProduct(bProdId);
      }
      await query("DELETE FROM inventory WHERE variant_id LIKE 'var_%inv_batch_%';");
    } catch {}
    await closePool();
  });

  // ----------------------------------------------------
  // 1. Stock Retrieval & Real-Time Quantities
  // ----------------------------------------------------
  describe("1. Real-Time Stock Retrieval", () => {
    it("retrieves stock by variant ID and SKU with real-time available and reserved quantities", async () => {
      const bySku = await inventoryRepo.getStockBySku(testVariantSku);
      expect(bySku).toBeDefined();
      expect(bySku?.sku).toBe(testVariantSku);
      expect(bySku?.quantityAvailable).toBe(100);
      expect(bySku?.quantityReserved).toBe(0);
      expect(bySku?.totalStock).toBe(100);
      expect(bySku?.stockStatus).toBe("IN_STOCK");

      const byId = await inventoryRepo.getStockByVariantId(testVariantId);
      expect(byId).toBeDefined();
      expect(byId?.variantId).toBe(testVariantId);
      expect(byId?.quantityAvailable).toBe(100);
    });

    it("retrieves all inventory with pagination, search, and status filtering", async () => {
      const searchRes = await inventoryRepo.getAllInventory({ search: testVariantSku });
      expect(searchRes.total).toBeGreaterThanOrEqual(1);
      expect(searchRes.inventory[0]?.sku).toBe(testVariantSku);

      const allRes = await inventoryRepo.getAllInventory({ page: 1, limit: 10 });
      expect(allRes.inventory).toHaveLength(10);
      expect(allRes.total).toBeGreaterThanOrEqual(16);

      const page2Res = await inventoryRepo.getAllInventory({ page: 2, limit: 10 });
      expect(page2Res.inventory.length).toBeGreaterThanOrEqual(6);

      const lowStockRes = await inventoryRepo.getAllInventory({ status: "LOW_STOCK", limit: 50 });
      expect(lowStockRes.inventory.some((item) => item.sku === batchSkus[10])).toBe(true);

      const outStockRes = await inventoryRepo.getAllInventory({
        status: "OUT_OF_STOCK",
        limit: 50,
      });
      expect(outStockRes.inventory.some((item) => item.sku === batchSkus[13])).toBe(true);
    });
  });

  // ----------------------------------------------------
  // 2. Stock Addition, Removal & Adjustments
  // ----------------------------------------------------
  describe("2. Stock Addition, Removal & Audit Ledger", () => {
    it("adds stock and records an append-only STOCK_IN movement", async () => {
      const addRes = await inventoryRepo.addStock({
        sku: testVariantSku,
        quantity: 50,
        reason: "Warehouse shipment restock",
        actorId: "ADM_WAREHOUSE_01",
      });

      expect(addRes.success).toBe(true);
      expect(addRes.inventory?.quantityAvailable).toBe(150);

      expect(addRes.movement).toBeDefined();
      expect(addRes.movement?.movementType).toBe("STOCK_IN");
      expect(addRes.movement?.previousQuantity).toBe(100);
      expect(addRes.movement?.newQuantity).toBe(150);
      expect(addRes.movement?.delta).toBe(50);
      expect(addRes.movement?.reason).toBe("Warehouse shipment restock");

      // Verify directly from PostgreSQL
      const dbCheck = await query<any>(
        "SELECT quantity_available FROM inventory WHERE variant_id = $1;",
        [testVariantId],
      );
      expect(Number(dbCheck.rows[0].quantity_available)).toBe(150);
    });

    it("removes stock and records an append-only STOCK_OUT movement", async () => {
      const removeRes = await inventoryRepo.removeStock({
        sku: testVariantSku,
        quantity: 30,
        reason: "Damaged packaging write-off",
        actorId: "ADM_QA_LEAD",
      });

      expect(removeRes.success).toBe(true);
      expect(removeRes.inventory?.quantityAvailable).toBe(120);

      expect(removeRes.movement?.movementType).toBe("STOCK_OUT");
      expect(removeRes.movement?.previousQuantity).toBe(150);
      expect(removeRes.movement?.newQuantity).toBe(120);
      expect(removeRes.movement?.delta).toBe(-30);
    });

    it("prevents removing more stock than is available (Negative Inventory Prevention)", async () => {
      const overRemove = await inventoryRepo.removeStock({
        sku: testVariantSku,
        quantity: 9999, // Exceeds 120
        reason: "Excess removal attempt",
      });

      expect(overRemove.success).toBe(false);
      expect(overRemove.error).toMatch(/insufficient/i);

      // Verify inventory was NOT changed
      const stock = await inventoryRepo.getStockBySku(testVariantSku);
      expect(stock?.quantityAvailable).toBe(120);
    });

    it("adjusts stock to a specific audit count and logs an ADJUSTMENT movement", async () => {
      const adjRes = await inventoryRepo.adjustStock({
        sku: testVariantSku,
        newQuantity: 200,
        reason: "Physical inventory cycle count reconciliation",
        actorId: "ADM_AUDITOR",
      });

      expect(adjRes.success).toBe(true);
      expect(adjRes.inventory?.quantityAvailable).toBe(200);
      expect(adjRes.movement?.movementType).toBe("ADJUSTMENT");
      expect(adjRes.movement?.previousQuantity).toBe(120);
      expect(adjRes.movement?.newQuantity).toBe(200);
      expect(adjRes.movement?.delta).toBe(80);
    });
  });

  // ----------------------------------------------------
  // 3. Transactional Checkout Stock Reservation & Overselling Prevention
  // ----------------------------------------------------
  describe("3. Order Integration: Concurrency & Stock Reservation", () => {
    it("atomically reserves stock and creates a RESERVATION movement when an order is placed", async () => {
      const orderId = `inv_ord_1_${Date.now()}`;
      const res = await orderRepo.createOrderInDb({
        id: orderId,
        orderNumber: `HV-INV-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
        customerName: "Inventory Customer",
        customerEmail: `inv.cust.${Date.now()}@vertex.in`,
        customerPhone: "+91 98765 11111",
        shippingAddress: {
          line1: "Dock 1",
          city: "Pune",
          state: "Maharashtra",
          postalCode: "411001",
          country: "India",
        },
        items: [
          {
            productName: "Inventory Test Precision Screw",
            sku: testVariantSku,
            quantity: 25,
            unitPrice: 150,
          },
        ],
      });

      expect(res.success).toBe(true);

      // Verify available stock dropped: 200 -> 175; reserved stock increased: 0 -> 25
      const stock = await inventoryRepo.getStockBySku(testVariantSku);
      expect(stock?.quantityAvailable).toBe(175);
      expect(stock?.quantityReserved).toBe(25);
      expect(stock?.totalStock).toBe(200);

      // Verify movement ledger record
      const movRes = await inventoryRepo.getStockMovements({
        sku: testVariantSku,
        type: "RESERVATION",
      });
      expect(movRes.total).toBeGreaterThanOrEqual(1);
      const orderMov = movRes.movements.find((m) => m.orderId === orderId);
      expect(orderMov).toBeDefined();
      expect(orderMov?.delta).toBe(-25);
    });

    it("rejects order creation if requested quantity exceeds available stock (Overselling Prevention)", async () => {
      const orderId = `inv_ord_fail_${Date.now()}`;
      const failOrder = await orderRepo.createOrderInDb({
        id: orderId,
        orderNumber: `HV-INV-FAIL-${Date.now()}`,
        customerName: "Overbuyer",
        customerEmail: `overbuyer.${Date.now()}@vertex.in`,
        customerPhone: "+91 98765 00000",
        shippingAddress: {
          line1: "Dock 2",
          city: "Pune",
          state: "Maharashtra",
          postalCode: "411001",
          country: "India",
        },
        items: [
          {
            productName: "Inventory Test Precision Screw",
            sku: testVariantSku,
            quantity: 500, // Available is only 175!
            unitPrice: 150,
          },
        ],
      });

      expect(failOrder.success).toBe(false);
      expect(failOrder.error).toMatch(/insufficient stock/i);

      // Verify transaction rolled back and available stock was NOT altered
      const stock = await inventoryRepo.getStockBySku(testVariantSku);
      expect(stock?.quantityAvailable).toBe(175);
      expect(stock?.quantityReserved).toBe(25);
    });
  });

  // ----------------------------------------------------
  // 4. Order Cancellation, Restocking & Idempotent Stock Release
  // ----------------------------------------------------
  describe("4. Order Cancellation & Stock Release", () => {
    it("releases reserved stock back to available stock when an order is cancelled", async () => {
      const orderId = `inv_ord_cancel_${Date.now()}`;
      const order = await orderRepo.createOrderInDb({
        id: orderId,
        orderNumber: `HV-INV-CAN-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
        customerName: "Cancelling Customer",
        customerEmail: `cancel.${Date.now()}@vertex.in`,
        customerPhone: "+91 98765 22222",
        shippingAddress: {
          line1: "Bay 3",
          city: "Hyderabad",
          state: "Telangana",
          postalCode: "500001",
          country: "India",
        },
        items: [
          {
            productName: "Inventory Test Precision Screw",
            sku: testVariantSku,
            quantity: 20,
            unitPrice: 150,
          },
        ],
      });

      expect(order.success).toBe(true);

      // Available dropped from 175 -> 155; Reserved increased: 25 -> 45
      let stock = await inventoryRepo.getStockBySku(testVariantSku);
      expect(stock?.quantityAvailable).toBe(155);
      expect(stock?.quantityReserved).toBe(45);

      // Now cancel the order
      const cancelRes = await orderRepo.updateOrderStatusInDb(orderId, {
        orderStatus: "CANCELLED",
        cancellationReason: "Customer requested cancellation before shipment",
      });

      expect(cancelRes.success).toBe(true);
      expect(cancelRes.order?.orderStatus).toBe("CANCELLED");

      // Verify stock was restored: 155 + 20 = 175 available; reserved dropped back: 45 - 20 = 25
      stock = await inventoryRepo.getStockBySku(testVariantSku);
      expect(stock?.quantityAvailable).toBe(175);
      expect(stock?.quantityReserved).toBe(25);

      // Verify RELEASE movement in audit ledger
      const movRes = await inventoryRepo.getStockMovements({
        sku: testVariantSku,
        type: "RELEASE",
      });
      const releaseMov = movRes.movements.find((m) => m.orderId === orderId);
      expect(releaseMov).toBeDefined();
      expect(releaseMov?.delta).toBe(20);
    });

    it("is idempotent: cancelling an already cancelled order does not release stock twice", async () => {
      const orderId = `inv_ord_can_idemp_${Date.now()}`;
      await orderRepo.createOrderInDb({
        id: orderId,
        orderNumber: `HV-IDEMP-${Date.now()}`,
        customerName: "Idempotent Cust",
        customerEmail: `idemp.${Date.now()}@vertex.in`,
        customerPhone: "+91 98765 33333",
        shippingAddress: {
          line1: "Dock 4",
          city: "Hyderabad",
          state: "Telangana",
          postalCode: "500001",
          country: "India",
        },
        items: [
          {
            productName: "Inventory Test Precision Screw",
            sku: testVariantSku,
            quantity: 10,
            unitPrice: 150,
          },
        ],
      });

      const stockBefore = await inventoryRepo.getStockBySku(testVariantSku);

      // First cancel
      await orderRepo.updateOrderStatusInDb(orderId, { orderStatus: "CANCELLED" });
      const stockAfterFirst = await inventoryRepo.getStockBySku(testVariantSku);
      expect(stockAfterFirst?.quantityAvailable).toBe(stockBefore!.quantityAvailable + 10);

      // Second cancel attempt
      await orderRepo.updateOrderStatusInDb(orderId, { orderStatus: "CANCELLED" });
      const stockAfterSecond = await inventoryRepo.getStockBySku(testVariantSku);

      // Stock must be exactly the same (never restored twice!)
      expect(stockAfterSecond?.quantityAvailable).toBe(stockAfterFirst?.quantityAvailable);
      expect(stockAfterSecond?.quantityReserved).toBe(stockAfterFirst?.quantityReserved);
    });
  });

  // ----------------------------------------------------
  // 5. Order Delivery & Stock Fulfillment
  // ----------------------------------------------------
  describe("5. Order Delivery & Stock Fulfillment", () => {
    it("confirms stock deduction from reserved stock when an order is delivered", async () => {
      const orderId = `inv_ord_deliv_${Date.now()}`;
      await orderRepo.createOrderInDb({
        id: orderId,
        orderNumber: `HV-DELIV-${Date.now()}`,
        customerName: "Delivery Cust",
        customerEmail: `deliv.${Date.now()}@vertex.in`,
        customerPhone: "+91 98765 44444",
        shippingAddress: {
          line1: "Delivery Bay",
          city: "Hyderabad",
          state: "Telangana",
          postalCode: "500001",
          country: "India",
        },
        items: [
          {
            productName: "Inventory Test Precision Screw",
            sku: testVariantSku,
            quantity: 5,
            unitPrice: 150,
          },
        ],
      });

      const reservedBefore =
        (await inventoryRepo.getStockBySku(testVariantSku))?.quantityReserved || 0;

      // Deliver the order
      const delivRes = await orderRepo.updateOrderStatusInDb(orderId, {
        orderStatus: "DELIVERED",
      });

      expect(delivRes.success).toBe(true);

      const reservedAfter =
        (await inventoryRepo.getStockBySku(testVariantSku))?.quantityReserved || 0;
      expect(reservedAfter).toBe(reservedBefore - 5);

      // Verify STOCK_OUT movement logged
      const movRes = await inventoryRepo.getStockMovements({
        sku: testVariantSku,
        type: "STOCK_OUT",
      });
      const delivMov = movRes.movements.find((m) => m.orderId === orderId);
      expect(delivMov).toBeDefined();
    });
  });

  // ----------------------------------------------------
  // 6. Low Stock Management & Alerts
  // ----------------------------------------------------
  describe("6. Low Stock Management & Alerts", () => {
    it("identifies low-stock and out-of-stock products based on reorder threshold", async () => {
      // Adjust test variant to 5 units (below default threshold of 10)
      await inventoryRepo.adjustStock({
        sku: testVariantSku,
        newQuantity: 5,
        reason: "Simulate low stock for testing",
      });

      const lowStockList = await inventoryRepo.getLowStockProducts(10);
      expect(lowStockList.some((i) => i.sku === testVariantSku)).toBe(true);

      const item = await inventoryRepo.getStockBySku(testVariantSku);
      expect(item?.stockStatus).toBe("LOW_STOCK");

      // Adjust to 0 units
      await inventoryRepo.adjustStock({
        sku: testVariantSku,
        newQuantity: 0,
        reason: "Simulate out of stock",
      });

      const outItem = await inventoryRepo.getStockBySku(testVariantSku);
      expect(outItem?.stockStatus).toBe("OUT_OF_STOCK");
    });
  });

  // ----------------------------------------------------
  // 7. REST API & Administrator Authorization
  // ----------------------------------------------------
  describe("7. REST API & Admin Authorization Enforcement", () => {
    it("rejects unauthenticated and X-Admin-Role header-only reads on protected inventory endpoints", async () => {
      const unauthInvReq = new Request(`http://localhost:3001/api/inventory/${testVariantSku}`);
      const unauthInvRes = await handleInventoryFetchApi(unauthInvReq);
      expect(unauthInvRes?.status).toBe(401);

      const spoofInvReq = new Request(`http://localhost:3001/api/inventory/${testVariantSku}`, {
        headers: { "X-Admin-Role": "ADMIN" },
      });
      const spoofInvRes = await handleInventoryFetchApi(spoofInvReq);
      expect(spoofInvRes?.status).toBe(401);

      const unauthMovReq = new Request(
        `http://localhost:3001/api/inventory/movements?sku=${testVariantSku}`,
      );
      const unauthMovRes = await handleInventoryFetchApi(unauthMovReq);
      expect(unauthMovRes?.status).toBe(403);
    });

    it("allows authenticated admin cookie session to read protected inventory and movements", async () => {
      const invReq = new Request(`http://localhost:3001/api/inventory/${testVariantSku}`, {
        headers: { Cookie: `vertex_admin_session_token=${testAdminSessionToken}` },
      });
      const invRes = await handleInventoryFetchApi(invReq);
      expect(invRes?.status).toBe(200);
      const invData = await invRes?.json();
      expect(invData.success).toBe(true);
      expect(invData.item.sku).toBe(testVariantSku);

      const movReq = new Request(
        `http://localhost:3001/api/inventory/movements?sku=${testVariantSku}`,
        {
          headers: { Cookie: `vertex_admin_session_token=${testAdminSessionToken}` },
        },
      );
      const movRes = await handleInventoryFetchApi(movReq);
      expect(movRes?.status).toBe(200);
      const movData = await movRes?.json();
      expect(movData.success).toBe(true);
      expect(movData.movements.length).toBeGreaterThanOrEqual(1);
    });

    it("rejects unauthorized stock adjustment without admin privileges (403)", async () => {
      const unauthorizedReq = new Request("http://localhost:3001/api/inventory/adjust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: testVariantSku,
          newQuantity: 999,
          reason: "Unauthorized attempt",
        }),
      });

      const resp = await handleInventoryFetchApi(unauthorizedReq);
      expect(resp?.status).toBe(403);
      const data = await resp?.json();
      expect(data.success).toBe(false);
      expect(data.error).toMatch(/Administrator privileges required/i);
    });

    it("rejects forged X-Admin-Role: ADMIN header on stock adjustment (403)", async () => {
      const spoofedReq = new Request("http://localhost:3001/api/inventory/adjust", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Role": "ADMIN",
        },
        body: JSON.stringify({
          sku: testVariantSku,
          newQuantity: 888,
          reason: "Forged header attempt",
        }),
      });

      const resp = await handleInventoryFetchApi(spoofedReq);
      expect(resp?.status).toBe(403);
      const data = await resp?.json();
      expect(data.success).toBe(false);
    });

    it("allows authorized admin stock adjustment with valid HttpOnly admin session cookie", async () => {
      const adminReq = new Request("http://localhost:3001/api/inventory/adjust", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `vertex_admin_session_token=${testAdminSessionToken}`,
        },
        body: JSON.stringify({
          sku: testVariantSku,
          newQuantity: 300,
          reason: "Admin verified restock",
          operator: "Chief Admin",
        }),
      });

      const resp = await handleInventoryFetchApi(adminReq);
      expect(resp?.status).toBe(200);
      const data = await resp?.json();
      expect(data.success).toBe(true);
      expect(data.inventory.quantityAvailable).toBe(300);

      const check = await inventoryRepo.getStockBySku(testVariantSku);
      expect(check?.quantityAvailable).toBe(300);
    });
  });
});
