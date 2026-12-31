import {
  pbkdf2,
  randomBytes,
  timingSafeEqual,
  createHash,
  createHmac,
  randomInt,
} from "node:crypto";
import { promisify } from "node:util";

const pbkdf2Async = promisify(pbkdf2);
export const CURRENT_ITERATIONS = 220_000;
const KEY_LEN = 64;
const DIGEST = "sha512";

/**
 * Asynchronously hashes a password using PBKDF2-HMAC-SHA512 with 220,000 iterations.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await pbkdf2Async(password, salt, CURRENT_ITERATIONS, KEY_LEN, DIGEST);
  return `pbkdf2:${DIGEST}:${CURRENT_ITERATIONS}:${salt.toString("hex")}:${hash.toString("hex")}`;
}

/**
 * Verifies a plaintext password against a stored self-describing PBKDF2 hash.
 */
export async function verifyPassword(password: string, storedRecord: string): Promise<boolean> {
  if (!storedRecord || !password) return false;

  const parts = storedRecord.split(":");
  if (parts.length !== 5 || parts[0] !== "pbkdf2") {
    return false;
  }

  const [, digest, iterStr, saltHex, originalHashHex] = parts;
  const iterations = parseInt(iterStr!, 10);
  if (isNaN(iterations) || iterations < 1) return false;

  const salt = Buffer.from(saltHex!, "hex");
  const originalHash = Buffer.from(originalHashHex!, "hex");

  try {
    const derivedHash = await pbkdf2Async(password, salt, iterations, originalHash.length, digest!);
    return timingSafeEqual(originalHash, derivedHash);
  } catch {
    return false;
  }
}

/**
 * Generates a cryptographically secure random 6-digit one-time verification code.
 */
export function generateVerificationCode(): string {
  return randomInt(100000, 1000000).toString();
}

/**
 * Computes a salted SHA-256 hash of a verification code for safe storage at rest.
 * Format: s256:<random-16-byte-hex-salt>:<sha256-hex(salt + ":" + code)>
 */
export function hashVerificationCode(code: string): string {
  const salt = randomBytes(16).toString("hex");
  const digest = createHash("sha256").update(`${salt}:${code.trim()}`).digest("hex");
  return `s256:${salt}:${digest}`;
}

/**
 * Computes a secure SHA-256 hash of an authentication session token.
 */
export function sha256(data: string): string {
  return createHash("sha256").update(data.trim()).digest("hex");
}

/**
 * Generates a cryptographically secure random session token.
 */
export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

/**
 * Constant-time comparison between submitted code and stored hash.
 * Supports salted format `s256:<salt>:<digest>` and legacy unsalted 64-hex SHA-256 hashes.
 */
export function verifyVerificationCode(submittedCode: string, storedHash: string): boolean {
  if (!submittedCode || !storedHash) return false;
  const trimmedCode = submittedCode.trim();
  let candidateDigest: string;
  let expectedDigest: string;
  if (storedHash.startsWith("s256:")) {
    const parts = storedHash.split(":");
    if (parts.length !== 3 || !parts[1] || !parts[2]) return false;
    candidateDigest = createHash("sha256").update(`${parts[1]}:${trimmedCode}`).digest("hex");
    expectedDigest = parts[2];
  } else {
    candidateDigest = createHash("sha256").update(trimmedCode).digest("hex");
    expectedDigest = storedHash;
  }
  const bufA = Buffer.from(candidateDigest, "utf-8");
  const bufB = Buffer.from(expectedDigest, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Masks an email for safe client presentation without disclosing full address.
 * e.g. "customer@example.com" -> "c******r@example.com"
 */
export function maskEmail(email: string): string {
  const parts = email.split("@");
  if (parts.length !== 2) return email;
  const [local, domain] = parts;
  if (!local || !domain) return email;
  if (local.length <= 2) {
    return `${local[0]}*@${domain}`;
  }
  const first = local[0];
  const last = local[local.length - 1];
  const masked = "*".repeat(Math.max(3, local.length - 2));
  return `${first}${masked}${last}@${domain}`;
}

/**
 * Computes Cashfree HMAC-SHA256 Base64 signature over `timestamp + rawBody`.
 */
export function computeCashfreeSignature(
  timestamp: string,
  rawBody: string,
  secretKey: string,
): string {
  const payload = `${timestamp}${rawBody}`;
  return createHmac("sha256", secretKey).update(payload, "utf-8").digest("base64");
}

/**
 * Validates a Cashfree webhook signature using constant-time comparison.
 */
export function verifyCashfreeWebhookSignature(
  timestamp: string | null | undefined,
  rawBody: string | null | undefined,
  signature: string | null | undefined,
  secretKey: string | null | undefined,
): boolean {
  if (!timestamp || !rawBody || !signature || !secretKey) {
    return false;
  }

  const computed = computeCashfreeSignature(timestamp, rawBody, secretKey);
  const bufReceived = Buffer.from(signature, "base64");
  const bufComputed = Buffer.from(computed, "base64");

  if (bufReceived.length !== bufComputed.length) {
    return false;
  }

  return timingSafeEqual(bufReceived, bufComputed);
}
