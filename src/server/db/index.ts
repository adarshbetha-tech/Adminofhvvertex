import { Pool, type QueryConfig, type QueryResult, type QueryResultRow, type PoolClient } from "pg";
import {
  ADMIN_QUERY_TIMEOUT_MS,
  DEFAULT_QUERY_TIMEOUT_MS,
  createPoolConfig,
  getDbConfig,
  getDatabaseProvider,
  type DatabaseProvider,
  type DbConfig,
} from "./config";
import { resolveDatabaseHost } from "./dnsResolver";
import { assertIsolatedLocalPostgresForDbTests } from "./testDbGuard";

export {
  ADMIN_QUERY_TIMEOUT_MS,
  DEFAULT_QUERY_TIMEOUT_MS,
  getDatabaseProvider,
  type DatabaseProvider,
  type DbConfig,
} from "./config";

export const DEFAULT_ADMIN_PAGE_LIMIT = 50;
export const MAX_ADMIN_PAGE_LIMIT = 200;

/**
 * Clamps page/limit pagination inputs to safe server-side bounds (default 50, max 200).
 */
export function normalizeAdminPagination(
  params: { page?: unknown; limit?: unknown } = {},
  defaultLimit = DEFAULT_ADMIN_PAGE_LIMIT,
  maxLimit = MAX_ADMIN_PAGE_LIMIT,
): { page: number; limit: number; offset: number } {
  const parsedPage = Number(params.page);
  const parsedLimit = Number(params.limit);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1;
  const rawLimit =
    Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.floor(parsedLimit) : defaultLimit;
  const limit = Math.min(maxLimit, Math.max(1, rawLimit));
  return { page, limit, offset: (page - 1) * limit };
}

let poolInstance: Pool | null = (globalThis as any).__pgPoolInstance || null;
let activePoolProvider: DatabaseProvider | null = (globalThis as any).__pgPoolProvider || null;

/**
 * Detects DNS resolution errors (e.g. libc getaddrinfo ENOTFOUND, EAI_AGAIN).
 */
export function isDnsResolutionError(err: any): boolean {
  if (!err) return false;
  const msg = (err.message || "").toLowerCase();
  const code = (err.code || "").toUpperCase();
  return (
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN" ||
    msg.includes("getaddrinfo") ||
    msg.includes("enotfound") ||
    msg.includes("eai_again")
  );
}

/**
 * Detects transient connection drop errors (e.g. Supavisor idle RST, peer disconnection).
 */
export function isTransientConnectionError(err: any): boolean {
  if (!err) return false;
  const msg = (err.message || "").toLowerCase();
  const code = (err.code || "").toUpperCase();
  return (
    code === "ECONNRESET" ||
    code === "57P01" || // admin_shutdown
    code === "08006" || // connection_failure
    code === "08003" || // connection_does_not_exist
    code === "08001" || // unable_to_establish_connection
    code === "EPIPE" ||
    code === "ETIMEDOUT" ||
    isDnsResolutionError(err) ||
    msg.includes("econnreset") ||
    msg.includes("read econnreset") ||
    msg.includes("connection terminated unexpectedly") ||
    msg.includes("terminating connection") ||
    msg.includes("server closed the connection")
  );
}

/**
 * Detects PostgreSQL serialization/deadlock SQLSTATE codes (40001, 40P01) where
 * PostgreSQL explicitly aborted and rolled back the transaction.
 */
export function isRetryableSqlState(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || "").toUpperCase();
  return code === "40001" || code === "40P01";
}

function createManagedPool(targetProvider: DatabaseProvider, overrideHost?: string): Pool {
  const config = createPoolConfig(targetProvider, overrideHost);
  const instance = new Pool(config);
  instance.on("error", (err: any) => {
    if (isTransientConnectionError(err)) {
      console.info(
        `[PostgreSQL Pool (${targetProvider})]: Idle socket closed by remote pooler; client evicted safely (${err?.message || err})`,
      );
    } else {
      console.error(
        `[AdminDB Pool (${targetProvider})] Unexpected idle client error:`,
        err?.message || err,
      );
    }
  });
  return instance;
}

/**
 * Re-configures the active PostgreSQL pool with a resolved direct IP to bypass DNS stalls.
 */
export function switchPoolToIp(targetProvider: DatabaseProvider, ip: string): Pool {
  assertLiveDbPoolTargetAllowed(targetProvider);
  if (poolInstance) {
    poolInstance.end().catch(() => {});
    poolInstance = null;
  }
  poolInstance = createManagedPool(targetProvider, ip);
  activePoolProvider = targetProvider;
  (globalThis as any).__pgPoolInstance = poolInstance;
  (globalThis as any).__pgPoolProvider = activePoolProvider;
  return poolInstance;
}

/**
 * Returns a connection pool configured for the active or explicit database provider.
 * Automatically switches pools if provider changes.
 */
export function getPool(explicitProvider?: DatabaseProvider, overrideHost?: string): Pool {
  const targetProvider: DatabaseProvider = explicitProvider || getDatabaseProvider();
  assertLiveDbPoolTargetAllowed(targetProvider);

  if (poolInstance && activePoolProvider === targetProvider && !overrideHost) {
    return poolInstance;
  }

  // If pool exists for a different provider or an explicit override host was passed, close old pool cleanly
  if (poolInstance) {
    poolInstance.end().catch(() => {});
    poolInstance = null;
  }

  poolInstance = createManagedPool(targetProvider, overrideHost);
  activePoolProvider = targetProvider;
  (globalThis as any).__pgPoolInstance = poolInstance;
  (globalThis as any).__pgPoolProvider = activePoolProvider;

  return poolInstance;
}

export interface QueryExecutionOptions {
  queryTimeoutMs?: number | undefined;
}

/**
 * Execute a parameterized SQL query against the active database provider,
 * with automatic recovery for DNS resolution errors (switching to resolved IP)
 * and single-retry for transient connection reset errors.
 */
function assertLiveDbPoolTargetAllowed(explicitProvider?: DatabaseProvider): void {
  if (typeof process === "undefined" || process.env["VITEST"] !== "true") {
    return;
  }
  if (process.env["RUN_LIVE_DB_TESTS"] !== "true") {
    return;
  }
  const targetProvider = explicitProvider || getDatabaseProvider();
  if (targetProvider !== "local") {
    throw new Error(
      `[DB Test Safety Guard] Refusing to run live DB tests against provider="${targetProvider}". Set DATABASE_PROVIDER=local with a dedicated local PostgreSQL instance.`,
    );
  }
  assertIsolatedLocalPostgresForDbTests();
}

function assertLiveSupabaseQueryAllowedInTests(explicitProvider?: DatabaseProvider): void {
  if (typeof process === "undefined" || process.env["VITEST"] !== "true") {
    return;
  }
  const targetProvider = explicitProvider || getDatabaseProvider();
  if (process.env["RUN_LIVE_DB_TESTS"] === "true") {
    assertLiveDbPoolTargetAllowed(targetProvider);
    return;
  }
  if (process.env["ALLOW_SUPABASE_LIVE_TESTS"] !== "true" && targetProvider === "supabase") {
    throw new Error(
      "[Vitest Guard] Blocked live query against production Supabase during Vitest execution. Use DATABASE_PROVIDER=local with an isolated local PostgreSQL instance.",
    );
  }
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
  maxRetries = 2,
  options?: QueryExecutionOptions,
): Promise<QueryResult<T>> {
  assertLiveSupabaseQueryAllowedInTests();
  let attempt = 0;
  while (attempt < maxRetries) {
    attempt++;
    try {
      const pool = getPool();
      if (options?.queryTimeoutMs && options.queryTimeoutMs > 0) {
        const timedConfig: QueryConfig<unknown[]> & { query_timeout: number } = {
          text,
          values: params ?? [],
          query_timeout: options.queryTimeoutMs,
        };
        return await pool.query<T>(timedConfig as QueryConfig<unknown[]>);
      }
      return await pool.query<T>(text, params);
    } catch (err: any) {
      if (isDnsResolutionError(err) && attempt < maxRetries) {
        console.warn(
          `[PostgreSQL Query] DNS resolution error (${err.message}). Engaging resilient DoH resolver and switching to direct IP...`,
        );
        const provider = getDatabaseProvider();
        if (provider === "supabase") {
          const cfg = getDbConfig(provider);
          const resolved = await resolveDatabaseHost(cfg.host);
          if (resolved.resolvedIp) {
            console.info(
              `[PostgreSQL Query] Successfully resolved ${cfg.host} -> ${resolved.resolvedIp} via ${resolved.method}. Switching pool to direct IP.`,
            );
            switchPoolToIp(provider, resolved.resolvedIp);
            continue;
          }
        }
      }
      if (isTransientConnectionError(err) && attempt < maxRetries) {
        console.warn(
          `[PostgreSQL Query] Transient connection error (${err.message}). Retrying query on fresh connection (attempt ${attempt}/${maxRetries})...`,
        );
        await new Promise((res) => setTimeout(res, 100 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw new Error("Unreachable query retry loop");
}

/**
 * Execute an admin reporting/listing query with a raised per-query timeout (20s vs 15s storefront default)
 * without altering the default PoolConfig timeout for regular storefront queries.
 */
export async function adminQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
  maxRetries = 2,
): Promise<QueryResult<T>> {
  return query<T>(text, params, maxRetries, {
    queryTimeoutMs: ADMIN_QUERY_TIMEOUT_MS,
  });
}

/**
 * Acquire a dedicated client from the active database pool,
 * with automatic recovery for DNS errors and retry for transient resets.
 */
export async function getClient(maxRetries = 2): Promise<PoolClient> {
  assertLiveSupabaseQueryAllowedInTests();
  let attempt = 0;
  while (attempt < maxRetries) {
    attempt++;
    try {
      const pool = getPool();
      return await pool.connect();
    } catch (err: any) {
      if (isDnsResolutionError(err) && attempt < maxRetries) {
        console.warn(
          `[PostgreSQL Pool] DNS resolution error acquiring client (${err.message}). Engaging DoH resolver...`,
        );
        const provider = getDatabaseProvider();
        if (provider === "supabase") {
          const cfg = getDbConfig(provider);
          const resolved = await resolveDatabaseHost(cfg.host);
          if (resolved.resolvedIp) {
            console.info(
              `[PostgreSQL Pool] Successfully resolved ${cfg.host} -> ${resolved.resolvedIp} via ${resolved.method}. Switching pool to direct IP.`,
            );
            switchPoolToIp(provider, resolved.resolvedIp);
            continue;
          }
        }
      }
      if (isTransientConnectionError(err) && attempt < maxRetries) {
        console.warn(
          `[PostgreSQL Pool] Transient connection error acquiring client (${err.message}). Retrying (attempt ${attempt}/${maxRetries})...`,
        );
        await new Promise((res) => setTimeout(res, 100 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw new Error("Unreachable getClient retry loop");
}

/**
 * Execute a transaction block against the active database provider,
 * with automatic retry for transient connection drops before or during transaction.
 */
export async function withTransaction<T>(
  callback: (client: PoolClient) => Promise<T>,
  maxRetries = 2,
): Promise<T> {
  let attempt = 0;
  while (attempt < maxRetries) {
    attempt++;
    const client = await getClient();
    let commitAttempted = false;
    try {
      await client.query("BEGIN");
      const result = await callback(client);
      commitAttempted = true;
      await client.query("COMMIT");
      return result;
    } catch (error: any) {
      if (!commitAttempted) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Rollback may fail if connection was severed
        }
      }
      if (commitAttempted && !isRetryableSqlState(error)) {
        console.error(
          `[PostgreSQL Transaction] Failure during COMMIT (outcome ambiguous; not retrying): ${error?.message || error}`,
        );
        throw error;
      }
      if (isDnsResolutionError(error) && attempt < maxRetries) {
        console.warn(
          `[PostgreSQL Transaction] DNS error during transaction (${error.message}). Re-resolving and retrying...`,
        );
        const provider = getDatabaseProvider();
        if (provider === "supabase") {
          const cfg = getDbConfig(provider);
          const resolved = await resolveDatabaseHost(cfg.host);
          if (resolved.resolvedIp) {
            switchPoolToIp(provider, resolved.resolvedIp);
            continue;
          }
        }
      }
      if (
        (isTransientConnectionError(error) || isRetryableSqlState(error)) &&
        attempt < maxRetries
      ) {
        console.warn(
          `[PostgreSQL Transaction] Transient error during transaction (${error.message}). Retrying (attempt ${attempt}/${maxRetries})...`,
        );
        await new Promise((res) => setTimeout(res, 150 * attempt));
        continue;
      }
      throw error;
    } finally {
      client.release();
    }
  }
  throw new Error("Unreachable transaction retry loop");
}

export interface ConnectionTestResult {
  success: boolean;
  provider: DatabaseProvider;
  timestamp: string;
  database?: string | undefined;
  user?: string | undefined;
  version?: string | undefined;
  serverTime?: string | undefined;
  latencyMs?: number | undefined;
  ssl?: boolean | undefined;
  tablesCount?: number | undefined;
  migrationsCount?: number | undefined;
  poolStatus?:
    | {
        totalCount: number;
        idleCount: number;
        waitingCount: number;
      }
    | undefined;
  dnsFallbackEngaged?: boolean | undefined;
  resolvedIp?: string | undefined;
  resolutionMethod?: string | undefined;
  error?: string | undefined;
  config: {
    host: string;
    port: number;
    database: string;
    user: string;
    hasPassword: boolean;
    provider?: DatabaseProvider | undefined;
  };
}

/**
 * Tests database connectivity, measures latency, and inspects database health
 * for the active or explicitly targeted database provider.
 */
export async function testConnection(
  explicitProvider?: DatabaseProvider,
): Promise<ConnectionTestResult> {
  assertLiveDbPoolTargetAllowed(explicitProvider);
  let targetProvider: DatabaseProvider = "local";
  let cfg: DbConfig | null = null;

  try {
    targetProvider = explicitProvider || getDatabaseProvider();
    cfg = getDbConfig(targetProvider);
  } catch (configErr: any) {
    return {
      success: false,
      provider: targetProvider,
      timestamp: new Date().toISOString(),
      error: configErr?.message || String(configErr),
      config: {
        host: "unknown",
        port: 0,
        database: "unknown",
        user: "unknown",
        hasPassword: false,
        provider: targetProvider,
      },
    };
  }

  const baseResult: ConnectionTestResult = {
    success: false,
    provider: targetProvider,
    timestamp: new Date().toISOString(),
    config: {
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      hasPassword: Boolean(cfg.password && cfg.password.length > 0),
      provider: targetProvider,
    },
  };

  const pool = getPool(targetProvider);
  const startTime = Date.now();

  try {
    const res = await pool.query<{
      server_version: string;
      current_database: string;
      current_user: string;
      server_time: string;
    }>(`
      SELECT 
        version() AS server_version,
        current_database() AS current_database,
        current_user AS current_user,
        NOW()::text AS server_time;
    `);

    const latencyMs = Date.now() - startTime;
    const row = res.rows[0];

    // Count tables in public schema
    let tablesCount = 0;
    try {
      const tablesRes = await pool.query<{ count: string }>(
        "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';",
      );
      tablesCount = parseInt(tablesRes.rows[0]?.count || "0", 10);
    } catch {
      // Ignore schema query warning
    }

    // Count applied migrations
    let migrationsCount = 0;
    try {
      const migRes = await pool.query<{ count: string }>("SELECT count(*) FROM schema_migrations;");
      migrationsCount = parseInt(migRes.rows[0]?.count || "0", 10);
    } catch {
      // Ignore if schema_migrations table doesn't exist yet
    }

    return {
      ...baseResult,
      success: true,
      database: row?.current_database,
      user: row?.current_user,
      version: row?.server_version,
      serverTime: row?.server_time,
      latencyMs,
      ssl: Boolean(cfg.ssl),
      tablesCount,
      migrationsCount,
      poolStatus: {
        totalCount: pool.totalCount,
        idleCount: pool.idleCount,
        waitingCount: pool.waitingCount,
      },
    };
  } catch (err: any) {
    // If the error was a DNS resolution failure, engage direct DoH IP resolution recovery
    if (isDnsResolutionError(err) && targetProvider === "supabase") {
      try {
        console.warn(`[testConnection] DNS failure (${err.message}). Engaging DoH resolver...`);
        const resolved = await resolveDatabaseHost(cfg.host);
        if (resolved.resolvedIp) {
          const ipPool = switchPoolToIp(targetProvider, resolved.resolvedIp);
          const ipRes = await ipPool.query<{
            server_version: string;
            current_database: string;
            current_user: string;
            server_time: string;
          }>(`
            SELECT 
              version() AS server_version,
              current_database() AS current_database,
              current_user AS current_user,
              NOW()::text AS server_time;
          `);
          const latencyMs = Date.now() - startTime;
          const row = ipRes.rows[0];
          return {
            ...baseResult,
            success: true,
            database: row?.current_database,
            user: row?.current_user,
            version: row?.server_version,
            serverTime: row?.server_time,
            latencyMs,
            ssl: Boolean(cfg.ssl),
            dnsFallbackEngaged: true,
            resolvedIp: resolved.resolvedIp,
            resolutionMethod: resolved.method,
          };
        }
      } catch (fallbackErr: any) {
        return {
          ...baseResult,
          success: false,
          error: `DNS resolution failed (${err.message}). Direct IP fallback failed: ${fallbackErr.message}`,
        };
      }
    }

    return {
      ...baseResult,
      success: false,
      error: err?.message || String(err),
    };
  }
}

/**
 * Gracefully closes the active database pool.
 */
export async function closePool(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
    activePoolProvider = null;
    (globalThis as any).__pgPoolInstance = undefined;
    (globalThis as any).__pgPoolProvider = undefined;
  }
}
