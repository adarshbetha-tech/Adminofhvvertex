#!/usr/bin/env node
/**
 * scripts/set-test-prices.mjs
 *
 * Modes:
 *   --dry-run   (default) Print counts and a SKU/current price/new price table. No DB writes.
 *   --apply     Backup prices to price_backup_<timestamp>, then set all to 1.00 in one transaction.
 *               Refuses if NODE_ENV=production or CASHFREE_ENV=production.
 *   --restore <backup_table>  Restore from a named backup table.
 *
 * NEVER modifies mrp or pack_price columns.
 * NEVER modifies historical orders (orders, order_items tables untouched).
 * NEVER runs --apply automatically; must be invoked explicitly.
 */

import pg from "pg";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env using the built-in Node 20.12+ loader (no dotenv dependency needed)
try {
  process.loadEnvFile(path.join(__dirname, "../.env"));
} catch {
  // .env may not exist in CI or production — environment variables already set
}

const args = process.argv.slice(2);
const mode = args.includes("--apply")
  ? "apply"
  : args.includes("--restore")
    ? "restore"
    : "dry-run";
const restoreTableArg =
  mode === "restore" ? args[args.indexOf("--restore") + 1] : null;

// ── Safety check for --apply ─────────────────────────────────────────────────
if (mode === "apply") {
  const nodeEnv = process.env.NODE_ENV ?? "(unset)";
  const cashfreeEnv = process.env.CASHFREE_ENV ?? "(unset)";
  if (nodeEnv === "production" || cashfreeEnv === "production") {
    console.error("ERROR: Refusing to run --apply in a production environment.");
    console.error(`  NODE_ENV     = ${nodeEnv}`);
    console.error(`  CASHFREE_ENV = ${cashfreeEnv}`);
    process.exit(1);
  }
}

if (!process.env.DATABASE_URL) {
  console.error("ERROR: DATABASE_URL is not set. Add it to your .env file.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ── Helpers ──────────────────────────────────────────────────────────────────
function sep(ch = "─", len = 72) {
  return ch.repeat(len);
}

function tableRow(...cols) {
  return "  " + cols.map((c) => String(c ?? "").padEnd(32)).join(" │ ");
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const client = await pool.connect();
  try {
    // ── DRY-RUN ──────────────────────────────────────────────────────────────
    if (mode === "dry-run") {
      const pCount = await client.query(
        "SELECT COUNT(*)::int AS not_one FROM products WHERE price <> 1;"
      );
      const vCount = await client.query(
        "SELECT COUNT(*)::int AS not_one FROM product_variants WHERE price <> 1;"
      );

      console.log("\n" + sep("═"));
      console.log("  DRY-RUN: set-test-prices.mjs (no writes performed)");
      console.log(sep("═"));
      console.log(
        `  products        with price ≠ ₹1.00 : ${pCount.rows[0].not_one}`
      );
      console.log(
        `  product_variants with price ≠ ₹1.00 : ${vCount.rows[0].not_one}`
      );
      console.log(sep());

      // List products not at 1.00
      const pRows = await client.query(`
        SELECT id, slug, name, price::text AS price, mrp::text AS mrp, status
        FROM products
        WHERE price <> 1
        ORDER BY status, slug;
      `);

      if (pRows.rows.length > 0) {
        console.log("\n  Products with price ≠ ₹1.00:");
        console.log(
          "  " +
            ["Slug".padEnd(42), "Status".padEnd(12), "Current Price".padEnd(14), "New Price"].join(" │ ")
        );
        console.log("  " + sep("-", 68));
        for (const r of pRows.rows) {
          console.log(
            "  " +
              [
                String(r.slug).padEnd(42),
                String(r.status).padEnd(12),
                String(r.price).padEnd(14),
                "1.00",
              ].join(" │ ")
          );
        }
      } else {
        console.log("\n  ✓ All product prices are already ₹1.00.");
      }

      // List variants not at 1.00
      const vRows = await client.query(`
        SELECT pv.sku, pv.name, pv.price::text AS price, pv.mrp::text AS mrp,
               p.slug AS product_slug, p.status
        FROM product_variants pv
        LEFT JOIN products p ON p.id = pv.product_id
        WHERE pv.price <> 1
        ORDER BY p.slug, pv.sku;
      `);

      if (vRows.rows.length > 0) {
        console.log("\n  Variants with price ≠ ₹1.00:");
        console.log(
          "  " +
            ["SKU".padEnd(28), "Product Slug".padEnd(32), "Status".padEnd(12), "Current Price".padEnd(14), "New Price"].join(" │ ")
        );
        console.log("  " + sep("-", 86));
        for (const r of vRows.rows) {
          console.log(
            "  " +
              [
                String(r.sku).padEnd(28),
                String(r.product_slug ?? "").padEnd(32),
                String(r.status ?? "").padEnd(12),
                String(r.price).padEnd(14),
                "1.00",
              ].join(" │ ")
          );
        }
      } else {
        console.log("\n  ✓ All variant prices are already ₹1.00.");
      }

      console.log("\n" + sep("═"));
      console.log(
        "  mrp and pack_price columns are NOT listed — they are never modified."
      );
      console.log(
        "  To apply changes: node scripts/set-test-prices.mjs --apply"
      );
      console.log(
        "  Requires NODE_ENV and CASHFREE_ENV to be non-production."
      );
      console.log(sep("═") + "\n");

    // ── APPLY ─────────────────────────────────────────────────────────────────
    } else if (mode === "apply") {
      const ts = new Date()
        .toISOString()
        .replace(/[^0-9]/g, "")
        .slice(0, 14);
      const backupTable = `price_backup_${ts}`;

      await client.query("BEGIN");
      try {
        console.log("\n" + sep("═"));
        console.log("  APPLY: set-test-prices.mjs");
        console.log(sep("═"));

        // ── Create backup ────────────────────────────────────────────────────
        await client.query(`
          CREATE TABLE ${backupTable} AS
          SELECT
            'product'::text        AS record_type,
            p.id,
            p.slug,
            p.name,
            p.price,
            p.mrp,
            NULL::numeric          AS pack_price,
            NULL::varchar          AS sku,
            p.status,
            NOW()                  AS backed_up_at
          FROM products p
          UNION ALL
          SELECT
            'variant'::text,
            pv.id,
            p.slug,
            pv.name,
            pv.price,
            pv.mrp,
            pv.pack_price,
            pv.sku,
            p.status,
            NOW()
          FROM product_variants pv
          LEFT JOIN products p ON p.id = pv.product_id;
        `);
        console.log(`  ✓ Backup table created: ${backupTable}`);

        // ── Update products ──────────────────────────────────────────────────
        const pRes = await client.query(`
          UPDATE products
          SET price = 1.00
          WHERE price <> 1
          RETURNING id, slug;
        `);
        console.log(`  ✓ Updated ${pRes.rowCount} product row(s).`);

        // ── Update variants ──────────────────────────────────────────────────
        const vRes = await client.query(`
          UPDATE product_variants
          SET price = 1.00
          WHERE price <> 1
          RETURNING id, sku;
        `);
        console.log(`  ✓ Updated ${vRes.rowCount} variant row(s).`);

        await client.query("COMMIT");
        console.log("  ✓ Transaction committed successfully.");
        console.log(
          "  mrp and pack_price columns are UNCHANGED — historical orders untouched."
        );
        console.log(`\n  To restore: node scripts/set-test-prices.mjs --restore ${backupTable}`);
        console.log(sep("═") + "\n");
      } catch (err) {
        await client.query("ROLLBACK");
        console.error("  ✗ Transaction rolled back due to error:", err.message);
        throw err;
      }

    // ── RESTORE ───────────────────────────────────────────────────────────────
    } else if (mode === "restore") {
      if (!restoreTableArg) {
        console.error(
          "ERROR: --restore requires a backup table name argument.\n" +
            "  Usage: node scripts/set-test-prices.mjs --restore price_backup_<timestamp>"
        );
        process.exit(1);
      }

      // Validate table exists (safe against SQL injection via to_regclass)
      const tableCheck = await client.query(
        "SELECT to_regclass($1::text) AS tbl;",
        [restoreTableArg]
      );
      if (!tableCheck.rows[0]?.tbl) {
        console.error(
          `ERROR: Backup table '${restoreTableArg}' does not exist in the database.`
        );
        process.exit(1);
      }

      await client.query("BEGIN");
      try {
        console.log("\n" + sep("═"));
        console.log(`  RESTORE from ${restoreTableArg}`);
        console.log(sep("═"));

        const pRes = await client.query(`
          UPDATE products p
          SET price = b.price
          FROM ${restoreTableArg} b
          WHERE b.record_type = 'product'
            AND b.id = p.id;
        `);

        const vRes = await client.query(`
          UPDATE product_variants pv
          SET price = b.price
          FROM ${restoreTableArg} b
          WHERE b.record_type = 'variant'
            AND b.id = pv.id;
        `);

        await client.query("COMMIT");
        console.log(
          `  ✓ Restored ${pRes.rowCount} product(s) and ${vRes.rowCount} variant(s) from ${restoreTableArg}.`
        );
        console.log(
          "  mrp and pack_price columns are UNCHANGED."
        );
        console.log(sep("═") + "\n");
      } catch (err) {
        await client.query("ROLLBACK");
        console.error("  ✗ Restore transaction rolled back:", err.message);
        throw err;
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("\nFatal error:", err.message);
  process.exit(1);
});
