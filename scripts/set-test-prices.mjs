#!/usr/bin/env node
/**
 * scripts/set-test-prices.mjs
 *
 * Modes:
 *   --dry-run   (default) Print counts and a SKU/current price/new price table. No DB writes.
 *   --apply     Backup prices to price_backup_<timestamp> (with default-deny RLS),
 *               then set all to 1.00 in one transaction.
 *               Requires explicit non-production NODE_ENV and CASHFREE_ENV AND --confirm-host=<host>.
 *   --restore <price_backup_YYYYMMDDHHMMSS>  Restore from a validated backup table.
 *               Requires explicit non-production NODE_ENV and CASHFREE_ENV AND --confirm-host=<host>.
 */

import pg from "pg";
import { fileURLToPath } from "url";
import path from "path";
import { createSupabasePoolOptions } from "../src/server/db/tlsHelper.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKUP_TABLE_RE = /^price_backup_\d{14}$/;

try {
  process.loadEnvFile(path.join(__dirname, "../.env"));
} catch {
  // .env may not exist in CI or production
}

export function validateBackupTableName(name) {
  if (typeof name !== "string" || !BACKUP_TABLE_RE.test(name)) {
    throw new Error(
      `Invalid backup table name '${String(name ?? "")}'. Expected format: price_backup_YYYYMMDDHHMMSS`,
    );
  }
  return `"${name}"`;
}

export function assertSafeNonProdEnv(env = process.env) {
  const nodeEnv = String(env.NODE_ENV ?? "")
    .trim()
    .toLowerCase();
  const cashfreeEnv = String(env.CASHFREE_ENV ?? "")
    .trim()
    .toLowerCase();
  const allowedNodeEnvs = new Set(["development", "test", "staging"]);
  if (!allowedNodeEnvs.has(nodeEnv) || cashfreeEnv !== "sandbox") {
    throw new Error(
      `Refusing mutating price operation. Requires explicit NODE_ENV in [development,test,staging] and CASHFREE_ENV=sandbox (got NODE_ENV='${nodeEnv || "(unset)"}', CASHFREE_ENV='${cashfreeEnv || "(unset)"}').`,
    );
  }
}

export function buildPoolOptions(connectionString) {
  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error("Invalid DATABASE_URL format.");
  }
  const host = parsed.hostname.toLowerCase();
  const isLocal = host === "127.0.0.1" || host === "localhost" || host === "::1";
  if (isLocal) {
    return { connectionString, host };
  }
  return { ...createSupabasePoolOptions(connectionString), host };
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.includes("--apply")
    ? "apply"
    : args.includes("--restore")
      ? "restore"
      : "dry-run";
  const restoreTableArg = mode === "restore" ? args[args.indexOf("--restore") + 1] : null;
  const confirmHostArg =
    args.find((a) => a.startsWith("--confirm-host="))?.slice("--confirm-host=".length) ?? "";

  if (mode === "apply" || mode === "restore") {
    assertSafeNonProdEnv(process.env);
  }

  let safeQuotedRestoreTable = null;
  if (mode === "restore") {
    safeQuotedRestoreTable = validateBackupTableName(restoreTableArg);
  }

  const connectionString = (
    process.env.DATABASE_PROVIDER === "supabase"
      ? process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL
      : process.env.LOCAL_DATABASE_URL || process.env.DATABASE_URL
  )?.trim();

  if (!connectionString) {
    console.error("ERROR: DATABASE_URL is not set.");
    process.exit(1);
  }

  const { host, ...poolOpts } = buildPoolOptions(connectionString);
  if ((mode === "apply" || mode === "restore") && confirmHostArg.toLowerCase() !== host) {
    console.error(
      `ERROR: Mutating mode '${mode}' requires --confirm-host=${host} to confirm the target database host.`,
    );
    process.exit(1);
  }

  const pool = new pg.Pool(poolOpts);
  const client = await pool.connect();
  try {
    if (mode === "dry-run") {
      const pCount = await client.query(
        "SELECT COUNT(*)::int AS not_one FROM products WHERE price <> 1;",
      );
      const vCount = await client.query(
        "SELECT COUNT(*)::int AS not_one FROM product_variants WHERE price <> 1;",
      );
      console.log(`DRY-RUN (no writes) | target host=${host}`);
      console.log(`  products        with price != 1.00 : ${pCount.rows[0].not_one}`);
      console.log(`  product_variants with price != 1.00 : ${vCount.rows[0].not_one}`);
      return;
    }

    if (mode === "apply") {
      const ts = new Date()
        .toISOString()
        .replace(/[^0-9]/g, "")
        .slice(0, 14);
      const backupTable = `price_backup_${ts}`;
      const quotedBackupTable = validateBackupTableName(backupTable);

      await client.query("BEGIN");
      try {
        await client.query(`
          CREATE TABLE public.${quotedBackupTable} AS
          SELECT
            'product'::text AS record_type, p.id, p.slug, p.name, p.price, p.mrp,
            NULL::numeric AS pack_price, NULL::varchar AS sku, p.status, NOW() AS backed_up_at
          FROM products p
          UNION ALL
          SELECT
            'variant'::text, pv.id, p.slug, pv.name, pv.price, pv.mrp,
            pv.pack_price, pv.sku, p.status, NOW()
          FROM product_variants pv
          LEFT JOIN products p ON p.id = pv.product_id;
        `);
        await client.query(`ALTER TABLE public.${quotedBackupTable} ENABLE ROW LEVEL SECURITY;`);
        await client.query(`
          DO $$
          BEGIN
            REVOKE ALL ON TABLE public.${quotedBackupTable} FROM PUBLIC;
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
              REVOKE ALL ON TABLE public.${quotedBackupTable} FROM anon;
            END IF;
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
              REVOKE ALL ON TABLE public.${quotedBackupTable} FROM authenticated;
            END IF;
          END $$;
        `);

        const pRes = await client.query(
          "UPDATE products SET price = 1.00 WHERE price <> 1 RETURNING id;",
        );
        const vRes = await client.query(
          "UPDATE product_variants SET price = 1.00 WHERE price <> 1 RETURNING id;",
        );
        await client.query("COMMIT");
        console.log(
          `Applied test pricing. Backup=${backupTable}, products=${pRes.rowCount}, variants=${vRes.rowCount}`,
        );
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
      return;
    }

    if (mode === "restore") {
      const tableCheck = await client.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1;",
        [restoreTableArg],
      );
      if (tableCheck.rowCount === 0) {
        console.error(`ERROR: Backup table 'public.${restoreTableArg}' does not exist.`);
        process.exit(1);
      }

      await client.query("BEGIN");
      try {
        const pRes = await client.query(`
          UPDATE products p
          SET price = b.price
          FROM public.${safeQuotedRestoreTable} b
          WHERE b.record_type = 'product' AND b.id = p.id;
        `);
        const vRes = await client.query(`
          UPDATE product_variants pv
          SET price = b.price
          FROM public.${safeQuotedRestoreTable} b
          WHERE b.record_type = 'variant' AND b.id = pv.id;
        `);
        await client.query("COMMIT");
        console.log(
          `Restored products=${pRes.rowCount}, variants=${vRes.rowCount} from public.${restoreTableArg}.`,
        );
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main().catch((err) => {
    console.error("Fatal error:", err.message);
    process.exit(1);
  });
}
