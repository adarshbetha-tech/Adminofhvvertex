// HV VERTEX Database Connection Test Script — Supports Local PostgreSQL and Supabase
import { createConnection } from "node:net";
import pg from "pg";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  resolveSupabaseSslConfig,
  resolveLocalSslConfig,
  stripSslQueryParamsFromUrl,
} from "../src/server/db/tlsHelper.mjs";

const { Pool } = pg;

function loadEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    if (typeof process.loadEnvFile === "function") {
      process.loadEnvFile(envPath);
    } else {
      const content = fs.readFileSync(envPath, "utf-8");
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith("#") && trimmed.includes("=")) {
          const idx = trimmed.indexOf("=");
          const key = trimmed.slice(0, idx).trim();
          const val = trimmed
            .slice(idx + 1)
            .trim()
            .replace(/^["']|["']$/g, "");
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    }
  }
}

loadEnv();

// Parse CLI flags: --provider=local | --provider=supabase | --provider=all
function getTargetProviders() {
  const args = process.argv.slice(2);
  let providerArg = null;
  for (const arg of args) {
    if (arg.startsWith("--provider=")) {
      providerArg = arg.split("=")[1].trim().toLowerCase();
    }
  }

  if (providerArg === "all") return ["local", "supabase"];
  if (providerArg === "supabase") return ["supabase"];
  if (providerArg === "local") return ["local"];

  const envProvider = (process.env.DATABASE_PROVIDER || "local").trim().toLowerCase();
  return [envProvider === "supabase" ? "supabase" : "local"];
}

function resolveConfig(provider) {
  if (provider === "supabase") {
    const supabaseUrl = (process.env.SUPABASE_DATABASE_URL || "").trim();
    if (!supabaseUrl) {
      return {
        provider: "supabase",
        configured: false,
        error: "SUPABASE_DATABASE_URL is not configured in .env.",
      };
    }

    try {
      const parsed = new URL(supabaseUrl);
      const ssl = resolveSupabaseSslConfig(supabaseUrl, parsed.hostname);
      return {
        provider: "supabase",
        configured: true,
        connectionString: stripSslQueryParamsFromUrl(supabaseUrl),
        host: parsed.hostname,
        port: parsed.port ? parseInt(parsed.port, 10) : 5432,
        database: parsed.pathname ? parsed.pathname.replace(/^\//, "") : "postgres",
        user: parsed.username ? decodeURIComponent(parsed.username) : "postgres",
        hasPassword: Boolean(parsed.password),
        ssl,
        isPooler:
          parsed.port === "6543" ||
          parsed.searchParams.has("pgbouncer") ||
          parsed.hostname.includes("pooler"),
      };
    } catch (err) {
      return {
        provider: "supabase",
        configured: false,
        tlsError: String(err.message || "").includes("[Database TLS Error]"),
        error: err.message,
      };
    }
  }

  // Local provider
  const localUrl = (process.env.LOCAL_DATABASE_URL || process.env.DATABASE_URL || "").trim();
  let host = process.env.PGHOST || "localhost";
  let port = parseInt(process.env.PGPORT || "5432", 10);
  let database = process.env.PGDATABASE || "hv_vertex_ecommerce";
  let user = process.env.PGUSER || "hv_vertex_app";
  let password = process.env.PGPASSWORD || undefined;
  let connectionString = undefined;

  if (localUrl && !localUrl.includes("supabase")) {
    connectionString = localUrl;
    try {
      const parsed = new URL(localUrl);
      host = parsed.hostname || host;
      port = parsed.port ? parseInt(parsed.port, 10) : port;
      database = parsed.pathname ? parsed.pathname.replace(/^\//, "") : database;
      user = parsed.username ? decodeURIComponent(parsed.username) : user;
      password = parsed.password ? decodeURIComponent(parsed.password) : password;
    } catch {
      // Use defaults
    }
  } else {
    connectionString = password
      ? `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`
      : `postgresql://${encodeURIComponent(user)}@${host}:${port}/${database}`;
  }

  const ssl = resolveLocalSslConfig(connectionString, host);

  return {
    provider: "local",
    configured: true,
    connectionString,
    host,
    port,
    database,
    user,
    hasPassword: Boolean(password),
    ssl,
    isPooler: false,
  };
}

async function testSingleProvider(provider) {
  console.log("==================================================");
  console.log(`HV VERTEX DATABASE DIAGNOSTIC [PROVIDER: ${provider.toUpperCase()}]`);
  console.log("==================================================");

  const cfg = resolveConfig(provider);
  if (!cfg.configured) {
    console.log(`Status:   NOT CONFIGURED`);
    console.log(`Details:  ${cfg.error}`);
    console.log("Tip:      To test Supabase, obtain your connection string from");
    console.log("          Supabase Project Settings > Database > Connection String,");
    console.log("          and set SUPABASE_DATABASE_URL in your .env file.");
    console.log("==================================================\n");
    return { provider, success: false, configured: false, error: cfg.error };
  }

  console.log(`Host:     ${cfg.host}`);
  console.log(`Port:     ${cfg.port}`);
  console.log(`Database: ${cfg.database}`);
  console.log(`User:     ${cfg.user}`);
  console.log(
    `Password: ${cfg.hasPassword ? "[Configured - Protected]" : "[Not provided in connection URL]"}`,
  );
  console.log(
    `SSL:      ${cfg.ssl ? "Enabled (Required for Cloud/Supabase)" : "Disabled (Standard for Local)"}`,
  );
  if (cfg.isPooler) {
    console.log(`Mode:     Supabase Connection Pooler (PgBouncer/Supavisor IPv4)`);
  }
  console.log("--------------------------------------------------");

  // TCP check (only for local or non-pooler)
  console.log(`[1/3] Testing TCP connectivity to ${cfg.host}:${cfg.port}...`);
  const tcpPassed = await new Promise((resolve) => {
    const socket = createConnection({ host: cfg.host, port: cfg.port });
    socket.setTimeout(4000);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => {
      resolve(false);
    });
  });

  if (tcpPassed) {
    console.log(`[1/3] TCP connectivity check PASSED.`);
  } else {
    console.log(
      `[1/3] TCP check skipped/timed out (Cloud host may block raw TCP probes; proceeding to SQL pool test)...`,
    );
  }

  // Pool connection and SQL query
  console.log(`[2/3] Connecting to PostgreSQL database "${cfg.database}"...`);
  const poolConfig = {
    connectionString: cfg.connectionString,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 5000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  };
  if (cfg.ssl) {
    poolConfig.ssl = cfg.ssl;
  }

  const pool = new Pool(poolConfig);
  pool.on("error", (err) => {
    // Gracefully handle pool idle resets
  });
  const startTime = Date.now();

  try {
    const res = await pool.query(`
      SELECT 
        version() AS server_version,
        current_database() AS current_database,
        current_user AS current_user,
        NOW()::text AS server_time;
    `);

    const latency = Date.now() - startTime;
    const row = res.rows[0];

    console.log(`[2/3] Database authentication & query PASSED! (${latency}ms round-trip)`);
    console.log(`      Version:     ${row.server_version}`);
    console.log(`      Database:    ${row.current_database}`);
    console.log(`      User:        ${row.current_user}`);
    console.log(`      Server Time: ${row.server_time}`);

    // Step 3: Check tables and migrations
    console.log(`[3/3] Inspecting schema in database "${cfg.database}"...`);
    const tablesRes = await pool.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      ORDER BY table_name;
    `);
    const tables = tablesRes.rows.map((r) => r.table_name);
    console.log(`      Found ${tables.length} tables in public schema.`);
    if (tables.length > 0) {
      console.log(`      Tables: ${tables.join(", ")}`);
    } else {
      console.log(
        `      (No tables found yet. Run migrations to initialize schema: npm run db:migrate -- --provider=${provider})`,
      );
    }

    let appliedMigrations = 0;
    try {
      const migRes = await pool.query("SELECT count(*) FROM schema_migrations;");
      appliedMigrations = parseInt(migRes.rows[0].count, 10);
      console.log(`      Applied migrations: ${appliedMigrations}`);
    } catch {
      console.log(`      schema_migrations table not yet initialized.`);
    }

    await pool.end();

    console.log("==================================================");
    console.log(`VERIFICATION RESULT: SUCCESS (${provider.toUpperCase()})`);
    console.log("==================================================\n");
    return {
      provider,
      success: true,
      configured: true,
      latency,
      tablesCount: tables.length,
      migrationsCount: appliedMigrations,
    };
  } catch (err) {
    await pool.end().catch(() => {});
    console.error(`[2/3] Connection FAILED: ${err.message}`);
    console.log("==================================================");
    console.log(`VERIFICATION RESULT: FAILED (${provider.toUpperCase()})`);
    console.log("==================================================\n");
    return { provider, success: false, configured: true, error: err.message };
  }
}

async function main() {
  const providers = getTargetProviders();
  const results = [];

  for (const provider of providers) {
    const res = await testSingleProvider(provider);
    results.push(res);
  }

  const failedConfigured = results.filter((r) => (r.configured || r.tlsError) && !r.success);
  if (failedConfigured.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Diagnostic execution error:", err);
  process.exit(1);
});
