import { beforeAll } from "vitest";
import { getDatabaseProvider, getDbConfig } from "../server/db/config";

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
  const cleanHost = String(cfg.host || "")
    .trim()
    .toLowerCase();
  const isLoopback =
    cleanHost === "127.0.0.1" ||
    cleanHost === "localhost" ||
    cleanHost === "::1" ||
    cleanHost === "[::1]";
  if (!isLoopback || cleanHost.includes("supabase")) {
    throw new Error(
      `[DB Test Safety Guard] Refusing non-loopback PostgreSQL host "${cfg.host}". Only local loopback PostgreSQL hosts are permitted.`,
    );
  }
}

beforeAll(() => {
  assertIsolatedLocalPostgresForDbTests();
});
