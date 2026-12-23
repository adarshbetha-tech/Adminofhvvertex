import { query } from "../index";
import { randomUUID } from "node:crypto";

export interface StoredSubscriber {
  id: string;
  email: string;
  status: "SUBSCRIBED" | "UNSUBSCRIBED";
  source: string;
  ipAddress?: string | undefined;
  subscribedAt: string;
  unsubscribedAt?: string | undefined;
}

function mapSubRow(r: any): StoredSubscriber {
  return {
    id: r.id,
    email: r.email,
    status: r.status || "SUBSCRIBED",
    source: r.source || "STOREFRONT_FOOTER",
    ipAddress: r.ip_address || undefined,
    subscribedAt: r.subscribed_at
      ? new Date(r.subscribed_at).toISOString()
      : new Date().toISOString(),
    unsubscribedAt: r.unsubscribed_at ? new Date(r.unsubscribed_at).toISOString() : undefined,
  };
}

export async function listSubscribers(
  params: {
    search?: string | undefined;
    status?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{ subscribers: StoredSubscriber[]; total: number }> {
  let where = "WHERE 1=1";
  const values: any[] = [];

  if (params.search && params.search.trim()) {
    values.push(`%${params.search.trim().toLowerCase()}%`);
    where += ` AND LOWER(email) LIKE $${values.length}`;
  }

  if (params.status && params.status !== "all" && params.status !== "ALL") {
    values.push(params.status.toUpperCase());
    where += ` AND status = $${values.length}`;
  }

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM newsletter_subscribers ${where};`,
    values,
  );
  const total = parseInt(countRes.rows[0]?.count || "0", 10);

  const rawLimit = Number(params.limit);
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.trunc(rawLimit)) : 50;
  const rawPage = Number(params.page);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.trunc(rawPage) : 1;
  const offset = (page - 1) * limit;

  const queryValues = [...values, limit, offset];
  const res = await query<any>(
    `SELECT * FROM newsletter_subscribers ${where} ORDER BY subscribed_at DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
    queryValues,
  );

  return { subscribers: res.rows.map(mapSubRow), total };
}

export async function subscribeEmail(
  email: string,
  source: string = "STOREFRONT_FOOTER",
  ipAddress?: string,
): Promise<{ success: boolean; subscriber: StoredSubscriber; isNew: boolean }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("Invalid email address.");
  }

  const existingRes = await query<any>(
    "SELECT * FROM newsletter_subscribers WHERE LOWER(email) = $1 LIMIT 1;",
    [cleanEmail],
  );
  if (existingRes.rowCount && existingRes.rowCount > 0) {
    const existing = existingRes.rows[0];
    if (existing.status !== "SUBSCRIBED") {
      const updRes = await query<any>(
        "UPDATE newsletter_subscribers SET status = 'SUBSCRIBED', unsubscribed_at = NULL, subscribed_at = NOW() WHERE id = $1 RETURNING *;",
        [existing.id],
      );
      return { success: true, subscriber: mapSubRow(updRes.rows[0]), isNew: false };
    }
    return { success: true, subscriber: mapSubRow(existing), isNew: false };
  }

  const id = `sub_${Date.now()}_${randomUUID().slice(0, 6)}`;
  const insRes = await query<any>(
    `INSERT INTO newsletter_subscribers (id, email, status, source, ip_address, subscribed_at)
     VALUES ($1, $2, 'SUBSCRIBED', $3, $4, NOW())
     RETURNING *;`,
    [id, cleanEmail, source, ipAddress || null],
  );

  return { success: true, subscriber: mapSubRow(insRes.rows[0]), isNew: true };
}

export async function unsubscribeEmail(email: string): Promise<boolean> {
  const cleanEmail = email.trim().toLowerCase();
  const res = await query<any>(
    "UPDATE newsletter_subscribers SET status = 'UNSUBSCRIBED', unsubscribed_at = NOW() WHERE LOWER(email) = $1 RETURNING id;",
    [cleanEmail],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function deleteSubscriber(id: string): Promise<boolean> {
  const res = await query("DELETE FROM newsletter_subscribers WHERE id = $1 RETURNING id;", [id]);
  return (res.rowCount ?? 0) > 0;
}
