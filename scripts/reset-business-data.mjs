#!/usr/bin/env node
/**
 * scripts/reset-business-data.mjs
 *
 * Reversible reset script for clearing transactional/business test data while
 * preserving catalog (categories, products, product_variants, product images,
 * inventory.quantity_available), schema_migrations, store_settings, coupons
 * (with times_used reset to 0), and the single admin user matching ADMIN_EMAIL.
 *
 * Modes:
 *   --dry-run               (default) Inspect tables and print DELETE/KEEP counts only.
 *   --apply --i-understand  Requires RESET_CONFIRM=YES-DELETE-ALL-TEST-DATA env var.
 *                           Backs up every affected table to reset_backup_<timestamp>_<table>,
 *                           then deletes/resets in one FK-safe transaction.
 *   --restore <timestamp>   Restores data from reset_backup_<timestamp>_<table> tables.
 *
 * NEVER prints secrets, connection strings, or personal data.
 * NEVER modifies .env or product catalog prices/stock available counts.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createSupabasePoolOptions, resolveLocalSslConfig } from "../src/server/db/tlsHelper.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env silently without overriding already-set host env vars
const envPath = path.resolve(__dirname, "../.env");
try {
  if (typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  } else if (fs.existsSync(envPath)) {
    for (const rawLine of fs.readFileSync(envPath, "utf-8").split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const eqIdx = trimmed.indexOf("=");
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed
        .slice(eqIdx + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
} catch {
  // .env may not exist in hosted environments
}

const args = process.argv.slice(2);
const hasApply = args.includes("--apply");
const hasRestore = args.includes("--restore");
const hasUnderstand = args.includes("--i-understand");
const hasNonInteractiveYes = args.includes("--yes");
const mode = hasApply ? "apply" : hasRestore ? "restore" : "dry-run";
const restoreTimestamp = hasRestore ? args[args.indexOf("--restore") + 1] : "";

if (hasApply && hasRestore) {
  console.error("ERROR: Choose only one mode: --dry-run, --apply, or --restore <timestamp>.");
  process.exit(1);
}

const provider = (process.env.DATABASE_PROVIDER || "local").toLowerCase().trim();
const connectionString =
  provider === "supabase"
    ? process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL || ""
    : process.env.LOCAL_DATABASE_URL || process.env.DATABASE_URL || "";

if (!connectionString) {
  console.error(
    "ERROR: Database connection string is not configured (SUPABASE_DATABASE_URL / DATABASE_URL).",
  );
  process.exit(1);
}

function parseUrlSafe(raw) {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function maskHost(hostname) {
  if (!hostname) return "(unknown)";
  if (hostname.length <= 8) return "***";
  return `${hostname.slice(0, 4)}***${hostname.slice(-6)}`;
}

const targetUrl = parseUrlSafe(connectionString);
if (!targetUrl) {
  console.error("ERROR: Resolved database URL could not be parsed.");
  process.exit(1);
}

const targetHost = targetUrl.hostname;
const targetDb = targetUrl.pathname.replace(/^\//, "") || "postgres";
const targetMaskedHost = maskHost(targetHost);
const adminEmail = (process.env.ADMIN_EMAIL || "hr@hvvertex.in").trim().toLowerCase();

// Table classifications (FK-safe delete order = RESET_DELETE_ORDER)
const KEEP_TABLES = new Set([
  "categories",
  "products",
  "product_variants",
  "schema_migrations",
  "store_settings",
]);

// Children deleted before parents; partial tables (`sessions`, `users`, `coupons`, `inventory`) handled explicitly
const RESET_DELETE_ORDER = [
  "claim_evidence",
  "replacements",
  "cancellation_requests",
  "damage_claims",
  "shipments",
  "refunds",
  "coupon_redemptions",
  "coupon_usages",
  "payments",
  "order_items",
  "quotation_history",
  "quote_requests",
  "orders",
  "cart_items",
  "carts",
  "contact_messages",
  "newsletter_subscribers",
  "product_reviews",
  "stock_movements",
  "audit_logs",
  "otp_challenges",
  "sessions",
  "addresses",
  "users",
];

// Order for restoring rows safely after users/coupons/inventory are restored
const RESTORE_INSERT_ORDER = [
  "addresses",
  "sessions",
  "otp_challenges",
  "audit_logs",
  "stock_movements",
  "product_reviews",
  "newsletter_subscribers",
  "contact_messages",
  "carts",
  "cart_items",
  "orders",
  "quote_requests",
  "quotation_history",
  "order_items",
  "payments",
  "coupon_usages",
  "coupon_redemptions",
  "refunds",
  "shipments",
  "damage_claims",
  "cancellation_requests",
  "replacements",
  "claim_evidence",
];

const BACKUP_TABLES = [...RESET_DELETE_ORDER, "coupons", "inventory"];

function makeTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return (
    String(d.getUTCFullYear()) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds())
  );
}

function askConfirmation(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(promptText, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function padCol(v, width) {
  return String(v).padEnd(width);
}

async function computeTablePlan(client, existingSet) {
  const rows = [];

  for (const table of KEEP_TABLES) {
    if (!existingSet.has(table)) continue;
    const { rows: c } = await client.query(`SELECT COUNT(*)::int AS cnt FROM "${table}";`);
    rows.push({
      table,
      action: "KEEP",
      toDeleteOrReset: 0,
      toKeep: c[0].cnt,
    });
  }

  // Partial update tables
  if (existingSet.has("inventory")) {
    const { rows: c } = await client.query(
      `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE quantity_reserved > 0)::int AS res_cnt FROM "inventory";`,
    );
    rows.push({
      table: "inventory (reserved->0)",
      action: "PARTIAL_RESET",
      toDeleteOrReset: c[0].res_cnt,
      toKeep: c[0].total,
    });
  }

  if (existingSet.has("coupons")) {
    const { rows: c } = await client.query(
      `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE times_used > 0)::int AS used_cnt FROM "coupons";`,
    );
    rows.push({
      table: "coupons (times_used->0)",
      action: "PARTIAL_RESET",
      toDeleteOrReset: c[0].used_cnt,
      toKeep: c[0].total,
    });
  }

  for (const table of RESET_DELETE_ORDER) {
    if (!existingSet.has(table)) continue;
    if (table === "users") {
      const { rows: c } = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE UPPER(role) <> 'ADMIN' OR LOWER(email) <> $1)::int AS del_cnt,
           COUNT(*) FILTER (WHERE UPPER(role) = 'ADMIN' AND LOWER(email) = $1)::int AS keep_cnt
         FROM "users";`,
        [adminEmail],
      );
      rows.push({
        table,
        action: "PARTIAL_DELETE",
        toDeleteOrReset: c[0].del_cnt,
        toKeep: c[0].keep_cnt,
      });
    } else if (table === "sessions") {
      const { rows: c } = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE user_id IS NULL OR user_id NOT IN (SELECT id FROM "users" WHERE UPPER(role) = 'ADMIN' AND LOWER(email) = $1))::int AS del_cnt,
           COUNT(*) FILTER (WHERE user_id IN (SELECT id FROM "users" WHERE UPPER(role) = 'ADMIN' AND LOWER(email) = $1))::int AS keep_cnt
         FROM "sessions";`,
        [adminEmail],
      );
      rows.push({
        table,
        action: "PARTIAL_DELETE",
        toDeleteOrReset: c[0].del_cnt,
        toKeep: c[0].keep_cnt,
      });
    } else {
      const { rows: c } = await client.query(`SELECT COUNT(*)::int AS cnt FROM "${table}";`);
      rows.push({
        table,
        action: "DELETE",
        toDeleteOrReset: c[0].cnt,
        toKeep: 0,
      });
    }
  }

  return rows;
}

async function run() {
  if (mode === "apply") {
    if (!hasUnderstand || process.env.RESET_CONFIRM !== "YES-DELETE-ALL-TEST-DATA") {
      console.error(
        "REFUSED: --apply requires BOTH the --i-understand flag AND env RESET_CONFIRM=YES-DELETE-ALL-TEST-DATA.",
      );
      process.exit(1);
    }

    if (
      String(process.env.NODE_ENV || "")
        .trim()
        .toLowerCase() === "production"
    ) {
      console.error("REFUSED: reset-business-data.mjs cannot run with NODE_ENV=production.");
      process.exit(1);
    }

    const confirmHostArg =
      process.argv.find((a) => a.startsWith("--confirm-host="))?.slice("--confirm-host=".length) ??
      "";
    if (
      !confirmHostArg ||
      confirmHostArg.trim().toLowerCase() !== String(targetHost).toLowerCase()
    ) {
      console.error(
        `REFUSED: --apply requires exact --confirm-host=${targetHost} matching the target database host.`,
      );
      process.exit(1);
    }

    const expectedRaw = process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL || "";
    const expectedParsed = parseUrlSafe(expectedRaw);
    if (!expectedParsed || targetHost !== expectedParsed.hostname) {
      console.error(
        `REFUSED: Target database host (${targetMaskedHost}, db=${targetDb}) does not match SUPABASE_DATABASE_URL / DATABASE_URL host.`,
      );
      process.exit(1);
    }

    console.log(`\nTarget Database : provider=${provider} host=${targetMaskedHost} db=${targetDb}`);
    console.log(`Preserved Admin : ADMIN_EMAIL (${adminEmail ? "configured" : "default"})`);

    if (process.stdin.isTTY && !hasNonInteractiveYes) {
      const answer = await askConfirmation(
        "Type RESET to back up and delete all business/test data (catalog preserved): ",
      );
      if (answer !== "RESET") {
        console.log("Aborted by operator. No database changes made.");
        process.exit(1);
      }
    } else if (!hasNonInteractiveYes) {
      console.error(
        "REFUSED: Non-interactive stdin without --yes confirmation after inspecting masked target.",
      );
      process.exit(1);
    }
  }

  if (mode === "restore") {
    if (!restoreTimestamp || !/^\d{14}$/.test(restoreTimestamp)) {
      console.error("ERROR: --restore requires a 14-digit UTC timestamp (e.g. 20261203125000).");
      process.exit(1);
    }
    if (
      String(process.env["NODE_ENV"] || "")
        .trim()
        .toLowerCase() === "production"
    ) {
      console.error("REFUSED: --restore cannot run when NODE_ENV=production.");
      process.exit(1);
    }
    const confirmedHostArg = process.argv.find((a) => a.startsWith("--confirm-host="));
    const confirmedHost = confirmedHostArg
      ? confirmedHostArg.slice("--confirm-host=".length).trim()
      : "";
    if (!confirmedHost || confirmedHost.toLowerCase() !== String(targetHost || "").toLowerCase()) {
      console.error("REFUSED: --restore requires --confirm-host=<exact-target-host>.");
      process.exit(1);
    }
    console.log(`\nRestore Target  : provider=${provider} host=${targetMaskedHost} db=${targetDb}`);
    console.log(`Backup Stamp    : ${restoreTimestamp}`);
    if (process.stdin.isTTY) {
      const answer = await askConfirmation(
        `Type RESTORE ${restoreTimestamp} to overwrite tables from backup: `,
      );
      if (answer !== `RESTORE ${restoreTimestamp}`) {
        console.log("Aborted by operator. No database changes made.");
        process.exit(1);
      }
    } else if (!hasNonInteractiveYes) {
      console.error("REFUSED: Non-interactive --restore requires --yes confirmation.");
      process.exit(1);
    }
  }

  const pool = new pg.Pool(
    provider === "supabase"
      ? createSupabasePoolOptions(connectionString, { connectionTimeoutMillis: 15000 })
      : {
          connectionString,
          ssl: resolveLocalSslConfig(connectionString),
          connectionTimeoutMillis: 15000,
        },
  );

  const client = await pool.connect();
  try {
    const tblRes = await client.query(`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename NOT LIKE 'reset_backup_%'
      ORDER BY tablename;
    `);
    const existingSet = new Set(tblRes.rows.map((r) => r.tablename));

    const knownSet = new Set([...KEEP_TABLES, ...RESET_DELETE_ORDER, "coupons", "inventory"]);
    const unknownTables = [...existingSet].filter((t) => !knownSet.has(t));
    if (unknownTables.length > 0) {
      console.error(`ERROR: Unclassified database tables detected: ${unknownTables.join(", ")}`);
      console.error("Refusing to proceed until all tables are classified explicitly.");
      process.exit(1);
    }

    if (mode === "dry-run") {
      const plan = await computeTablePlan(client, existingSet);
      console.log("\nDRY-RUN: reset-business-data.mjs (no database writes performed)");
      console.log(`Target: provider=${provider} host=${targetMaskedHost} db=${targetDb}`);
      console.log("─".repeat(78));
      console.log(
        `${padCol("Table", 30)} | ${padCol("Mode", 15)} | ${padCol("Delete / Reset", 14)} | ${padCol("Kept", 10)}`,
      );
      console.log("─".repeat(78));
      for (const r of plan) {
        console.log(
          `${padCol(r.table, 30)} | ${padCol(r.action, 15)} | ${padCol(r.toDeleteOrReset, 14)} | ${padCol(r.toKeep, 10)}`,
        );
      }
      console.log("─".repeat(78));

      const seqRes = await client.query(
        `SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' AND sequencename <> 'schema_migrations_id_seq';`,
      );
      console.log(
        `Custom sequences to reset: ${seqRes.rows.length} (order/invoice numbers are app-generated; schema_migrations_id_seq kept untouched).`,
      );
      return;
    }

    if (mode === "apply") {
      // Ensure target admin account exists before resetting users
      const adminCheck = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM "users" WHERE UPPER(role) = 'ADMIN' AND LOWER(email) = $1;`,
        [adminEmail],
      );
      if (adminCheck.rows[0].cnt < 1) {
        console.error(
          "REFUSED: No ADMIN row matching ADMIN_EMAIL found in users table. Aborting to prevent lockout.",
        );
        process.exit(1);
      }

      const ts = makeTimestamp();
      await client.query("BEGIN");

      // 1. Back up every RESET and partial-reset table
      const backedUp = [];
      for (const table of BACKUP_TABLES) {
        if (!existingSet.has(table)) continue;
        const backupName = `reset_backup_${ts}_${table}`;
        await client.query(`CREATE TABLE "${backupName}" AS SELECT * FROM "${table}";`);
        await client.query(`ALTER TABLE "${backupName}" ENABLE ROW LEVEL SECURITY;`);
        await client.query(`REVOKE ALL ON TABLE "${backupName}" FROM PUBLIC, anon, authenticated;`);
        const { rows: cnt } = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM "${backupName}";`,
        );
        backedUp.push({ table, backupName, rows: cnt[0].cnt });
      }

      // 2. Delete rows in strict FK-safe order
      const results = [];
      for (const table of RESET_DELETE_ORDER) {
        if (!existingSet.has(table)) continue;
        let delRes;
        if (table === "sessions") {
          delRes = await client.query(
            `DELETE FROM "sessions" WHERE user_id IS NULL OR user_id NOT IN (SELECT id FROM "users" WHERE UPPER(role) = 'ADMIN' AND LOWER(email) = $1);`,
            [adminEmail],
          );
        } else if (table === "users") {
          delRes = await client.query(
            `DELETE FROM "users" WHERE UPPER(role) <> 'ADMIN' OR LOWER(email) <> $1;`,
            [adminEmail],
          );
        } else {
          delRes = await client.query(`DELETE FROM "${table}";`);
        }
        results.push({ table, affected: delRes.rowCount ?? 0, action: "DELETED" });
      }

      // 3. Reset coupon usage counters & inventory reserved quantities (never touch quantity_available)
      if (existingSet.has("coupons")) {
        const cRes = await client.query(
          `UPDATE "coupons" SET times_used = 0, updated_at = NOW() WHERE times_used <> 0;`,
        );
        results.push({
          table: "coupons.times_used",
          affected: cRes.rowCount ?? 0,
          action: "RESET_TO_0",
        });
      }
      if (existingSet.has("inventory")) {
        const iRes = await client.query(
          `UPDATE "inventory" SET quantity_reserved = 0, updated_at = NOW() WHERE quantity_reserved <> 0;`,
        );
        results.push({
          table: "inventory.quantity_reserved",
          affected: iRes.rowCount ?? 0,
          action: "RESET_TO_0",
        });
      }

      // 4. Reset any non-migration sequence if present (validate identifier safely)
      const seqRes = await client.query(
        `SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' AND sequencename <> 'schema_migrations_id_seq';`,
      );
      for (const s of seqRes.rows) {
        const seqName = String(s.sequencename || "");
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(seqName)) continue;
        const qualified = `"public"."${seqName}"`;
        await client.query(`SELECT setval($1::regclass, 1, false);`, [qualified]).catch(() => {});
      }

      await client.query("COMMIT");

      console.log(`\nAPPLY COMPLETE (timestamp=${ts})`);
      console.log(`Backup tables created: ${backedUp.length}`);
      for (const r of results) {
        console.log(`  ${padCol(r.table, 30)} ${padCol(r.action, 12)} ${r.affected} rows`);
      }
      console.log(
        `\nTo undo this reset, run:\n  node scripts/reset-business-data.mjs --restore ${ts}\n`,
      );
      return;
    }

    if (mode === "restore") {
      const backupRes = await client.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE $1;`,
        [`reset_backup_${restoreTimestamp}_%`],
      );
      const backupSet = new Set(backupRes.rows.map((r) => r.tablename));
      if (backupSet.size === 0) {
        console.error(`ERROR: No backup tables found for timestamp ${restoreTimestamp}.`);
        process.exit(1);
      }

      const prefix = `reset_backup_${restoreTimestamp}_`;
      const restored = [];

      await client.query("BEGIN");

      // 1. Restore users first (parent for sessions, addresses, orders, claims, etc.)
      if (backupSet.has(`${prefix}users`) && existingSet.has("users")) {
        const res = await client.query(
          `INSERT INTO "users" SELECT * FROM "${prefix}users" ON CONFLICT (id) DO NOTHING;`,
        );
        restored.push({ table: "users", rows: res.rowCount ?? 0 });
      }

      // 2. Restore coupons.times_used
      if (backupSet.has(`${prefix}coupons`) && existingSet.has("coupons")) {
        const res = await client.query(
          `UPDATE "coupons" AS c SET times_used = b.times_used, updated_at = NOW() FROM "${prefix}coupons" AS b WHERE c.id = b.id AND c.times_used <> b.times_used;`,
        );
        restored.push({ table: "coupons.times_used", rows: res.rowCount ?? 0 });
      }

      // 3. Restore inventory.quantity_reserved (never alters quantity_available)
      if (backupSet.has(`${prefix}inventory`) && existingSet.has("inventory")) {
        const res = await client.query(
          `UPDATE "inventory" AS i SET quantity_reserved = b.quantity_reserved, updated_at = NOW() FROM "${prefix}inventory" AS b WHERE i.variant_id = b.variant_id AND i.quantity_reserved <> b.quantity_reserved;`,
        );
        restored.push({ table: "inventory.quantity_reserved", rows: res.rowCount ?? 0 });
      }

      // 4. Restore deleted tables in parent -> child FK order
      for (const table of RESTORE_INSERT_ORDER) {
        const bTable = `${prefix}${table}`;
        if (!backupSet.has(bTable) || !existingSet.has(table)) continue;
        const res = await client.query(
          `INSERT INTO "${table}" SELECT * FROM "${bTable}" ON CONFLICT DO NOTHING;`,
        );
        restored.push({ table, rows: res.rowCount ?? 0 });
      }

      await client.query("COMMIT");

      console.log(`\nRESTORE COMPLETE (timestamp=${restoreTimestamp})`);
      for (const r of restored) {
        console.log(`  ${padCol(r.table, 30)} RESTORED ${r.rows} rows`);
      }
      console.log("");
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("ERROR:", err?.message || String(err));
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end().catch(() => {});
  }
}

run();
