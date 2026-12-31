import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { poolConstructorSpy, poolEndSpy, poolQuerySpy, poolConnectSpy } = vi.hoisted(() => ({
  poolConstructorSpy: vi.fn(),
  poolEndSpy: vi.fn().mockResolvedValue(undefined),
  poolQuerySpy: vi.fn().mockResolvedValue({
    rows: [
      {
        server_version: "PostgreSQL 17.0",
        current_database: "hv_vertex_admin_test",
        current_user: "postgres",
        server_time: "2026-12-23T00:00:00.000Z",
        count: "0",
      },
    ],
    rowCount: 1,
  }),
  poolConnectSpy: vi.fn(),
}));

vi.mock("pg", () => {
  class MockPool {
    totalCount = 0;
    idleCount = 0;
    waitingCount = 0;
    constructor(config: unknown) {
      poolConstructorSpy(config);
    }
    on = vi.fn();
    end = poolEndSpy;
    query = poolQuerySpy;
    connect = poolConnectSpy;
  }
  return { Pool: MockPool, default: { Pool: MockPool } };
});

import { getDbConfig, loadLocalEnv } from "../server/db/config";
import {
  adminQuery,
  closePool,
  getClient,
  getPool,
  query,
  switchPoolToIp,
  testConnection,
  withTransaction,
} from "../server/db";
import { assertIsolatedLocalPostgresForDbTests } from "../server/db/testDbGuard";

const ENV_KEYS = [
  "RUN_LIVE_DB_TESTS",
  "DATABASE_PROVIDER",
  "LOCAL_DATABASE_URL",
  "DATABASE_URL",
  "SUPABASE_DATABASE_URL",
  "PGHOST",
  "PGPORT",
  "PGDATABASE",
  "PGUSER",
  "PGPASSWORD",
  "VITEST",
] as const;

describe("Phase 11 — Local PostgreSQL Test Database Guard Hardening", () => {
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  beforeEach(async () => {
    loadLocalEnv();
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
    }
    await closePool();
    vi.clearAllMocks();

    process.env["VITEST"] = "true";
    process.env["RUN_LIVE_DB_TESTS"] = "true";
    process.env["DATABASE_PROVIDER"] = "local";
    delete process.env["LOCAL_DATABASE_URL"];
    delete process.env["DATABASE_URL"];
    delete process.env["PGHOST"];
    delete process.env["PGPORT"];
    delete process.env["PGDATABASE"];
    delete process.env["PGUSER"];
    delete process.env["PGPASSWORD"];
  });

  afterEach(async () => {
    await closePool();
    vi.restoreAllMocks();
    for (const k of ENV_KEYS) {
      const val = savedEnv[k];
      if (val === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = val;
      }
    }
  });

  it("1. rejects getPool('supabase') during live DB tests without instantiating a pool", () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test";
    expect(() => getPool("supabase")).toThrow(/provider="supabase"/i);
    expect(poolConstructorSpy).not.toHaveBeenCalled();
  });

  it("2. rejects switchPoolToIp() for unsafe providers without instantiating a pool", () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test";
    expect(() => switchPoolToIp("supabase", "127.0.0.1")).toThrow(/provider="supabase"/i);
    expect(poolConstructorSpy).not.toHaveBeenCalled();
  });

  it("3. rejects testConnection('supabase') before connecting or instantiating a pool", async () => {
    process.env["SUPABASE_DATABASE_URL"] =
      "postgresql://fake_test_user:dummy_pass@aws-0-example.pooler.supabase.invalid:6543/postgres";
    await expect(testConnection("supabase")).rejects.toThrow(/provider="supabase"/i);
    expect(poolConstructorSpy).not.toHaveBeenCalled();
    expect(poolQuerySpy).not.toHaveBeenCalled();
  });

  it("4. accepts getPool('local') only for an approved isolated test configuration", () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_ecommerce";
    expect(() => getPool("local")).toThrow(/hv_vertex_ecommerce/i);
    expect(poolConstructorSpy).not.toHaveBeenCalled();

    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test";
    expect(() => getPool("local")).not.toThrow();
    expect(poolConstructorSpy).toHaveBeenCalledTimes(1);
  });

  it("5. rejects missing or false RUN_LIVE_DB_TESTS when assertIsolatedLocalPostgresForDbTests is called", () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test";

    delete process.env["RUN_LIVE_DB_TESTS"];
    expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow(/RUN_LIVE_DB_TESTS=true/i);

    process.env["RUN_LIVE_DB_TESTS"] = "false";
    expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow(/RUN_LIVE_DB_TESTS=true/i);
  });

  it("6. enforces DATABASE_URL fallback validation when LOCAL_DATABASE_URL is unset", () => {
    process.env["DATABASE_URL"] = "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_prod";
    expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow(/protected\/non-test/i);

    process.env["DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test";
    expect(() => assertIsolatedLocalPostgresForDbTests()).not.toThrow();
  });

  it("7-8. gives LOCAL_DATABASE_URL precedence over conflicting PGDATABASE and PGHOST", () => {
    process.env["PGHOST"] = "remote.example.com";
    process.env["PGDATABASE"] = "hv_vertex_ecommerce";
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test";

    expect(() => assertIsolatedLocalPostgresForDbTests()).not.toThrow();

    delete process.env["LOCAL_DATABASE_URL"];
    expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow(/non-loopback/i);
  });

  it("9. accepts IPv6 loopback [::1] for approved test database", () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@[::1]:5432/hv_vertex_admin_test_pg17";
    expect(() => assertIsolatedLocalPostgresForDbTests()).not.toThrow();
  });

  it("10. rejects percent-encoded database names and unsafe defaults", () => {
    for (const badDb of [
      "%68v_vertex_ecommerce",
      "hv_vertex_admin_test%20",
      "hv_vertex_ecommerce",
      "postgres",
      "custom_db",
      "hv_vertex_admin_test_prod",
      "hv_vertex_admin_test_staging",
      "HV_VERTEX_ADMIN_TEST",
    ]) {
      process.env["LOCAL_DATABASE_URL"] = `postgresql://postgres:postgres@127.0.0.1:5432/${badDb}`;
      expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow();
    }
  });

  it("11. rejects unsupported protocols and missing database names", async () => {
    for (const badUrl of [
      "http://127.0.0.1:5432/hv_vertex_admin_test",
      "mysql://127.0.0.1:5432/hv_vertex_admin_test",
      "postgresql://postgres:postgres@127.0.0.1:5432",
      "postgresql://postgres:postgres@127.0.0.1:5432/",
    ]) {
      process.env["LOCAL_DATABASE_URL"] = badUrl;
      expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow();
    }

    await expect(query("SELECT 1")).rejects.toThrow();
    await expect(getClient()).rejects.toThrow();
    expect(poolConstructorSpy).not.toHaveBeenCalled();
  });

  it("12. rejects unsafe URL query parameters capable of overriding connection identity", () => {
    for (const badParam of [
      "dbname=hv_vertex_ecommerce",
      "database=postgres",
      "host=evil.example.com",
      "hostaddr=10.0.0.5",
      "port=6543",
      "options=-csearch_path%3Dpublic",
      "user=other_admin",
      "password=leak",
      "service=prod",
    ]) {
      process.env["LOCAL_DATABASE_URL"] =
        `postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test?${badParam}`;
      expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow(
        /forbidden connection override query parameter/i,
      );
    }
  });

  it("13. preserves normal production/development runtime behavior when VITEST is not active", async () => {
    delete process.env["VITEST"];
    delete process.env["RUN_LIVE_DB_TESTS"];
    process.env["DATABASE_PROVIDER"] = "local";
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://hv_vertex_app@localhost:5432/hv_vertex_ecommerce";

    const cfg = getDbConfig("local");
    expect(cfg.provider).toBe("local");
    expect(cfg.database).toBe("hv_vertex_ecommerce");

    const res = await testConnection("local");
    expect(res.success).toBe(true);
    expect(poolConstructorSpy).toHaveBeenCalledTimes(1);
  });

  it("14. rejects adminQuery() on an unsafe target before any Pool construction or network activity", async () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_ecommerce";
    await expect(adminQuery("SELECT 1")).rejects.toThrow(/hv_vertex_ecommerce/i);
    expect(poolConstructorSpy).not.toHaveBeenCalled();
    expect(poolQuerySpy).not.toHaveBeenCalled();
  });

  it("15. rejects withTransaction() on an unsafe target before acquiring a client", async () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_ecommerce";
    const txCallback = vi.fn();
    await expect(withTransaction(txCallback)).rejects.toThrow(/hv_vertex_ecommerce/i);
    expect(txCallback).not.toHaveBeenCalled();
    expect(poolConstructorSpy).not.toHaveBeenCalled();
    expect(poolConnectSpy).not.toHaveBeenCalled();
  });

  it("16. does not return a previously cached local pool when local config subsequently becomes unsafe", () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test";
    const cachedPool = getPool("local");
    expect(cachedPool).toBeDefined();
    expect(poolConstructorSpy).toHaveBeenCalledTimes(1);

    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_ecommerce";
    expect(() => getPool("local")).toThrow(/hv_vertex_ecommerce/i);
    expect(poolConstructorSpy).toHaveBeenCalledTimes(1);
  });

  it("17. rejects duplicate forbidden URL query parameters", () => {
    for (const badQuery of [
      "sslmode=disable&host=evil.example.com",
      "host=127.0.0.1&host=evil.example.com",
      "application_name=test&dbname=hv_vertex_ecommerce",
    ]) {
      process.env["LOCAL_DATABASE_URL"] =
        `postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test?${badQuery}`;
      expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow(
        /forbidden connection override query parameter/i,
      );
    }
  });

  it("18. rejects percent-encoded forbidden URL query parameter keys", () => {
    for (const encodedKeyQuery of [
      "%68ost=evil.example.com",
      "%64bname=hv_vertex_ecommerce",
      "%6fptions=-csearch_path%3Dpublic",
    ]) {
      process.env["LOCAL_DATABASE_URL"] =
        `postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_admin_test?${encodedKeyQuery}`;
      expect(() => assertIsolatedLocalPostgresForDbTests()).toThrow(
        /forbidden connection override query parameter/i,
      );
    }
  });

  it("19. rejects testConnection('local') on unsafe local configuration before pool or network activity", async () => {
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://postgres:postgres@127.0.0.1:5432/hv_vertex_ecommerce";
    await expect(testConnection("local")).rejects.toThrow(/hv_vertex_ecommerce/i);
    expect(poolConstructorSpy).not.toHaveBeenCalled();
    expect(poolQuerySpy).not.toHaveBeenCalled();
  });
});
