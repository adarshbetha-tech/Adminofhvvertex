import { getDbConfig, loadLocalEnv } from "./config";
import { query } from "./index";

export interface AdminDbStartupStatus {
  ok: boolean;
  provider: string;
  maskedHost: string;
  port: number;
  database: string;
  selectOneOk: boolean;
  schemaMigrationsExists: boolean;
  error?: string;
}

export function maskDbHost(host: string): string {
  const clean = (host || "").trim();
  if (!clean) return "***";
  if (clean.length <= 6) return `${clean[0] ?? "*"}***${clean[clean.length - 1] ?? "*"}`;
  return `${clean.slice(0, 4)}***${clean.slice(-6)}`;
}

let startupCheckPromise: Promise<AdminDbStartupStatus> | null = null;

/**
 * Verifies database connectivity on Admin startup using SELECT 1 and checks
 * that Store-owned `schema_migrations` exists (never runs migrations).
 */
export async function verifyAdminDatabaseStartup(options?: {
  logOnly?: boolean;
  force?: boolean;
}): Promise<AdminDbStartupStatus> {
  if (!options?.force && startupCheckPromise) {
    return startupCheckPromise;
  }

  const run = async (): Promise<AdminDbStartupStatus> => {
    loadLocalEnv();
    let provider = "unknown";
    let maskedHost = "***";
    let port = 5432;
    let database = "unknown";

    try {
      const cfg = getDbConfig();
      provider = cfg.provider;
      maskedHost = maskDbHost(cfg.host);
      port = cfg.port;
      database = cfg.database;
    } catch (cfgErr: any) {
      const msg = cfgErr?.message || "Invalid database configuration.";
      console.error(`[AdminDB] Configuration error: ${msg}`);
      return {
        ok: false,
        provider,
        maskedHost,
        port,
        database,
        selectOneOk: false,
        schemaMigrationsExists: false,
        error: msg,
      };
    }

    try {
      const pingRes = await query<{ ok: number }>("SELECT 1 AS ok;");
      const selectOneOk = pingRes.rows?.[0]?.ok === 1;
      const migRes = await query<{ exists: boolean }>(
        "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists;",
      );
      const schemaMigrationsExists = Boolean(migRes.rows?.[0]?.exists);
      const ok = selectOneOk && schemaMigrationsExists;

      console.info(
        `[AdminDB] Startup check provider=${provider} host=${maskedHost} port=${port} db=${database} select1=${selectOneOk} schema_migrations=${schemaMigrationsExists}`,
      );

      if (!schemaMigrationsExists) {
        console.warn(
          "[AdminDB] Warning: public.schema_migrations table was not found. Run migrations from the Store project before operating Admin.",
        );
      }

      return {
        ok,
        provider,
        maskedHost,
        port,
        database,
        selectOneOk,
        schemaMigrationsExists,
      };
    } catch (err: any) {
      const msg = err?.message || "Database connectivity check failed.";
      console.error(
        `[AdminDB] Connection failed provider=${provider} host=${maskedHost} port=${port} db=${database}: ${msg}`,
      );
      return {
        ok: false,
        provider,
        maskedHost,
        port,
        database,
        selectOneOk: false,
        schemaMigrationsExists: false,
        error: msg,
      };
    }
  };

  startupCheckPromise = run();
  const res = await startupCheckPromise;
  if (!res.ok && !options?.logOnly) {
    startupCheckPromise = null;
  }
  return res;
}

export async function runAdminDbCheckCli(): Promise<void> {
  const status = await verifyAdminDatabaseStartup({ force: true });
  if (!status.ok) {
    process.exit(1);
  }
  process.exit(0);
}
