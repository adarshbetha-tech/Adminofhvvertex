import { randomUUID } from "node:crypto";
import { query } from "../index";

export type ContactMessageStatus =
  | "NEW"
  | "READ"
  | "IN_REVIEW"
  | "REPLIED"
  | "RESOLVED"
  | "ARCHIVED";

export const VALID_CONTACT_STATUSES = new Set<ContactMessageStatus>([
  "NEW",
  "READ",
  "IN_REVIEW",
  "REPLIED",
  "RESOLVED",
  "ARCHIVED",
]);

export function isValidContactStatus(status: unknown): status is ContactMessageStatus {
  if (typeof status !== "string") return false;
  return VALID_CONTACT_STATUSES.has(status.trim().toUpperCase() as ContactMessageStatus);
}

export interface StoredContactMessage {
  id: string;
  name: string;
  email: string;
  phone?: string | undefined;
  subject?: string | undefined;
  message: string;
  status: ContactMessageStatus;
  adminNotes?: string | undefined;
  reply?: { text: string; sentAt: string } | undefined;
  repliedAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface ContactMessageCounts {
  totalAll: number;
  newCount: number;
  readCount: number;
  inReviewCount: number;
  repliedCount: number;
  resolvedCount: number;
  archivedCount: number;
}

function mapContactRow(r: any): StoredContactMessage {
  return {
    id: String(r.id),
    name: String(r.name || ""),
    email: String(r.email || ""),
    phone: r.phone ? String(r.phone) : undefined,
    subject: r.subject ? String(r.subject) : undefined,
    message: String(r.message || ""),
    status: (String(r.status || "NEW").toUpperCase() as ContactMessageStatus) || "NEW",
    adminNotes: r.admin_notes ? String(r.admin_notes) : undefined,
    reply: r.reply_text
      ? {
          text: String(r.reply_text),
          sentAt: r.replied_at ? new Date(r.replied_at).toISOString() : new Date().toISOString(),
        }
      : undefined,
    repliedAt: r.replied_at ? new Date(r.replied_at).toISOString() : undefined,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function createContactMessage(input: {
  id?: string | undefined;
  name: string;
  email: string;
  phone?: string | undefined;
  subject?: string | undefined;
  message: string;
  clientIp?: string | undefined;
}): Promise<StoredContactMessage> {
  const id = input.id || `msg_${Date.now()}_${randomUUID().slice(0, 6)}`;
  const now = new Date();
  const res = await query<any>(
    `INSERT INTO contact_messages (
      id, name, email, phone, subject, message, status, client_ip, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, 'NEW', $7, $8, $9)
    RETURNING *;`,
    [
      id,
      input.name.trim(),
      input.email.trim().toLowerCase(),
      input.phone?.trim() || null,
      input.subject?.trim() || null,
      input.message.trim(),
      input.clientIp?.trim() || null,
      now,
      now,
    ],
  );
  return mapContactRow(res.rows[0]);
}

export async function listContactMessages(
  params: {
    search?: string | undefined;
    status?: string | undefined;
    page?: number | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{
  messages: StoredContactMessage[];
  total: number;
  counts: ContactMessageCounts;
}> {
  let where = "WHERE 1=1";
  const values: any[] = [];

  if (params.search && params.search.trim()) {
    values.push(`%${params.search.trim().toLowerCase()}%`);
    where += ` AND (LOWER(name) LIKE $${values.length} OR LOWER(email) LIKE $${values.length} OR LOWER(COALESCE(phone, '')) LIKE $${values.length} OR LOWER(COALESCE(subject, '')) LIKE $${values.length} OR LOWER(message) LIKE $${values.length})`;
  }

  if (params.status && params.status !== "all" && params.status !== "ALL") {
    values.push(params.status.trim().toUpperCase());
    where += ` AND status = $${values.length}`;
  }

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM contact_messages ${where};`,
    values,
  );
  const total = parseInt(countRes.rows[0]?.count || "0", 10);

  const summaryRes = await query<{
    total_all: string;
    new_count: string;
    read_count: string;
    in_review_count: string;
    replied_count: string;
    resolved_count: string;
    archived_count: string;
  }>(
    `SELECT
      COUNT(*) AS total_all,
      COUNT(*) FILTER (WHERE status = 'NEW') AS new_count,
      COUNT(*) FILTER (WHERE status = 'READ') AS read_count,
      COUNT(*) FILTER (WHERE status = 'IN_REVIEW') AS in_review_count,
      COUNT(*) FILTER (WHERE status = 'REPLIED') AS replied_count,
      COUNT(*) FILTER (WHERE status = 'RESOLVED') AS resolved_count,
      COUNT(*) FILTER (WHERE status = 'ARCHIVED') AS archived_count
     FROM contact_messages;`,
  );
  const sRow = summaryRes.rows[0];
  const counts: ContactMessageCounts = {
    totalAll: parseInt(sRow?.total_all || "0", 10),
    newCount: parseInt(sRow?.new_count || "0", 10),
    readCount: parseInt(sRow?.read_count || "0", 10),
    inReviewCount: parseInt(sRow?.in_review_count || "0", 10),
    repliedCount: parseInt(sRow?.replied_count || "0", 10),
    resolvedCount: parseInt(sRow?.resolved_count || "0", 10),
    archivedCount: parseInt(sRow?.archived_count || "0", 10),
  };

  const limit =
    typeof params.limit === "number" && Number.isFinite(params.limit)
      ? Math.min(100, Math.max(1, Math.floor(params.limit)))
      : 20;
  const page =
    typeof params.page === "number" && Number.isFinite(params.page)
      ? Math.max(1, Math.floor(params.page))
      : 1;
  const offset = (page - 1) * limit;

  const limitParamIdx = values.length + 1;
  const offsetParamIdx = values.length + 2;

  const res = await query<any>(
    `SELECT * FROM contact_messages
     ${where}
     ORDER BY created_at DESC
     LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx};`,
    [...values, limit, offset],
  );

  return { messages: res.rows.map(mapContactRow), total, counts };
}

export async function findContactMessageById(id: string): Promise<StoredContactMessage | null> {
  const res = await query<any>("SELECT * FROM contact_messages WHERE id = $1 LIMIT 1;", [id]);
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapContactRow(res.rows[0]);
}

export async function updateContactMessage(
  id: string,
  updates: {
    status?: string | undefined;
    adminNotes?: string | undefined;
    replyText?: string | undefined;
  },
): Promise<StoredContactMessage | null> {
  const nextStatus = updates.status ? updates.status.trim().toUpperCase() : null;
  const res = await query<any>(
    `UPDATE contact_messages SET
      status = COALESCE($1, status),
      admin_notes = COALESCE($2, admin_notes),
      reply_text = COALESCE($3, reply_text),
      replied_at = CASE WHEN $3 IS NOT NULL THEN NOW() ELSE replied_at END,
      updated_at = NOW()
     WHERE id = $4
     RETURNING *;`,
    [
      nextStatus,
      updates.adminNotes !== undefined ? updates.adminNotes : null,
      updates.replyText !== undefined ? updates.replyText : null,
      id,
    ],
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapContactRow(res.rows[0]);
}

export async function deleteContactMessage(id: string): Promise<boolean> {
  const res = await query("DELETE FROM contact_messages WHERE id = $1 RETURNING id;", [id]);
  return (res.rowCount ?? 0) > 0;
}
