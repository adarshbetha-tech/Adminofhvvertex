import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, createHmac } from "node:crypto";
import { getEnvVar } from "../db/config";
import { query } from "../db";

export interface ObjectStorageConfig {
  provider: "r2" | "database" | "local";
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const CLAIMS_STORAGE_DIR = path.resolve(process.cwd(), "data", "claims_evidence");

function readConfigEnv(key: string): string {
  return (getEnvVar(key) || process.env[key] || "").trim();
}

export function resolveObjectStorageConfig(): ObjectStorageConfig {
  const explicitProvider = readConfigEnv("STORAGE_PROVIDER").toLowerCase();
  const accountId = readConfigEnv("R2_ACCOUNT_ID");
  const explicitEndpoint = readConfigEnv("R2_ENDPOINT");
  const endpoint = (
    explicitEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "")
  ).replace(/\/+$/, "");
  const bucket = readConfigEnv("R2_BUCKET") || readConfigEnv("R2_BUCKET_NAME");
  const region = readConfigEnv("R2_REGION") || "auto";
  const accessKeyId = readConfigEnv("R2_ACCESS_KEY_ID");
  const secretAccessKey = readConfigEnv("R2_SECRET_ACCESS_KEY");

  const hasR2Creds = Boolean(endpoint && bucket && accessKeyId && secretAccessKey);
  if (
    explicitProvider === "r2" ||
    (explicitProvider !== "local" && explicitProvider !== "database" && hasR2Creds)
  ) {
    return {
      provider: hasR2Creds ? "r2" : "database",
      endpoint,
      bucket,
      region,
      accessKeyId,
      secretAccessKey,
    };
  }

  if (explicitProvider === "database") {
    return {
      provider: "database",
      endpoint: "",
      bucket: "",
      region,
      accessKeyId: "",
      secretAccessKey: "",
    };
  }

  if (process.env["NODE_ENV"] === "production" && explicitProvider !== "local") {
    return {
      provider: "database",
      endpoint: "",
      bucket: "",
      region,
      accessKeyId: "",
      secretAccessKey: "",
    };
  }

  return {
    provider: "local",
    endpoint: "",
    bucket: "",
    region,
    accessKeyId: "",
    secretAccessKey: "",
  };
}

export interface ObjectStorageValidationResult {
  provider: "r2" | "database" | "local";
  valid: boolean;
  missingKeys: string[];
  warnings: string[];
}

/**
 * Validates runtime object storage env vars without exposing secret values.
 */
export function validateObjectStorageConfig(): ObjectStorageValidationResult {
  const explicitProvider = readConfigEnv("STORAGE_PROVIDER").toLowerCase();
  const accountId = readConfigEnv("R2_ACCOUNT_ID");
  const explicitEndpoint = readConfigEnv("R2_ENDPOINT");
  const bucket = readConfigEnv("R2_BUCKET") || readConfigEnv("R2_BUCKET_NAME");
  const accessKeyId = readConfigEnv("R2_ACCESS_KEY_ID");
  const secretAccessKey = readConfigEnv("R2_SECRET_ACCESS_KEY");

  const anyR2Provided = Boolean(
    accountId || explicitEndpoint || bucket || accessKeyId || secretAccessKey,
  );
  const missingKeys: string[] = [];
  const warnings: string[] = [];

  if (
    explicitProvider === "r2" ||
    (explicitProvider !== "local" && explicitProvider !== "database" && anyR2Provided)
  ) {
    if (!accountId && !explicitEndpoint) missingKeys.push("R2_ENDPOINT or R2_ACCOUNT_ID");
    if (!bucket) missingKeys.push("R2_BUCKET");
    if (!accessKeyId) missingKeys.push("R2_ACCESS_KEY_ID");
    if (!secretAccessKey) missingKeys.push("R2_SECRET_ACCESS_KEY");
    if (explicitEndpoint) {
      try {
        const parsed = new URL(explicitEndpoint);
        if (parsed.protocol !== "https:") warnings.push("R2_ENDPOINT should use https://");
      } catch {
        missingKeys.push("valid R2_ENDPOINT URL");
      }
    }
    return {
      provider: "r2",
      valid: missingKeys.length === 0,
      missingKeys,
      warnings,
    };
  }

  if (explicitProvider && explicitProvider !== "local" && explicitProvider !== "database") {
    warnings.push(`Unsupported STORAGE_PROVIDER="${explicitProvider}", falling back cleanly.`);
  }

  const isProdLocal = process.env["NODE_ENV"] === "production" && explicitProvider === "local";
  if (isProdLocal) {
    warnings.push(
      "STORAGE_PROVIDER=local in production is not durable on ephemeral/serverless filesystems.",
    );
  }

  const resolvedProvider: "database" | "local" =
    explicitProvider === "database" ||
    (process.env["NODE_ENV"] === "production" && explicitProvider !== "local")
      ? "database"
      : "local";

  return {
    provider: resolvedProvider,
    valid: true,
    missingKeys: [],
    warnings,
  };
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function encodeRfc3986Path(objectPath: string): string {
  return objectPath
    .split("/")
    .map((seg) =>
      encodeURIComponent(seg).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join("/");
}

function buildS3SignedHeaders(params: {
  method: "GET" | "PUT" | "HEAD";
  cfg: ObjectStorageConfig;
  key: string;
  body?: Buffer;
  contentType?: string;
}): { url: string; headers: Record<string, string> } {
  const cleanKey = params.key.replace(/^\/+/, "");
  const baseUrl = new URL(params.cfg.endpoint);
  const fullPath = `/${encodeRfc3986Path(`${params.cfg.bucket}/${cleanKey}`)}`;
  const url = `${baseUrl.origin}${fullPath}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = params.body ? sha256Hex(params.body) : sha256Hex("");

  const headerMap: Record<string, string> = {
    host: baseUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (params.contentType) {
    headerMap["content-type"] = params.contentType;
  }

  const sortedNames = Object.keys(headerMap).sort();
  const canonicalHeaders = sortedNames.map((n) => `${n}:${headerMap[n]}\n`).join("");
  const signedHeaders = sortedNames.join(";");

  const canonicalRequest = [
    params.method,
    fullPath,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${params.cfg.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${params.cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.cfg.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${params.cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url,
    headers: {
      ...headerMap,
      Authorization: authorization,
    },
  };
}

/**
 * Reads a stored claim evidence artifact back from R2, DB Data URL, or local disk safely.
 */
export async function readClaimEvidenceBuffer(input: {
  id: string;
  filePath: string;
  mimeType: string;
}): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const target = String(input.filePath || "").trim();
  if (!target) return null;

  if (target.startsWith("r2://")) {
    const cfg = resolveObjectStorageConfig();
    if (!cfg.endpoint || !cfg.accessKeyId || !cfg.secretAccessKey) {
      return null;
    }
    const withoutScheme = target.slice("r2://".length);
    const slashIdx = withoutScheme.indexOf("/");
    if (slashIdx <= 0) return null;
    const bucket = withoutScheme.slice(0, slashIdx);
    const key = withoutScheme.slice(slashIdx + 1);
    const signed = buildS3SignedHeaders({
      method: "GET",
      cfg: { ...cfg, bucket },
      key,
    });
    const res = await fetch(signed.url, {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
      headers: signed.headers,
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return {
      buffer: Buffer.from(arr),
      mimeType: res.headers.get("content-type") || input.mimeType || "application/octet-stream",
    };
  }

  if (target.startsWith("db://claim_evidence/")) {
    const settingKey = `claim_evidence:${target.slice("db://claim_evidence/".length)}`;
    const res = await query<{ value: any }>(
      "SELECT value FROM store_settings WHERE key = $1 LIMIT 1;",
      [settingKey],
    );
    if (res.rowCount === 0 || !res.rows[0]) return null;
    const parsed =
      typeof res.rows[0].value === "string" ? JSON.parse(res.rows[0].value) : res.rows[0].value;
    const dataUrl = String(parsed?.dataUrl || "");
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return null;
    return {
      buffer: Buffer.from(dataUrl.slice(commaIdx + 1), "base64"),
      mimeType: String(parsed?.mimeType || input.mimeType || "application/octet-stream"),
    };
  }

  const resolved = path.resolve(target);
  if (
    !resolved.startsWith(CLAIMS_STORAGE_DIR + path.sep) &&
    !resolved.includes(`${path.sep}data${path.sep}claims_evidence${path.sep}`)
  ) {
    return null;
  }
  if (!fs.existsSync(resolved)) return null;
  return {
    buffer: fs.readFileSync(resolved),
    mimeType: input.mimeType || "application/octet-stream",
  };
}

/**
 * Reads a stored RFQ attachment artifact from R2, DB blob fallback, local disk, or legacy dataUrl.
 */
export async function readRfqAttachmentBuffer(input: {
  id: string;
  storagePath?: string | undefined;
  mimeType: string;
  legacyDataUrl?: string | undefined;
}): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const target = String(input.storagePath || "").trim();

  if (target.startsWith("r2://")) {
    const cfg = resolveObjectStorageConfig();
    if (!cfg.endpoint || !cfg.accessKeyId || !cfg.secretAccessKey) {
      return null;
    }
    const withoutScheme = target.slice("r2://".length);
    const slashIdx = withoutScheme.indexOf("/");
    if (slashIdx <= 0) return null;
    const bucket = withoutScheme.slice(0, slashIdx);
    const key = withoutScheme.slice(slashIdx + 1);
    const signed = buildS3SignedHeaders({
      method: "GET",
      cfg: { ...cfg, bucket },
      key,
    });
    const res = await fetch(signed.url, {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
      headers: signed.headers,
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return {
      buffer: Buffer.from(arr),
      mimeType: res.headers.get("content-type") || input.mimeType || "application/octet-stream",
    };
  }

  if (target.startsWith("db://rfq_attachment/")) {
    const settingKey = `rfq_attachment_blob:${target.slice("db://rfq_attachment/".length)}`;
    const res = await query<{ value: any }>(
      "SELECT value FROM store_settings WHERE key = $1 LIMIT 1;",
      [settingKey],
    );
    if (res.rowCount && res.rows[0]) {
      const parsed =
        typeof res.rows[0].value === "string" ? JSON.parse(res.rows[0].value) : res.rows[0].value;
      const dataUrl = String(parsed?.dataUrl || "");
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx >= 0) {
        return {
          buffer: Buffer.from(dataUrl.slice(commaIdx + 1), "base64"),
          mimeType: String(parsed?.mimeType || input.mimeType || "application/octet-stream"),
        };
      }
    }
  }

  if (target && !target.startsWith("r2://") && !target.startsWith("db://")) {
    const resolved = path.resolve(target);
    if (
      resolved.includes(`${path.sep}data${path.sep}rfq_attachments${path.sep}`) &&
      fs.existsSync(resolved)
    ) {
      return {
        buffer: fs.readFileSync(resolved),
        mimeType: input.mimeType || "application/octet-stream",
      };
    }
  }

  if (input.legacyDataUrl) {
    const commaIdx = input.legacyDataUrl.indexOf(",");
    const b64Part = commaIdx >= 0 ? input.legacyDataUrl.slice(commaIdx + 1) : input.legacyDataUrl;
    if (b64Part) {
      return {
        buffer: Buffer.from(b64Part, "base64"),
        mimeType: input.mimeType || "application/octet-stream",
      };
    }
  }

  return null;
}
