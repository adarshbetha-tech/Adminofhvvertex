import * as fs from "node:fs";
import * as path from "node:path";
import type { PoolConfig } from "pg";
import { safeDecodeURIComponent } from "../../lib/urlSafety";
import { getCachedHostIp, isIPv4Address } from "./dnsResolver";
import {
  parseAndValidatePemCa,
  resolveSupabaseSslConfig,
  resolveLocalSslConfig,
  stripSslQueryParamsFromUrl,
  type DbSslConfig,
} from "./tlsHelper.mjs";

export { parseAndValidatePemCa, type DbSslConfig };

export type DatabaseProvider = "local" | "supabase";

let localEnvLoadedOnce = false;

/**
 * Automatically loads local .env file if available in the current working directory.
 * Warns on duplicate keys (never printing values) because the last occurrence wins.
 */
export function loadLocalEnv(): void {
  // Never auto-load local .env files in production runtime; rely on injected env vars.
  if (
    String(process.env["NODE_ENV"] || "")
      .trim()
      .toLowerCase() === "production"
  ) {
    return;
  }
  if (localEnvLoadedOnce) {
    return;
  }
  localEnvLoadedOnce = true;
  try {
    const envPath = path.resolve(process.cwd(), ".env");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf-8");
      const seenKeys = new Set<string>();
      const duplicateKeys = new Set<string>();
      for (const rawLine of content.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
        const eqIdx = trimmed.indexOf("=");
        const key = trimmed
          .slice(0, eqIdx)
          .trim()
          .replace(/^export\s+/, "");
        if (!key) continue;
        if (seenKeys.has(key)) {
          duplicateKeys.add(key);
        } else {
          seenKeys.add(key);
        }
      }
      for (const dupKey of duplicateKeys) {
        console.warn(`[Env] Duplicate key ${dupKey} in .env, the last value wins`);
      }

      if (typeof process.loadEnvFile === "function") {
        process.loadEnvFile(envPath);
      } else {
        for (const line of content.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith("#") && trimmed.includes("=")) {
            const idx = trimmed.indexOf("=");
            const key = trimmed.slice(0, idx).trim();
            const val = trimmed
              .slice(idx + 1)
              .trim()
              .replace(/^["']|["']$/g, "");
            if (process.env[key] === undefined) {
              process.env[key] = val;
            }
          }
        }
      }
    }
  } catch {
    // Gracefully ignore file read errors
  }
}

// In-memory runtime environment bindings for Cloudflare Workers / serverless edge
const runtimeEnvMap: Record<string, string> = {};

/**
 * Injects Cloudflare Worker / serverless runtime environment bindings
 * so they are immediately accessible throughout the server runtime.
 */
export function setRuntimeEnv(env: unknown): void {
  if (env && typeof env === "object") {
    for (const [k, v] of Object.entries(env as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) {
        runtimeEnvMap[k] = v.trim();
        if (typeof process !== "undefined" && process.env) {
          process.env[k] = v.trim();
        }
      }
    }
    // Mirror to globalThis.__env__ for Nitro / Cloudflare Worker context
    if (!(globalThis as any).__env__) {
      (globalThis as any).__env__ = env;
    }
  }
}

/**
 * Resolves an environment variable across Cloudflare Worker runtime bindings,
 * globalThis.__env__, process.env, and fallback values.
 */
export function getEnvVar(key: string, fallback: string = ""): string {
  // 1. Check runtimeEnvMap (injected Cloudflare Worker bindings)
  if (runtimeEnvMap[key] !== undefined) {
    const val = runtimeEnvMap[key].trim();
    if (val) return val;
  }

  // 2. Check Nitro / Cloudflare Worker global environment binding (globalThis.__env__)
  const cfEnv = (globalThis as any).__env__;
  if (cfEnv && typeof cfEnv === "object" && cfEnv[key] !== undefined) {
    const val = String(cfEnv[key]).trim();
    if (val) return val;
  }

  // 3. Check direct globalThis properties
  const gVal = (globalThis as any)[key];
  if (typeof gVal === "string" && gVal.trim()) {
    return gVal.trim();
  }

  // 4. Check process.env (Node.js runtime / local development)
  if (typeof process !== "undefined" && process.env && process.env[key] !== undefined) {
    const val = process.env[key]!.trim();
    if (val) return val;
  }

  return fallback;
}

// Load env upon initial module evaluation
loadLocalEnv();

/**
 * Validates and resolves the active database provider ('local' | 'supabase').
 * Never defaults silently to an unintended database.
 */
export function getDatabaseProvider(explicitProvider?: string): DatabaseProvider {
  loadLocalEnv();

  const raw = (explicitProvider || getEnvVar("DATABASE_PROVIDER") || "supabase")
    .trim()
    .toLowerCase();

  if (raw === "local" || raw === "postgres" || raw === "postgresql") {
    return "local";
  }
  if (raw === "supabase") {
    return "supabase";
  }

  throw new Error(
    `[Database Configuration Error]: Invalid DATABASE_PROVIDER "${raw}". Supported values are "local" and "supabase".`,
  );
}

/**
 * Resolves the database connection string based on the active or explicit provider.
 * Throws a descriptive error if the selected provider's configuration is missing.
 * Never silently falls back to another database.
 */
export function resolveDatabaseUrl(explicitProvider?: DatabaseProvider): string {
  loadLocalEnv();
  const provider = explicitProvider || getDatabaseProvider();

  if (provider === "supabase") {
    let supabaseUrl = getEnvVar("SUPABASE_DATABASE_URL");
    if (!supabaseUrl) {
      throw new Error(
        "[Database Configuration Error]: DATABASE_PROVIDER is set to 'supabase', but SUPABASE_DATABASE_URL is not configured in environment. " +
          "Please configure SUPABASE_DATABASE_URL with your Supabase direct or pooler connection string, or set DATABASE_PROVIDER=local.",
      );
    }
    // Sanitize: strip whitespace and accidental surrounding quotes
    supabaseUrl = supabaseUrl
      .trim()
      .replace(/^["']|["']$/g, "")
      .trim();
    return supabaseUrl;
  }

  // Provider is 'local'
  const localUrl = getEnvVar("LOCAL_DATABASE_URL");
  if (localUrl) {
    return localUrl;
  }

  // Legacy fallback for local PostgreSQL
  const legacyUrl = getEnvVar("DATABASE_URL");
  if (legacyUrl && !legacyUrl.includes("supabase")) {
    return legacyUrl;
  }

  // Construct from individual environment variables
  const host = getEnvVar("PGHOST", "localhost");
  const port = parseInt(getEnvVar("PGPORT", "5432"), 10);
  const database = getEnvVar("PGDATABASE", "hv_vertex_ecommerce");
  const user = getEnvVar("PGUSER", "hv_vertex_app");
  const password = getEnvVar("PGPASSWORD") || undefined;

  if (password) {
    return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`;
  }
  return `postgresql://${encodeURIComponent(user)}@${host}:${port}/${database}`;
}

export interface DbConfig {
  provider: DatabaseProvider;
  connectionString: string;
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string | undefined;
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  ssl?: DbSslConfig | undefined;
  isPooler: boolean;
  keepAlive: boolean;
  keepAliveInitialDelayMillis: number;
  maxUses?: number | undefined;
  maxLifetimeSeconds?: number | undefined;
}

/**
 * Parses and returns normalized database configuration for the selected provider.
 */
export function getDbConfig(explicitProvider?: DatabaseProvider): DbConfig {
  loadLocalEnv();
  const provider = explicitProvider || getDatabaseProvider();
  const connectionString = resolveDatabaseUrl(provider);

  let host = "localhost";
  let port = 5432;
  let database = "hv_vertex_ecommerce";
  let user = "hv_vertex_app";
  let password: string | undefined = undefined;
  let isPooler = false;

  try {
    const parsed = new URL(connectionString);
    host = parsed.hostname || host;
    port = parsed.port ? parseInt(parsed.port, 10) : port;
    database = parsed.pathname ? parsed.pathname.replace(/^\//, "") : database;
    user = parsed.username ? (safeDecodeURIComponent(parsed.username) ?? parsed.username) : user;
    password = parsed.password
      ? (safeDecodeURIComponent(parsed.password) ?? parsed.password)
      : undefined;
    isPooler =
      parsed.port === "6543" || parsed.searchParams.has("pgbouncer") || host.includes("pooler");
  } catch {
    // If URL parsing fails, fallback to local env vars
    host = getEnvVar("PGHOST", host);
    port = parseInt(getEnvVar("PGPORT", "5432"), 10);
    database = getEnvVar("PGDATABASE", database);
    user = getEnvVar("PGUSER", user);
    password = getEnvVar("PGPASSWORD") || undefined;
  }

  const isTest = getEnvVar("NODE_ENV") === "test" || Boolean(process.env["VITEST"]);

  // Supabase ALWAYS requires strict TLS certificate verification; local respects PGSSLMODE
  const envLookup = (key: string) => getEnvVar(key);
  const ssl: DbSslConfig | undefined =
    provider === "supabase"
      ? resolveSupabaseSslConfig(connectionString, host, envLookup)
      : resolveLocalSslConfig(connectionString, host, envLookup);

  // Determine connection pool settings based on environment
  let max: number;
  if (isTest) {
    max = 3;
  } else if (provider === "supabase") {
    // Supabase transaction pooler (port 6543) recommends conservative client pool sizes
    const maxCustom = getEnvVar("SUPABASE_MAX_CONNECTIONS") || getEnvVar("PGMAX_CONNECTIONS");
    max = maxCustom ? parseInt(maxCustom, 10) : isPooler ? 5 : 10;
  } else {
    const maxConnections = getEnvVar("PGMAX_CONNECTIONS");
    max = maxConnections ? parseInt(maxConnections, 10) : 10;
  }

  // Supabase pooler (Supavisor) terminates idle connections after ~30-60s.
  // Setting a shorter client-side idle timeout (5s) allows node-postgres to close
  // idle sockets gracefully (FIN) before the pooler drops them with ECONNRESET.
  const idleTimeoutMillis = isTest ? 1000 : provider === "supabase" ? 5000 : 20000;
  const connectionTimeoutMillis = provider === "supabase" ? 10000 : 5000;
  const keepAlive = true;
  const keepAliveInitialDelayMillis = 10000;
  const maxUses = provider === "supabase" ? 75 : undefined;
  const maxLifetimeSeconds = provider === "supabase" ? 180 : undefined;

  return {
    provider,
    connectionString,
    host,
    port,
    database,
    user,
    password,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    ssl,
    isPooler,
    keepAlive,
    keepAliveInitialDelayMillis,
    maxUses,
    maxLifetimeSeconds,
  };
}

/**
 * Builds node-postgres PoolConfig from normalized DbConfig.
 * Supports direct IP connection to bypass runtime libc getaddrinfo resolution stalls.
 */
export const DEFAULT_QUERY_TIMEOUT_MS = 15000;
export const DEFAULT_STATEMENT_TIMEOUT_MS = 15000;
export const ADMIN_QUERY_TIMEOUT_MS = 20000;

export function createPoolConfig(
  explicitProvider?: DatabaseProvider,
  overrideHost?: string,
): PoolConfig {
  const cfg = getDbConfig(explicitProvider);

  // Use explicit overrideHost (e.g. after DNS resolution failure) or the configured hostname
  const targetHost = overrideHost || cfg.host;
  const isDirectIp = isIPv4Address(targetHost);

  const poolCfg: PoolConfig = {
    // When connecting via direct IP, supply host/port/user/password directly
    // so node-postgres avoids libc getaddrinfo lookup.
    ...(isDirectIp || overrideHost
      ? {
          host: targetHost,
          port: cfg.port,
          database: cfg.database,
          user: cfg.user,
          password: cfg.password,
        }
      : {
          connectionString: cfg.ssl
            ? stripSslQueryParamsFromUrl(cfg.connectionString)
            : cfg.connectionString,
          host: cfg.host,
          port: cfg.port,
          database: cfg.database,
          user: cfg.user,
          password: cfg.password,
        }),
    max: cfg.max,
    idleTimeoutMillis: cfg.idleTimeoutMillis,
    connectionTimeoutMillis: cfg.connectionTimeoutMillis,
    keepAlive: cfg.keepAlive,
    keepAliveInitialDelayMillis: cfg.keepAliveInitialDelayMillis,
    allowExitOnIdle: false,
    statement_timeout: DEFAULT_STATEMENT_TIMEOUT_MS,
    query_timeout: DEFAULT_QUERY_TIMEOUT_MS,
    application_name: "hv_vertex_ecommerce",
  };

  if (cfg.maxUses) {
    poolCfg.maxUses = cfg.maxUses;
  }
  if (cfg.maxLifetimeSeconds) {
    poolCfg.maxLifetimeSeconds = cfg.maxLifetimeSeconds;
  }

  if (cfg.ssl !== undefined) {
    poolCfg.ssl = {
      ...cfg.ssl,
      rejectUnauthorized: true,
      ...(cfg.host && !isIPv4Address(cfg.host) ? { servername: cfg.host } : {}),
    };
  }

  return poolCfg;
}
