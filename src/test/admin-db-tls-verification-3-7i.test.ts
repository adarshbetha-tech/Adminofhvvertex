import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { getDbConfig, createPoolConfig, parseAndValidatePemCa } from "../server/db/config";
import { createSupabasePoolOptions } from "../server/db/tlsHelper.mjs";
import { getPool, switchPoolToIp, testConnection, closePool } from "../server/db";

function derLen(len: number): Buffer {
  if (len < 128) return Buffer.from([len]);
  const bytes: number[] = [];
  let v = len;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
}

function intBuf(buf: Buffer): Buffer {
  const prefixed = buf[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf;
  return tlv(0x02, prefixed);
}

function oid(bytes: number[]): Buffer {
  return tlv(0x06, Buffer.from(bytes));
}

function utcTime(d: Date): Buffer {
  const p = (n: number) => String(n).padStart(2, "0");
  const str =
    String(d.getUTCFullYear()).slice(-2) +
    p(d.getUTCMonth() + 1) +
    p(d.getUTCDate()) +
    p(d.getUTCHours()) +
    p(d.getUTCMinutes()) +
    p(d.getUTCSeconds()) +
    "Z";
  return tlv(0x17, Buffer.from(str, "ascii"));
}

function rdnCN(name: string): Buffer {
  return tlv(
    0x30,
    tlv(0x31, tlv(0x30, oid([0x55, 0x04, 0x03]), tlv(0x0c, Buffer.from(name, "utf8")))),
  );
}

const OID_ECDSA_SHA256 = oid([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]);

function createX509Pem(opts: {
  cn: string;
  issuerCn: string;
  pubKey: crypto.KeyObject;
  signerKey: crypto.KeyObject;
  isCa: boolean;
  sanDns?: string;
  notBefore: Date;
  notAfter: Date;
}): string {
  const spki = opts.pubKey.export({ type: "spki", format: "der" }) as Buffer;
  const exts: Buffer[] = [];
  if (opts.isCa) {
    exts.push(
      tlv(
        0x30,
        oid([0x55, 0x1d, 0x13]),
        Buffer.from([0x01, 0x01, 0xff]),
        tlv(0x04, tlv(0x30, Buffer.from([0x01, 0x01, 0xff]))),
      ),
    );
  } else if (opts.sanDns) {
    exts.push(
      tlv(
        0x30,
        oid([0x55, 0x1d, 0x11]),
        tlv(0x04, tlv(0x30, tlv(0x82, Buffer.from(opts.sanDns, "ascii")))),
      ),
    );
  }

  const tbs = tlv(
    0x30,
    tlv(0xa0, intBuf(Buffer.from([2]))),
    intBuf(crypto.randomBytes(8)),
    tlv(0x30, OID_ECDSA_SHA256),
    rdnCN(opts.issuerCn),
    tlv(0x30, utcTime(opts.notBefore), utcTime(opts.notAfter)),
    rdnCN(opts.cn),
    spki,
    tlv(0xa3, tlv(0x30, ...exts)),
  );
  const sig = crypto.sign("sha256", tbs, opts.signerKey);
  const der = tlv(
    0x30,
    tbs,
    tlv(0x30, OID_ECDSA_SHA256),
    tlv(0x03, Buffer.concat([Buffer.from([0]), sig])),
  );
  const b64 = der
    .toString("base64")
    .match(/.{1,64}/g)!
    .join("\n");
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----`;
}

function generateTestPki(sanHost = "*.pooler.supabase.com") {
  const caKeys = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const srvKeys = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const now = Date.now();
  const caPem = createX509Pem({
    cn: "Admin Test Supabase Root CA",
    issuerCn: "Admin Test Supabase Root CA",
    pubKey: caKeys.publicKey,
    signerKey: caKeys.privateKey,
    isCa: true,
    notBefore: new Date(now - 60_000),
    notAfter: new Date(now + 3_600_000),
  });
  const srvPem = createX509Pem({
    cn: sanHost,
    issuerCn: "Admin Test Supabase Root CA",
    pubKey: srvKeys.publicKey,
    signerKey: caKeys.privateKey,
    isCa: false,
    sanDns: sanHost,
    notBefore: new Date(now - 60_000),
    notAfter: new Date(now + 3_600_000),
  });
  const srvKeyPem = srvKeys.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  return { caPem, srvPem, srvKeyPem };
}

describe("Phase 3.7I — Admin Supabase PostgreSQL TLS Verification", () => {
  const originalEnv = { ...process.env };
  const MOCK_SUPABASE_URL =
    "postgresql://postgres.refdemo:AdminSecretDbPass!@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true";

  beforeEach(async () => {
    vi.restoreAllMocks();
    await closePool();
    process.env = { ...originalEnv };
    delete process.env["SUPABASE_SSL_CA"];
    delete process.env["SUPABASE_SSL_CA_PATH"];
    delete process.env["PGSSLROOTCERT"];
    delete process.env["LOCAL_PG_SSL_CA"];
    delete process.env["PGSSLMODE"];
    process.env["DATABASE_PROVIDER"] = "supabase";
    process.env["SUPABASE_DATABASE_URL"] = MOCK_SUPABASE_URL;
  });

  afterEach(async () => {
    await closePool();
    process.env = { ...originalEnv };
  });

  it("1. validates valid Supabase CA formats and enforces rejectUnauthorized: true", () => {
    const { caPem } = generateTestPki();

    process.env["SUPABASE_SSL_CA"] = caPem;
    const cfg = getDbConfig("supabase");
    expect(cfg.ssl).toEqual({
      rejectUnauthorized: true,
      ca: caPem,
      servername: "aws-0-ap-south-1.pooler.supabase.com",
    });

    process.env["SUPABASE_SSL_CA"] = caPem.replace(/\n/g, "\\n");
    expect(getDbConfig("supabase").ssl?.ca).toBe(caPem);

    process.env["SUPABASE_SSL_CA"] = Buffer.from(caPem, "utf-8").toString("base64");
    expect(getDbConfig("supabase").ssl?.ca).toBe(caPem);

    delete process.env["SUPABASE_SSL_CA"];
    const tmpFile = path.join(os.tmpdir(), `admin-supabase-ca-${Date.now()}.crt`);
    fs.writeFileSync(tmpFile, caPem, "utf-8");
    try {
      process.env["PGSSLROOTCERT"] = tmpFile;
      expect(getDbConfig("supabase").ssl?.rejectUnauthorized).toBe(true);
      expect(getDbConfig("supabase").ssl?.ca).toBe(caPem);
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });

  it("2 & 10. fails safely when CA configuration is missing without falling back to rejectUnauthorized: false", async () => {
    expect(() => getDbConfig("supabase")).toThrow(/SUPABASE_SSL_CA.*required/i);
    expect(() => createPoolConfig("supabase")).toThrow(/SUPABASE_SSL_CA.*required/i);
    expect(() => getPool("supabase")).toThrow(/SUPABASE_SSL_CA.*required/i);

    const diag = await testConnection("supabase");
    expect(diag.success).toBe(false);
    expect(diag.error).toMatch(/SUPABASE_SSL_CA/i);
    expect(diag.error).not.toContain("AdminSecretDbPass!");
  });

  it("3. rejects malformed or expired CA certificates cleanly without leaking secrets", () => {
    process.env["SUPABASE_SSL_CA"] = "invalid-garbage-cert";
    expect(() => getDbConfig("supabase")).toThrow(/invalid or malformed/i);

    const caKeys = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const expiredPem = createX509Pem({
      cn: "Expired Admin CA",
      issuerCn: "Expired Admin CA",
      pubKey: caKeys.publicKey,
      signerKey: caKeys.privateKey,
      isCa: true,
      notBefore: new Date(Date.now() - 7_200_000),
      notAfter: new Date(Date.now() - 60_000),
    });
    expect(() => parseAndValidatePemCa(expiredPem, "SUPABASE_SSL_CA")).toThrow(/expired/i);
  });

  it("4 & 5 & 6. preserves Supabase SNI hostname verification during switchPoolToIp direct-IP fallback", async () => {
    const { caPem, srvPem, srvKeyPem } = generateTestPki("*.pooler.supabase.com");
    process.env["SUPABASE_SSL_CA"] = caPem;

    const fallbackIp = "127.0.0.1";
    const ipPool = switchPoolToIp("supabase", fallbackIp);
    expect((ipPool as any).options.host).toBe(fallbackIp);
    expect((ipPool as any).options.ssl).toEqual({
      rejectUnauthorized: true,
      ca: caPem,
      servername: "aws-0-ap-south-1.pooler.supabase.com",
    });

    let seenSni: string | undefined;
    const srv = tls.createServer(
      {
        key: srvKeyPem,
        cert: srvPem,
        SNICallback: (name, cb) => {
          seenSni = name;
          cb(null, tls.createSecureContext({ key: srvKeyPem, cert: srvPem }));
        },
      },
      (s) => s.end("ok"),
    );

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    try {
      const port = (srv.address() as { port: number }).port;
      await new Promise<void>((resolve, reject) => {
        const sock = tls.connect(
          {
            host: fallbackIp,
            port,
            ...(ipPool as any).options.ssl,
          },
          () => {
            expect(sock.authorized).toBe(true);
            sock.end();
            resolve();
          },
        );
        sock.on("error", reject);
      });
      expect(seenSni).toBe("aws-0-ap-south-1.pooler.supabase.com");
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("7 & 8 & 9. rejects insecure sslmode downgrades and keeps local Postgres dev compatibility", () => {
    const { caPem } = generateTestPki();
    process.env["SUPABASE_SSL_CA"] = caPem;
    process.env["SUPABASE_DATABASE_URL"] = `${MOCK_SUPABASE_URL}&sslmode=no-verify`;
    expect(() => getDbConfig("supabase")).toThrow(/Insecure sslmode/i);

    delete process.env["PGSSLMODE"];
    delete process.env["SUPABASE_SSL_CA"];
    process.env["DATABASE_PROVIDER"] = "local";
    process.env["LOCAL_DATABASE_URL"] =
      "postgresql://hv_vertex_app@localhost:5432/hv_vertex_ecommerce";

    const localDefault = getDbConfig("local");
    expect(localDefault.ssl).toBeUndefined();

    process.env["PGSSLMODE"] = "require";
    const localSsl = getDbConfig("local");
    expect(localSsl.ssl?.rejectUnauthorized).toBe(true);

    // Shared standalone script helper enforces strict CA verification and strips conflicting sslmode
    expect(() => createSupabasePoolOptions(MOCK_SUPABASE_URL)).toThrow(
      /SUPABASE_SSL_CA.*required/i,
    );
    process.env["SUPABASE_SSL_CA"] = caPem;
    const scriptPoolOpts = createSupabasePoolOptions(`${MOCK_SUPABASE_URL}&sslmode=require`, {
      connectionTimeoutMillis: 15000,
    });
    expect(scriptPoolOpts["ssl"]).toEqual({
      rejectUnauthorized: true,
      ca: caPem,
      servername: "aws-0-ap-south-1.pooler.supabase.com",
    });
    expect(String(scriptPoolOpts["connectionString"] || "")).not.toContain("sslmode=require");
  });
});
