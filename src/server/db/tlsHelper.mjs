import { X509Certificate } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const PEM_CERT_BLOCK_RE = /-----BEGIN CERTIFICATE-----[\r\n]+[\s\S]+?-----END CERTIFICATE-----/g;
const STRIP_SSL_QUERY_PARAMS = [
  "sslmode",
  "sslrootcert",
  "sslcert",
  "sslkey",
  "sslcrl",
  "uselibpqcompat",
];
const INSECURE_SUPABASE_SSL_MODES = new Set(["disable", "allow", "prefer", "no-verify"]);

function defaultEnvLookup(key) {
  return typeof process !== "undefined" && process.env && process.env[key]
    ? String(process.env[key]).trim()
    : "";
}

export function isIPv4Literal(host) {
  const parts = String(host || "").trim().split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    const n = Number(p);
    return !Number.isNaN(n) && n >= 0 && n <= 255 && String(n) === p;
  });
}

/**
 * Strips SSL query parameters from a PostgreSQL URL so pg-connection-string
 * never overwrites our explicit `{ rejectUnauthorized: true, ca, servername }` SSL object.
 */
export function stripSslQueryParamsFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    for (const key of STRIP_SSL_QUERY_PARAMS) {
      parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Parses and validates a PEM-encoded X.509 CA certificate bundle (inline, escaped `\n`, or base64-encoded PEM).
 * Throws a sanitized error without revealing certificate contents if invalid or expired.
 */
export function parseAndValidatePemCa(rawInput, sourceLabel = "SUPABASE_SSL_CA") {
  const trimmed = String(rawInput || "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  if (!trimmed) {
    throw new Error(
      `[Database TLS Error]: Configured ${sourceLabel} certificate is empty or invalid.`,
    );
  }

  let candidate = trimmed.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n");
  if (!candidate.includes("-----BEGIN CERTIFICATE-----")) {
    try {
      const decoded = Buffer.from(trimmed.replace(/\s+/g, ""), "base64")
        .toString("utf-8")
        .trim();
      if (decoded.includes("-----BEGIN CERTIFICATE-----")) {
        candidate = decoded.replace(/\r\n/g, "\n");
      }
    } catch {
      // Handled below as malformed PEM
    }
  } else {
    candidate = candidate.replace(/\r\n/g, "\n");
  }

  const blocks = candidate.match(PEM_CERT_BLOCK_RE);
  if (!blocks || blocks.length === 0) {
    throw new Error(
      `[Database TLS Error]: Configured ${sourceLabel} certificate is invalid or malformed. Provide a valid PEM-encoded X.509 CA certificate.`,
    );
  }

  const now = Date.now();
  for (const block of blocks) {
    let cert;
    try {
      cert = new X509Certificate(block);
    } catch {
      throw new Error(
        `[Database TLS Error]: Configured ${sourceLabel} certificate is invalid or malformed. Provide a valid PEM-encoded X.509 CA certificate.`,
      );
    }

    const validFromMs = Date.parse(cert.validFrom);
    const validToMs = Date.parse(cert.validTo);
    if (!Number.isNaN(validToMs) && now > validToMs) {
      throw new Error(
        `[Database TLS Error]: Configured ${sourceLabel} certificate has expired.`,
      );
    }
    if (!Number.isNaN(validFromMs) && now < validFromMs) {
      throw new Error(
        `[Database TLS Error]: Configured ${sourceLabel} certificate is not yet valid.`,
      );
    }
  }

  return blocks.join("\n");
}

/**
 * Resolves and validates Supabase CA configuration from environment variables or file paths.
 */
export function resolveSupabaseCaPem(envLookup = defaultEnvLookup) {
  const inlineCa = envLookup("SUPABASE_SSL_CA");
  if (inlineCa) {
    return parseAndValidatePemCa(inlineCa, "SUPABASE_SSL_CA");
  }

  for (const key of ["SUPABASE_SSL_CA_PATH", "PGSSLROOTCERT"]) {
    const filePath = envLookup(key);
    if (filePath) {
      let content = "";
      try {
        content = fs.readFileSync(path.resolve(filePath), "utf-8");
      } catch {
        throw new Error(
          `[Database TLS Error]: Configured ${key} file could not be read. Verify the file exists and is readable.`,
        );
      }
      return parseAndValidatePemCa(content, key);
    }
  }

  throw new Error(
    "[Database TLS Error]: SUPABASE_SSL_CA (or SUPABASE_SSL_CA_PATH / PGSSLROOTCERT) is required to verify Supabase PostgreSQL TLS certificates. " +
      "Download the official Supabase Root CA (prod-ca-2021.crt) from Supabase Dashboard -> Project Settings -> Database -> SSL Configuration.",
  );
}

/**
 * Builds strict verified TLS options for Supabase PostgreSQL connections.
 */
export function resolveSupabaseSslConfig(
  connectionString,
  hostname,
  envLookup = defaultEnvLookup,
) {
  let resolvedHost = hostname;
  let urlSslMode = "";
  try {
    const parsed = new URL(connectionString);
    if (!resolvedHost && parsed.hostname) {
      resolvedHost = parsed.hostname;
    }
    urlSslMode = (parsed.searchParams.get("sslmode") || "").trim().toLowerCase();
  } catch {
    // Ignore parse error here; caller handles malformed URLs
  }

  if (urlSslMode && INSECURE_SUPABASE_SSL_MODES.has(urlSslMode)) {
    throw new Error(
      `[Database TLS Error]: Insecure sslmode="${urlSslMode}" is not permitted for Supabase PostgreSQL connections.`,
    );
  }

  const ca = resolveSupabaseCaPem(envLookup);
  return {
    rejectUnauthorized: true,
    ca,
    ...(resolvedHost && !isIPv4Literal(resolvedHost) ? { servername: resolvedHost } : {}),
  };
}

/**
 * Resolves SSL options for local PostgreSQL connections.
 * Returns undefined by default; enforces rejectUnauthorized: true when SSL is requested.
 */
export function resolveLocalSslConfig(
  connectionString,
  hostname,
  envLookup = defaultEnvLookup,
) {
  let urlSslMode = "";
  let resolvedHost = hostname;
  try {
    if (connectionString) {
      const parsed = new URL(connectionString);
      if (!resolvedHost && parsed.hostname) {
        resolvedHost = parsed.hostname;
      }
      urlSslMode = (parsed.searchParams.get("sslmode") || "").trim().toLowerCase();
    }
  } catch {
    // Fallback cleanly
  }

  const sslMode = (envLookup("PGSSLMODE") || urlSslMode).toLowerCase();
  if (
    sslMode !== "require" &&
    sslMode !== "true" &&
    sslMode !== "verify-ca" &&
    sslMode !== "verify-full"
  ) {
    return undefined;
  }

  const localCaInline = envLookup("LOCAL_PG_SSL_CA");
  const localCaPath = envLookup("PGSSLROOTCERT");
  let ca;
  if (localCaInline) {
    ca = parseAndValidatePemCa(localCaInline, "LOCAL_PG_SSL_CA");
  } else if (localCaPath) {
    let content = "";
    try {
      content = fs.readFileSync(path.resolve(localCaPath), "utf-8");
    } catch {
      throw new Error(
        "[Database TLS Error]: Configured PGSSLROOTCERT file could not be read. Verify the file exists and is readable.",
      );
    }
    ca = parseAndValidatePemCa(content, "PGSSLROOTCERT");
  }

  return {
    rejectUnauthorized: true,
    ...(ca ? { ca } : {}),
    ...(resolvedHost && !isIPv4Literal(resolvedHost) ? { servername: resolvedHost } : {}),
  };
}

/**
 * Builds verified pg Pool configuration options for standalone Node scripts connecting to Supabase.
 */
export function createSupabasePoolOptions(
  connectionString,
  extraOptions = {},
  envLookup = defaultEnvLookup,
) {
  const cleanUrl = String(connectionString || "").trim().replace(/^["']|["']$/g, "").trim();
  if (!cleanUrl) {
    throw new Error("SUPABASE_DATABASE_URL is not configured.");
  }
  const parsed = new URL(cleanUrl);
  const ssl = resolveSupabaseSslConfig(cleanUrl, parsed.hostname, envLookup);
  return {
    ...extraOptions,
    connectionString: stripSslQueryParamsFromUrl(cleanUrl),
    ssl,
  };
}
