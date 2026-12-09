import { randomUUID } from "node:crypto";
import { query } from "../index";

export interface AuditLogRecord {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  actorId?: string | null | undefined;
  actorEmail?: string | null | undefined;
  actorRole?: string | null | undefined;
  details: Record<string, any>;
  timestamp: string;
}

export interface CreateAuditLogInput {
  id?: string | null | undefined;
  action: string;
  entityType: string;
  entityId: string;
  actorId?: string | null | undefined;
  actorEmail?: string | null | undefined;
  actorRole?: string | null | undefined;
  details?: Record<string, any> | null | undefined;
}

export interface AuditLogFilter {
  action?: string | undefined;
  entityType?: string | undefined;
  entityId?: string | undefined;
  actorEmail?: string | undefined;
  actorId?: string | undefined;
  search?: string | undefined;
  q?: string | undefined;
  startDate?: string | Date | undefined;
  endDate?: string | Date | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

const SENSITIVE_KEY_REGEX = /(password|hash|salt|secret|token|code|otp|cvv|cardnumber|apikey|auth)/i;

/**
 * Redacts any confidential secrets from the audit details before persisting.
 */
export function sanitizeAuditDetails(details?: Record<string, any> | null): Record<string, any> {
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    return {};
  }

  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(details)) {
    if (SENSITIVE_KEY_REGEX.test(k)) {
      clean[k] = "[REDACTED]";
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      clean[k] = sanitizeAuditDetails(v);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

function mapAuditRow(row: any): AuditLogRecord {
  const details = typeof row.details === "object" && row.details !== null ? row.details : {};
  return {
    id: String(row.id),
    action: String(row.action),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    actorId: row.actor_id ? String(row.actor_id) : null,
    actorEmail: row.actor_email ? String(row.actor_email) : null,
    actorRole: details.role ? String(details.role) : null,
    details,
    timestamp: row.timestamp ? new Date(row.timestamp).toISOString() : new Date().toISOString(),
  };
}

/**
 * Append-only insertion into the PostgreSQL audit log ledger.
 * Note: Database trigger trg_audit_logs_immutable prevents any modification or deletion.
 */
export async function recordAuditLog(input: CreateAuditLogInput): Promise<AuditLogRecord> {
  if (!input.action?.trim()) {
    throw new Error("Audit log action is required.");
  }
  if (!input.entityType?.trim()) {
    throw new Error("Audit log entityType is required.");
  }
  if (!input.entityId?.trim()) {
    throw new Error("Audit log entityId is required.");
  }

  const id = input.id?.trim() || `audit_${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const cleanDetails = sanitizeAuditDetails(input.details);

  if (input.actorRole && !cleanDetails["role"]) {
    cleanDetails["role"] = input.actorRole;
  }

  const res = await query<any>(
    `INSERT INTO audit_logs (
      id, action, entity_type, entity_id, actor_id, actor_email, details, timestamp
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
    RETURNING *;`,
    [
      id,
      input.action.trim().toUpperCase(),
      input.entityType.trim().toUpperCase(),
      input.entityId.trim(),
      input.actorId?.trim() || null,
      input.actorEmail?.trim().toLowerCase() || null,
      JSON.stringify(cleanDetails),
    ]
  );

  return mapAuditRow(res.rows[0]);
}

/**
 * Query audit log history with search, filtering by action, actor, date range, and pagination.
 */
export async function getAuditLogs(filter: AuditLogFilter = {}): Promise<{
  logs: AuditLogRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const page = Math.max(1, Number(filter.page || 1));
  const limit = Math.min(200, Math.max(1, Number(filter.limit || 50)));
  const offset = (page - 1) * limit;

  const conditions: string[] = [];
  const params: any[] = [];

  if (filter.action && filter.action !== "all") {
    params.push(filter.action.trim().toUpperCase());
    conditions.push(`action = $${params.length}`);
  }

  if (filter.entityType && filter.entityType !== "all") {
    params.push(filter.entityType.trim().toUpperCase());
    conditions.push(`entity_type = $${params.length}`);
  }

  if (filter.entityId) {
    params.push(filter.entityId.trim());
    conditions.push(`entity_id = $${params.length}`);
  }

  if (filter.actorEmail) {
    params.push(`%${filter.actorEmail.trim().toLowerCase()}%`);
    conditions.push(`LOWER(actor_email) LIKE $${params.length}`);
  }

  if (filter.actorId) {
    params.push(filter.actorId.trim());
    conditions.push(`actor_id = $${params.length}`);
  }

  const searchTerm = (filter.search || filter.q || "").trim();
  if (searchTerm) {
    params.push(`%${searchTerm.toLowerCase()}%`);
    const pIdx = params.length;
    conditions.push(`(
      LOWER(action) LIKE $${pIdx} OR 
      LOWER(entity_type) LIKE $${pIdx} OR 
      LOWER(entity_id) LIKE $${pIdx} OR 
      LOWER(COALESCE(actor_email, '')) LIKE $${pIdx} OR 
      LOWER(COALESCE(actor_id, '')) LIKE $${pIdx} OR 
      LOWER(details::text) LIKE $${pIdx}
    )`);
  }

  if (filter.startDate) {
    const sDate = new Date(filter.startDate);
    if (!isNaN(sDate.getTime())) {
      params.push(sDate.toISOString());
      conditions.push(`timestamp >= $${params.length}`);
    }
  }

  if (filter.endDate) {
    const eDate = new Date(filter.endDate);
    if (!isNaN(eDate.getTime())) {
      params.push(eDate.toISOString());
      conditions.push(`timestamp <= $${params.length}`);
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  // 1. Get total matching count
  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM audit_logs ${whereClause};`,
    params
  );
  const total = parseInt(countRes.rows[0]?.count || "0", 10);
  const totalPages = Math.ceil(total / limit) || 1;

  // 2. Query paginated results
  const queryParams = [...params, limit, offset];
  const querySql = `
    SELECT * FROM audit_logs
    ${whereClause}
    ORDER BY timestamp DESC
    LIMIT $${queryParams.length - 1} OFFSET $${queryParams.length};
  `;

  const rowsRes = await query<any>(querySql, queryParams);
  const logs = rowsRes.rows.map(mapAuditRow);

  return {
    logs,
    total,
    page,
    limit,
    totalPages,
  };
}

/**
 * Retrieve a single audit log entry by ID.
 */
export async function getAuditLogById(id: string): Promise<AuditLogRecord | null> {
  if (!id || !id.trim()) return null;
  const res = await query<any>(
    `SELECT * FROM audit_logs WHERE id = $1 LIMIT 1;`,
    [id.trim()]
  );
  if (res.rowCount === 0 || !res.rows[0]) return null;
  return mapAuditRow(res.rows[0]);
}
