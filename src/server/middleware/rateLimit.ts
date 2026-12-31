import { getClientIp } from "./authMiddleware";
import * as otpRepo from "../db/repositories/otpRepository";

export interface RateLimitRule {
  max: number;
  windowMs: number;
}

export interface EndpointRateLimitResult {
  allowed: boolean;
  retryAfterSeconds?: number;
  unavailable?: boolean;
}

export const ENDPOINT_RATE_LIMITS: Record<
  | "rfq"
  | "rfq_upload"
  | "reviews"
  | "guest_orders"
  | "newsletter"
  | "contact"
  | "admin_login_step1"
  | "admin_verify_2fa"
  | "admin_resend_2fa"
  | "admin_forgot_password"
  | "admin_reset_password"
  | "admin_change_password",
  { ip: RateLimitRule; email?: RateLimitRule }
> = {
  rfq: {
    ip: { max: 10, windowMs: 15 * 60 * 1000 },
    email: { max: 5, windowMs: 15 * 60 * 1000 },
  },
  rfq_upload: {
    ip: { max: 15, windowMs: 15 * 60 * 1000 },
  },
  reviews: {
    ip: { max: 10, windowMs: 15 * 60 * 1000 },
    email: { max: 5, windowMs: 15 * 60 * 1000 },
  },
  guest_orders: {
    ip: { max: 5, windowMs: 15 * 60 * 1000 },
    email: { max: 5, windowMs: 15 * 60 * 1000 },
  },
  newsletter: {
    ip: { max: 10, windowMs: 15 * 60 * 1000 },
    email: { max: 5, windowMs: 15 * 60 * 1000 },
  },
  contact: {
    ip: { max: 10, windowMs: 15 * 60 * 1000 },
    email: { max: 5, windowMs: 15 * 60 * 1000 },
  },
  admin_login_step1: {
    ip: { max: 10, windowMs: 15 * 60 * 1000 },
  },
  admin_verify_2fa: {
    ip: { max: 10, windowMs: 15 * 60 * 1000 },
  },
  admin_resend_2fa: {
    ip: { max: 5, windowMs: 15 * 60 * 1000 },
  },
  admin_forgot_password: {
    ip: { max: 5, windowMs: 15 * 60 * 1000 },
  },
  admin_reset_password: {
    ip: { max: 5, windowMs: 15 * 60 * 1000 },
  },
  admin_change_password: {
    ip: { max: 10, windowMs: 15 * 60 * 1000 },
  },
};

export type RateLimitBucket = keyof typeof ENDPOINT_RATE_LIMITS;

const rateLimitStore = new Map<string, number[]>();

export function resetEndpointRateLimits(): void {
  rateLimitStore.clear();
}

function inspectWindow(key: string, rule: RateLimitRule, now: number): EndpointRateLimitResult {
  const history = (rateLimitStore.get(key) || []).filter((t) => now - t < rule.windowMs);
  if (history.length === 0) {
    rateLimitStore.delete(key);
  } else {
    rateLimitStore.set(key, history);
  }

  if (history.length >= rule.max) {
    const oldest = history[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + rule.windowMs - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  return { allowed: true };
}

function recordWindowHit(key: string, rule: RateLimitRule, now: number): void {
  const history = (rateLimitStore.get(key) || []).filter((t) => now - t < rule.windowMs);
  history.push(now);
  rateLimitStore.set(key, history);
}

/**
 * Checks and consumes per-IP and optional per-email sliding-window rate limits.
 * Resolves IP via getClientIp (respects TRUST_PROXY=true).
 */
export function checkAndConsumeRateLimit(
  bucket: RateLimitBucket,
  requestOrIp:
    | Request
    | { headers: Record<string, any>; socket?: { remoteAddress?: string | undefined } }
    | string,
  email?: string,
): EndpointRateLimitResult {
  const rules = ENDPOINT_RATE_LIMITS[bucket];
  const now = Date.now();
  const rawIp = typeof requestOrIp === "string" ? requestOrIp : getClientIp(requestOrIp);
  const cleanIp = (rawIp || "").trim() || "127.0.0.1";
  const cleanEmail = (email || "").trim().toLowerCase();

  const ipKey = `${bucket}:ip:${cleanIp}`;
  const ipCheck = inspectWindow(ipKey, rules.ip, now);
  if (!ipCheck.allowed) {
    return ipCheck;
  }

  let emailKey: string | undefined;
  if (rules.email && cleanEmail) {
    emailKey = `${bucket}:email:${cleanEmail}`;
    const emailCheck = inspectWindow(emailKey, rules.email, now);
    if (!emailCheck.allowed) {
      return emailCheck;
    }
  }

  recordWindowHit(ipKey, rules.ip, now);
  if (emailKey && rules.email) {
    recordWindowHit(emailKey, rules.email, now);
  }

  return { allowed: true };
}

/**
 * PostgreSQL-backed sliding-window rate limiter across Admin instances (`auth_rate_limit_events`,
 * Finding H-05). Fails closed in `NODE_ENV=production` when PostgreSQL is unavailable.
 */
export async function checkAndConsumeRateLimitAsync(
  bucket: RateLimitBucket,
  requestOrIp:
    | Request
    | { headers: Record<string, any>; socket?: { remoteAddress?: string | undefined } }
    | string,
  email?: string,
): Promise<EndpointRateLimitResult> {
  const rules = ENDPOINT_RATE_LIMITS[bucket];
  const rawIp = typeof requestOrIp === "string" ? requestOrIp : getClientIp(requestOrIp);
  const cleanIp = (rawIp || "").trim() || "127.0.0.1";
  const cleanEmail = (email || "").trim().toLowerCase();

  const dbRules: otpRepo.SlidingWindowLimitRule[] = [
    {
      scope: `admin_${bucket}_ip`,
      bucketKey: cleanIp,
      windowMs: rules.ip.windowMs,
      maxAllowed: rules.ip.max,
      reason: "IP_RATE_LIMIT",
    },
  ];
  if (rules.email && cleanEmail) {
    dbRules.push({
      scope: `admin_${bucket}_email`,
      bucketKey: cleanEmail,
      windowMs: rules.email.windowMs,
      maxAllowed: rules.email.max,
      reason: "EMAIL_RATE_LIMIT",
    });
  }

  try {
    const dbRes = await otpRepo.checkAndConsumeSlidingWindowRateLimits(dbRules);
    if (!dbRes.allowed) {
      return { allowed: false, retryAfterSeconds: dbRes.retryAfterSeconds ?? 60 };
    }
    return { allowed: true };
  } catch (err) {
    if (
      process.env["NODE_ENV"] === "production" &&
      process.env["ALLOW_IN_MEMORY_RATE_LIMIT_FALLBACK"] !== "true"
    ) {
      console.error(
        "[AdminRateLimit] Distributed PostgreSQL rate-limit store unavailable in production; failing closed:",
        err instanceof Error ? err.message : String(err),
      );
      return { allowed: false, retryAfterSeconds: 30, unavailable: true };
    }
    return checkAndConsumeRateLimit(bucket, cleanIp, cleanEmail);
  }
}

/**
 * Standard HTTP 429 Too Many Requests response with generic message.
 */
export function createRateLimitResponse(
  retryAfterSeconds: number = 60,
  corsHeaders: Record<string, string> = {},
): Response {
  return new Response(
    JSON.stringify({
      success: false,
      error: "Too many requests. Please try again later.",
    }),
    {
      status: 429,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json; charset=utf-8",
        "Retry-After": String(Math.max(1, retryAfterSeconds)),
      },
    },
  );
}
