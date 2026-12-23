import { getDatabaseProvider, getDbConfig } from "./config";

export const APPROVED_TEST_DB_NAME_PATTERN = /^hv_vertex_admin_test(?:_[a-z0-9]+)*$/;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const FORBIDDEN_DB_NAMES = new Set(["hv_vertex_ecommerce", "postgres", "template0", "template1"]);
const FORBIDDEN_DB_SUBSTRINGS = ["prod", "production", "staging", "supabase", "live", "ecommerce"];
const FORBIDDEN_URL_QUERY_PARAMS = new Set([
  "dbname",
  "database",
  "host",
  "hostaddr",
  "port",
  "options",
  "user",
  "password",
  "service",
]);

/**
 * Validates that live database integration tests target an explicitly isolated,
 * loopback-only local PostgreSQL test database and never production, Supabase,
 * or default application databases.
 */
export function assertIsolatedLocalPostgresForDbTests(): void {
  if (process.env["RUN_LIVE_DB_TESTS"] !== "true") {
    throw new Error(
      "[DB Test Safety Guard] RUN_LIVE_DB_TESTS=true is required for test:db suites.",
    );
  }

  const provider = getDatabaseProvider();
  if (provider !== "local") {
    throw new Error(
      `[DB Test Safety Guard] Refusing to run live DB tests against provider="${provider}". Set DATABASE_PROVIDER=local with a dedicated local PostgreSQL instance.`,
    );
  }

  const cfg = getDbConfig("local");
  const rawUrl = String(cfg.connectionString || "").trim();
  if (!rawUrl) {
    throw new Error("[DB Test Safety Guard] Refusing live DB tests: missing database URL.");
  }

  const lowerUrl = rawUrl.toLowerCase();
  if (lowerUrl.includes("supabase") || lowerUrl.includes("pooler")) {
    throw new Error(
      "[DB Test Safety Guard] Refusing live DB tests: Supabase/pooler targets are forbidden.",
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error(
      "[DB Test Safety Guard] Refusing live DB tests: invalid database connection URL.",
    );
  }

  if (parsedUrl.protocol !== "postgresql:" && parsedUrl.protocol !== "postgres:") {
    throw new Error(
      `[DB Test Safety Guard] Refusing live DB tests: unsupported protocol "${parsedUrl.protocol}".`,
    );
  }

  for (const paramKey of parsedUrl.searchParams.keys()) {
    if (FORBIDDEN_URL_QUERY_PARAMS.has(paramKey.trim().toLowerCase())) {
      throw new Error(
        `[DB Test Safety Guard] Refusing live DB tests: forbidden connection override query parameter "${paramKey}" in database URL.`,
      );
    }
  }

  const cleanHost = String(cfg.host || "")
    .trim()
    .toLowerCase();
  const parsedHostname = String(parsedUrl.hostname || "")
    .trim()
    .toLowerCase();
  if (
    !cleanHost ||
    !parsedHostname ||
    cleanHost !== parsedHostname ||
    !LOOPBACK_HOSTS.has(cleanHost) ||
    cleanHost.includes("supabase")
  ) {
    throw new Error(
      `[DB Test Safety Guard] Refusing non-loopback PostgreSQL host "${cfg.host}". Only local loopback PostgreSQL hosts are permitted.`,
    );
  }

  const urlDbName = parsedUrl.pathname.replace(/^\/+/, "").trim();
  const resolvedDbName = String(cfg.database || "").trim();
  if (!urlDbName || !resolvedDbName || urlDbName !== resolvedDbName) {
    throw new Error(
      "[DB Test Safety Guard] Refusing live DB tests: explicit test database name is required in the connection configuration.",
    );
  }

  const lowerDb = resolvedDbName.toLowerCase();
  if (
    FORBIDDEN_DB_NAMES.has(lowerDb) ||
    FORBIDDEN_DB_SUBSTRINGS.some((token) => lowerDb.includes(token))
  ) {
    throw new Error(
      `[DB Test Safety Guard] Refusing live DB tests against protected/non-test database "${resolvedDbName}".`,
    );
  }

  if (!APPROVED_TEST_DB_NAME_PATTERN.test(resolvedDbName)) {
    throw new Error(
      `[DB Test Safety Guard] Refusing live DB tests against "${resolvedDbName}". Database name must match ${APPROVED_TEST_DB_NAME_PATTERN.toString()} (e.g. "hv_vertex_admin_test").`,
    );
  }
}
