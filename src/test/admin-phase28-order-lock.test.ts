import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/server/db";
import * as authMiddleware from "@/server/middleware/authMiddleware";
import * as orderRepo from "@/server/db/repositories/orderRepository";
import * as paymentRepo from "@/server/db/repositories/paymentRepository";
import * as inventoryRepo from "@/server/db/repositories/inventoryRepository";
import * as claimsRepo from "@/server/db/repositories/claimsRepository";
import * as auditLogRepo from "@/server/db/repositories/auditLogRepository";
import * as userRepo from "@/server/db/repositories/userRepository";
import { handlePaymentsFetchApi } from "@/server/paymentsApi";

describe("Phase 28 Admin Order-Lock & Deterministic Inventory Ordering Regression Tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(auditLogRepo, "recordAuditLog").mockResolvedValue(undefined as any);
    vi.spyOn(authMiddleware, "requireAdmin").mockResolvedValue({
      authenticated: true,
      session: { id: "s_adm", role: "ADMIN" } as any,
      user: { id: "usr_adm", email: "admin@hvvertex.in", role: "ADMIN" } as any,
    });
    vi.spyOn(userRepo, "findUserById").mockResolvedValue({
      id: "usr_adm",
      email: "admin@hvvertex.in",
      role: "ADMIN",
      status: "ACTIVE",
    } as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("M-01: Admin updateOrderStatusInDb locks orders FOR UPDATE before inventory/updates and rejects PAID -> CANCELLED race", async () => {
    const sqlLog: string[] = [];
    const findSpy = vi.spyOn(orderRepo, "findOrderById");
    const lockedOrder = {
      id: "ord_adm_l1",
      order_number: "HV-AL-1",
      customer_name: "Buyer",
      customer_email: "buyer@example.com",
      customer_phone: "9876543210",
      order_status: "PENDING",
      payment_status: "PAID",
      subtotal: 500,
      shipping_fee: 0,
      tax_amount: 0,
      discount_amount: 0,
      total_amount: 500,
      payment_method: "COD",
      created_at: new Date(),
      updated_at: new Date(),
    };
    const fakeClient = {
      query: vi.fn(async (sql: string, params: any[] = []) => {
        sqlLog.push(sql.replace(/\s+/g, " ").trim());
        if (
          /SELECT \* FROM orders WHERE id = \$1 OR order_number = \$1 LIMIT 1 FOR UPDATE/i.test(sql)
        ) {
          return { rowCount: 1, rows: [{ ...lockedOrder }] };
        }
        if (/FROM order_items WHERE order_id = \$1/i.test(sql)) {
          if (/UPDATE inventory/i.test(sql)) {
            return { rowCount: 1, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        }
        if (/UPDATE orders SET/i.test(sql)) {
          lockedOrder.order_status = String(params[0]);
          lockedOrder.payment_status = String(params[1]);
          return { rowCount: 1, rows: [{ ...lockedOrder }] };
        }
        if (/UPDATE inventory/i.test(sql)) {
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }),
    } as any;
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));

    const res = await orderRepo.updateOrderStatusInDb("ord_adm_l1", {
      orderStatus: "CANCELLED",
      paymentStatus: "CANCELLED",
    });
    expect(res.success).toBe(false);
    expect(findSpy).not.toHaveBeenCalled();
    expect(sqlLog[0]).toMatch(
      /FROM orders WHERE id = \$1 OR order_number = \$1 LIMIT 1 FOR UPDATE/i,
    );

    // Non-destructive status update on SHIPPED -> cannot cancel
    lockedOrder.order_status = "SHIPPED";
    const shippedCancel = await orderRepo.updateOrderStatusInDb("ord_adm_l1", {
      orderStatus: "CANCELLED",
    });
    expect(shippedCancel.success).toBe(false);
    expect(shippedCancel.error).toMatch(/already been shipped/i);
  });

  it("M-01: Admin cancellation approval locks/updates orders BEFORE cancellation_requests and aborts if concurrently PAID", async () => {
    const callOrder: string[] = [];
    vi.spyOn(claimsRepo, "findCancellationById").mockResolvedValue({
      id: "canc_1",
      orderId: "ord_race_c1",
      status: "PENDING_REVIEW",
      reason: "Changed mind",
    } as any);
    // Simulate stale unlocked pre-read seeing COD + PENDING
    vi.spyOn(paymentRepo, "getSuccessfulPaymentForOrder").mockResolvedValue(null);
    vi.spyOn(orderRepo, "findOrderById").mockResolvedValue({
      order: {
        id: "ord_race_c1",
        orderNumber: "HV-RC1",
        paymentMethod: "COD",
        paymentStatus: "PENDING",
        orderStatus: "PENDING",
      } as any,
    });
    const fakeClient = {
      query: vi.fn(async (sql: string) => {
        if (
          /SELECT \* FROM orders WHERE id = \$1 OR order_number = \$1 LIMIT 1 FOR UPDATE/i.test(sql)
        ) {
          callOrder.push("LOCK_ORDERS");
          // Under lock, payment was just captured!
          return {
            rowCount: 1,
            rows: [
              {
                id: "ord_race_c1",
                order_number: "HV-RC1",
                customer_name: "Buyer",
                customer_email: "buyer@example.com",
                customer_phone: "9876543210",
                order_status: "PENDING",
                payment_status: "PAID",
                subtotal: 500,
                shipping_fee: 0,
                tax_amount: 0,
                discount_amount: 0,
                total_amount: 500,
                payment_method: "CASHFREE",
                created_at: new Date(),
                updated_at: new Date(),
              },
            ],
          };
        }
        if (/UPDATE inventory/i.test(sql)) {
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }),
    } as any;
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(fakeClient));
    const updCancelSpy = vi
      .spyOn(claimsRepo, "updateCancellationStatus")
      .mockImplementation(async () => {
        callOrder.push("UPDATE_CANCELLATION");
        return {} as any;
      });

    const res = await handlePaymentsFetchApi(
      new Request("https://admin.hvvertex.in/api/admin/cancellations/canc_1/approve", {
        method: "POST",
      }),
    );
    expect(res?.status).toBe(500);
    expect(callOrder).toEqual(["LOCK_ORDERS"]);
    expect(updCancelSpy).not.toHaveBeenCalled();
  });

  it("L-01: Admin createOrderInDb, releaseStockForOrder, and confirmDeductionForOrder lock inventory in variant_id ASC order", async () => {
    const lockedInvOrder: string[] = [];
    const client = {
      query: vi.fn(async (sql: string, params: any[] = []) => {
        if (
          /FROM stock_movements WHERE order_id = \$1 AND movement_type = 'RESERVATION'/i.test(sql)
        ) {
          return {
            rowCount: 2,
            rows: [
              { variant_id: "var_z", product_id: "p2", sku: "SKU-Z", delta: -2 },
              { variant_id: "var_a", product_id: "p1", sku: "SKU-A", delta: -3 },
            ],
          };
        }
        if (
          /FROM stock_movements WHERE order_id = \$1 AND movement_type = '(RELEASE|STOCK_OUT)'/i.test(
            sql,
          )
        ) {
          if (/UPDATE inventory/i.test(sql)) {
            return { rowCount: 1, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        }
        if (/FROM inventory WHERE variant_id = \$1 FOR UPDATE/i.test(sql)) {
          lockedInvOrder.push(String(params[0]));
          return { rowCount: 1, rows: [{ quantity_available: 50, quantity_reserved: 5 }] };
        }
        if (/FROM product_variants v/i.test(sql)) {
          const sku = String(params[0]);
          const vId = sku === "SKU-Z" ? "var_z" : "var_a";
          return {
            rowCount: 1,
            rows: [
              {
                variant_id: vId,
                product_id: `prod_${vId}`,
                variant_name: vId,
                price: 100,
                pack_size: "1 Piece",
                minimum_order_quantity: 1,
                product_name: `Product ${vId}`,
                product_slug: vId,
                product_status: "ACTIVE",
              },
            ],
          };
        }
        if (/INSERT INTO orders/i.test(sql)) {
          return {
            rowCount: 1,
            rows: [
              {
                id: params[0],
                order_number: params[1],
                customer_name: params[3],
                customer_email: params[4],
                customer_phone: params[5],
                order_status: "PENDING",
                payment_status: "PENDING",
                subtotal: 500,
                shipping_fee: 0,
                tax_amount: 0,
                discount_amount: 0,
                total_amount: 500,
                payment_method: "CASHFREE",
                created_at: new Date(),
                updated_at: new Date(),
              },
            ],
          };
        }
        if (/INSERT INTO order_items/i.test(sql)) {
          return {
            rowCount: 1,
            rows: [
              {
                id: params[0],
                order_id: params[1],
                product_id: params[2],
                product_name: params[3],
                variant_id: params[4],
                variant_name: params[5],
                sku: params[6],
                pack_size: params[7],
                quantity: params[8],
                unit_price: params[9],
                line_total: params[10],
              },
            ],
          };
        }
        if (/UPDATE inventory/i.test(sql)) {
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }),
    } as any;
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (fn: any) => fn(client));

    await inventoryRepo.releaseStockForOrder(client, "ord_adm_inv_1", "test release");
    expect(lockedInvOrder).toEqual(["var_a", "var_z"]);

    lockedInvOrder.length = 0;
    await inventoryRepo.confirmDeductionForOrder(client, "ord_adm_inv_1");
    expect(lockedInvOrder).toEqual(["var_a", "var_z"]);

    lockedInvOrder.length = 0;
    const orderRes = await orderRepo.createOrderInDb({
      customerName: "Buyer",
      customerEmail: "buyer@example.com",
      customerPhone: "9876543210",
      shippingAddress: { line1: "1 Main", city: "Bengaluru", state: "KA", postalCode: "560001" },
      items: [
        { productName: "Z Item", sku: "SKU-Z", quantity: 2, unitPrice: 100 },
        { productName: "A Item", sku: "SKU-A", quantity: 3, unitPrice: 100 },
      ],
      paymentMethod: "CASHFREE",
    });
    expect(orderRes.success).toBe(true);
    expect(lockedInvOrder).toEqual(["var_a", "var_z", "var_a", "var_z"]);
  });
});
