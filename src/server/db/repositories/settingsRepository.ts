import { query } from "../index";

export const ALLOWED_STORE_SETTING_KEYS = new Set<string>([
  "store_info",
  "shipping_rules",
  "tax_config",
  "notification_preferences",
  "social_links",
]);

const FORBIDDEN_SETTING_PREFIXES = [
  "claim_evidence:",
  "rfq_attachment:",
  "rfq_attachment_blob:",
  "internal:",
];

export function isForbiddenSettingKey(key: string): boolean {
  const lower = String(key || "")
    .trim()
    .toLowerCase();
  return FORBIDDEN_SETTING_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function isAllowedStoreSettingKey(key: string): boolean {
  const trimmed = String(key || "").trim();
  if (!trimmed || isForbiddenSettingKey(trimmed)) return false;
  return ALLOWED_STORE_SETTING_KEYS.has(trimmed);
}

export interface StoredSetting {
  key: string;
  value: Record<string, any>;
  description?: string | undefined;
  updatedBy?: string | undefined;
  updatedAt: string;
}

export async function getAllSettings(): Promise<Record<string, any>> {
  const res = await query<any>(
    `SELECT key, value, description, updated_by, updated_at
     FROM store_settings
     WHERE key = ANY($1::text[])
       AND key NOT LIKE 'claim_evidence:%'
       AND key NOT LIKE 'rfq_attachment:%'
       AND key NOT LIKE 'rfq_attachment_blob:%'
       AND key NOT LIKE 'internal:%';`,
    [Array.from(ALLOWED_STORE_SETTING_KEYS)],
  );
  const result: Record<string, any> = {};
  for (const r of res.rows) {
    result[r.key] = typeof r.value === "string" ? JSON.parse(r.value) : r.value;
  }
  return result;
}

export async function getSetting<T = any>(key: string): Promise<T | null> {
  if (isForbiddenSettingKey(key)) {
    throw new Error(`Access to internal setting key '${key}' is forbidden.`);
  }
  const res = await query<any>("SELECT value FROM store_settings WHERE key = $1 LIMIT 1;", [key]);
  if (res.rowCount === 0) return null;
  const val = res.rows[0].value;
  return typeof val === "string" ? JSON.parse(val) : val;
}

export async function updateSetting(
  key: string,
  value: Record<string, any>,
  updatedBy?: string,
): Promise<StoredSetting> {
  if (!isAllowedStoreSettingKey(key)) {
    throw new Error(`Setting key '${key}' is not permitted.`);
  }
  const res = await query<any>(
    `INSERT INTO store_settings (key, value, updated_by, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING *;`,
    [key, JSON.stringify(value), updatedBy || "ADMIN"],
  );

  const r = res.rows[0];
  return {
    key: r.key,
    value: typeof r.value === "string" ? JSON.parse(r.value) : r.value,
    description: r.description || undefined,
    updatedBy: r.updated_by || undefined,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function updateMultipleSettings(
  settings: Record<string, any>,
  updatedBy?: string,
): Promise<Record<string, any>> {
  for (const key of Object.keys(settings)) {
    if (!isAllowedStoreSettingKey(key)) {
      throw new Error(`Setting key '${key}' is not permitted.`);
    }
  }
  for (const [k, v] of Object.entries(settings)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      await updateSetting(k, v, updatedBy);
    }
  }
  return getAllSettings();
}
