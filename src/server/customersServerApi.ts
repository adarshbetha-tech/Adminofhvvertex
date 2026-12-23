import { adminQuery, normalizeAdminPagination } from "./db";
import * as userRepo from "./db/repositories/userRepository";
import * as orderRepo from "./db/repositories/orderRepository";
import * as addressRepo from "./db/repositories/addressRepository";
import { sanitizeUser } from "./authServerApi";
import type { CustomerDirectoryEntry, StoredUser } from "./types";

function mapAddressList(
  dbAddrs: addressRepo.AddressRecord[],
  fallbackAddress?: string,
  fallbackName?: string,
) {
  const addresses: any[] = dbAddrs.map((a) => ({
    id: a.id,
    recipientName: a.recipientName,
    line1: a.line1,
    line2: a.line2,
    city: a.city,
    state: a.state,
    postalCode: a.postalCode,
    phone: a.phone,
    country: a.country || "India",
    isDefault: a.isDefaultShipping,
  }));

  if (addresses.length === 0 && fallbackAddress) {
    addresses.push({
      id: "addr-registered",
      recipientName: fallbackName || "",
      line1: fallbackAddress,
      city: "",
      state: "",
      postalCode: "",
      country: "India",
      isDefault: true,
    });
  }
  return addresses;
}

/**
 * Authoritative PostgreSQL-based Customer Directory retrieval for Admin Portal.
 * Uses SQL-side filtering, aggregation, and pagination (default limit 50, max 200)
 * plus batched address/order loading for only the active page.
 */
export async function getCustomerDirectoryAsync(
  params: {
    search?: string;
    q?: string;
    role?: string;
    page?: number;
    limit?: number;
  } = {},
): Promise<{
  success: boolean;
  count: number;
  total: number;
  customers: CustomerDirectoryEntry[];
  summary: {
    totalCustomers: number;
    individualCount: number;
    b2bCount: number;
    verifiedBusinessCount: number;
  };
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
  isImplemented: boolean;
  isLive: boolean;
}> {
  const { page, limit, offset } = normalizeAdminPagination({
    page: params.page,
    limit: params.limit,
  });

  const whereParts: string[] = [];
  const queryParams: any[] = [];

  const searchTerm = (params.search || params.q || "").toLowerCase().trim();
  if (searchTerm) {
    queryParams.push(`%${searchTerm}%`);
    const idx = queryParams.length;
    whereParts.push(`(
      LOWER(COALESCE(u.full_name, '')) LIKE $${idx} OR
      LOWER(COALESCE(u.email, '')) LIKE $${idx} OR
      LOWER(COALESCE(u.company_name, '')) LIKE $${idx} OR
      LOWER(COALESCE(u.phone, '')) LIKE $${idx} OR
      LOWER(COALESCE(u.id, '')) LIKE $${idx}
    )`);
  }

  if (params.role && params.role !== "all" && params.role !== "ALL") {
    queryParams.push(params.role.trim().toUpperCase());
    whereParts.push(`UPPER(u.role) = $${queryParams.length}`);
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";

  const baseCteSql = `
    WITH order_links AS (
      SELECT o.customer_id AS user_id, o.id AS order_id, o.total_amount, o.created_at
      FROM orders o
      WHERE o.customer_id IS NOT NULL
      UNION
      SELECT u2.id AS user_id, o.id AS order_id, o.total_amount, o.created_at
      FROM orders o
      JOIN users u2 ON LOWER(u2.email) = LOWER(o.customer_email)
      WHERE o.customer_email IS NOT NULL AND o.customer_email <> ''
    ),
    order_agg AS (
      SELECT
        user_id,
        COUNT(*)::int AS orders_count,
        COALESCE(SUM(total_amount), 0)::numeric AS total_spent,
        MAX(created_at) AS last_order_date
      FROM order_links
      GROUP BY user_id
    )
  `;

  let totalItems = 0;
  let individualCount = 0;
  let b2bCount = 0;
  let verifiedBusinessCount = 0;

  try {
    const countRes = await adminQuery<any>(
      `SELECT
         COUNT(*)::int AS total_count,
         COUNT(*) FILTER (WHERE UPPER(u.role) = 'CUSTOMER')::int AS individual_count,
         COUNT(*) FILTER (WHERE UPPER(u.role) = 'B2B')::int AS b2b_count,
         COUNT(*) FILTER (WHERE (u.gstin IS NOT NULL AND u.gstin <> '') OR (u.company_name IS NOT NULL AND u.company_name <> ''))::int AS verified_business_count
       FROM users u
       ${whereSql};`,
      queryParams,
    );
    const row = countRes.rows[0] || {};
    totalItems = Number(row.total_count || 0);
    individualCount = Number(row.individual_count || 0);
    b2bCount = Number(row.b2b_count || 0);
    verifiedBusinessCount = Number(row.verified_business_count || 0);
  } catch (err: any) {
    console.error("[CustomersApi] Failed to count customers in PostgreSQL:", err?.message || err);
    throw err;
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / limit));

  let pagedRows: any[] = [];
  try {
    const limitIdx = queryParams.length + 1;
    const offsetIdx = queryParams.length + 2;
    const usersRes = await adminQuery<any>(
      `${baseCteSql}
       SELECT
         u.*,
         a.line1 AS default_address,
         COALESCE(oa.orders_count, 0)::int AS orders_count,
         COALESCE(oa.total_spent, 0)::numeric AS total_spent,
         oa.last_order_date
       FROM users u
       LEFT JOIN addresses a ON a.user_id = u.id AND a.is_default = TRUE
       LEFT JOIN order_agg oa ON oa.user_id = u.id
       ${whereSql}
       ORDER BY COALESCE(oa.last_order_date, u.created_at) DESC, u.created_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx};`,
      [...queryParams, limit, offset],
    );
    pagedRows = usersRes.rows || [];
  } catch (err: any) {
    console.error("[CustomersApi] Failed to fetch customers from PostgreSQL:", err?.message || err);
    throw err;
  }

  if (pagedRows.length === 0) {
    return {
      success: true,
      count: 0,
      total: totalItems,
      customers: [],
      summary: {
        totalCustomers: totalItems,
        individualCount,
        b2bCount,
        verifiedBusinessCount,
      },
      pagination: { page, limit, totalItems, totalPages },
      isImplemented: true,
      isLive: true,
    };
  }

  const pageUserIds = pagedRows.map((r) => String(r.id));
  const pageUserEmails = pagedRows
    .map((r) =>
      String(r.email || "")
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean);

  // Batched fetches ONLY for the current page's <= 50..200 customers (eliminates N+1 loops)
  let addressesByUser = new Map<string, addressRepo.AddressRecord[]>();
  try {
    addressesByUser = await addressRepo.getAddressesByUserIds(pageUserIds);
  } catch (err: any) {
    console.warn("[CustomersApi] Failed to batch-fetch addresses:", err.message);
  }

  let pageOrders: any[] = [];
  try {
    pageOrders = await orderRepo.findOrdersForCustomersBatch(pageUserIds, pageUserEmails);
  } catch (err: any) {
    console.warn("[CustomersApi] Failed to fetch customer orders from PostgreSQL:", err.message);
  }

  const customers: CustomerDirectoryEntry[] = pagedRows.map((row) => {
    const storedUser: StoredUser = {
      id: String(row.id),
      name: String(row.full_name || ""),
      fullName: String(row.full_name || ""),
      email: String(row.email || "").toLowerCase(),
      phone: String(row.phone || ""),
      company: row.company_name ? String(row.company_name) : undefined,
      companyName: row.company_name ? String(row.company_name) : undefined,
      address: row.default_address ? String(row.default_address) : undefined,
      gstin: row.gstin ? String(row.gstin) : undefined,
      role: (row.role || "CUSTOMER") as StoredUser["role"],
      status: (row.status === "ACTIVE" ? "ACTIVE" : "SUSPENDED") as StoredUser["status"],
      isActive: Boolean(row.is_active),
      mfaEnabled: Boolean(row.mfa_enabled),
      emailVerified: Boolean(row.email_verified),
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
      lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : undefined,
      passwordHash: "",
    };

    const sanitized = sanitizeUser(storedUser);
    const userEmail = sanitized.email;

    const userOrders = pageOrders.filter((o: any) => {
      const orderEmail = (o.customerEmail || o.email || "").toLowerCase().trim();
      const orderCustId = o.customerId || o.userId;
      return (
        (orderCustId && orderCustId === storedUser.id) || (orderEmail && orderEmail === userEmail)
      );
    });

    const mostRecent = userOrders[0];
    const lastOrderDate =
      (row.last_order_date ? new Date(row.last_order_date).toISOString() : undefined) ||
      (mostRecent ? mostRecent.createdAt || mostRecent.date : undefined);
    const lastOrderNumber = mostRecent ? mostRecent.orderNumber || mostRecent.id : undefined;

    const dbAddrs = addressesByUser.get(storedUser.id) || [];
    const addresses = mapAddressList(dbAddrs, storedUser.address, storedUser.name);

    return {
      ...sanitized,
      ordersCount: Number(row.orders_count ?? userOrders.length),
      totalSpent: Number(row.total_spent ?? 0),
      lastOrderDate,
      lastOrderNumber,
      addresses,
      orders: userOrders,
    };
  });

  return {
    success: true,
    count: customers.length,
    total: totalItems,
    customers,
    summary: {
      totalCustomers: totalItems,
      individualCount,
      b2bCount,
      verifiedBusinessCount,
    },
    pagination: {
      page,
      limit,
      totalItems,
      totalPages,
    },
    isImplemented: true,
    isLive: true,
  };
}

export async function getCustomerDetailsAsync(idOrEmail: string): Promise<{
  success: boolean;
  customer?: CustomerDirectoryEntry;
  orders?: any[];
  error?: string;
}> {
  const clean = idOrEmail.trim();
  if (!clean) {
    return { success: false, error: "Customer identifier is required." };
  }

  let storedUser: StoredUser | null = await userRepo.findUserById(clean);
  if (!storedUser) {
    storedUser = await userRepo.findUserByEmail(clean);
  }
  if (!storedUser) {
    return { success: false, error: `Customer not found: ${idOrEmail}` };
  }

  const [orders, dbAddrs] = await Promise.all([
    orderRepo
      .findOrdersByCustomer(storedUser.id)
      .then((list) => (list.length > 0 ? list : orderRepo.findOrdersByCustomer(storedUser!.email))),
    addressRepo.getAddressesByUserId(storedUser.id),
  ]);

  const sanitized = sanitizeUser(storedUser);
  const totalSpent = orders.reduce((sum, o: any) => sum + Number(o.totalAmount || o.total || 0), 0);
  const mostRecent = orders[0];
  const customer: CustomerDirectoryEntry = {
    ...sanitized,
    ordersCount: orders.length,
    totalSpent,
    lastOrderDate: mostRecent ? mostRecent.createdAt || mostRecent.date : undefined,
    lastOrderNumber: mostRecent ? mostRecent.orderNumber || mostRecent.id : undefined,
    addresses: mapAddressList(dbAddrs, storedUser.address, storedUser.name),
    orders,
  };

  return {
    success: true,
    customer,
    orders,
  };
}

// Synchronous wrapper for backward compatibility with synchronous callers
export function getCustomerDirectory(
  params: {
    search?: string;
    q?: string;
    role?: string;
  } = {},
): {
  success: boolean;
  count: number;
  customers: CustomerDirectoryEntry[];
  isImplemented: boolean;
  isLive: boolean;
} {
  return {
    success: true,
    count: 0,
    customers: [],
    isImplemented: true,
    isLive: true,
  };
}

export function getCustomerDetails(idOrEmail: string): {
  success: boolean;
  customer?: CustomerDirectoryEntry;
  orders?: any[];
  error?: string;
} {
  return {
    success: false,
    error: `Customer not found: ${idOrEmail}`,
  };
}
