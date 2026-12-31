import nodemailer, { type Transporter } from "nodemailer";
import dns from "node:dns";
import net from "node:net";
import { maskEmail } from "../crypto.ts";
import { loadLocalEnv, getEnvVar } from "../db/config.ts";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Ensure local environment variables are initialized
loadLocalEnv();

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  forceIpv4?: boolean | undefined;
  preferIpv6?: boolean | undefined;
  connectionTimeoutMs?: number | undefined;
  greetingTimeoutMs?: number | undefined;
  socketTimeoutMs?: number | undefined;
}

export interface SendOtpEmailOptions {
  to: string;
  otp: string;
  userName?: string | undefined;
  expiresInMinutes?: number | undefined;
  challengeId?: string | undefined;
}

export interface EmailSendResult {
  success: boolean;
  transport: "RESEND" | "SMTP" | "MOCK" | "DEV_LOGGER";
  recipientMasked: string;
  messageId?: string | undefined;
  smtpResponse?: string | undefined;
  accepted?: string[] | undefined;
  error?: string | undefined;
  quotaExceeded?: boolean | undefined;
  provider?: "RESEND" | "SMTP" | "MOCK" | "DEV_LOGGER" | undefined;
}

export interface ResendConfig {
  apiKey: string;
  from: string;
}

export function extractEmailDomain(rawFrom: string): string {
  const trimmed = (rawFrom || "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  const bracketMatch = trimmed.match(/<([^>]+)>/);
  const emailPart = (bracketMatch?.[1] || trimmed).trim();
  const atIdx = emailPart.lastIndexOf("@");
  if (atIdx === -1) return "";
  return emailPart
    .slice(atIdx + 1)
    .trim()
    .toLowerCase();
}

export function resolveConfiguredEmailProviderMode(): "resend" | "smtp" | "auto" {
  const raw = (getEnvVar("EMAIL_PROVIDER") || "smtp").toLowerCase().trim();
  if (raw === "resend" || raw === "smtp" || raw === "auto") {
    return raw;
  }
  return "smtp";
}

function validateResendProviderConfig(providerMode: "resend" | "smtp" | "auto"): void {
  if (providerMode !== "resend") return;

  const rawApiKey = (getEnvVar("RESEND_API_KEY") || "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  if (!rawApiKey) {
    console.error(
      "[EmailService] Configuration error: EMAIL_PROVIDER=resend is active, but RESEND_API_KEY is missing.",
    );
  }

  const rawFrom = (getEnvVar("RESEND_FROM") || "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  if (!rawFrom) {
    console.error(
      "[EmailService] Configuration error: EMAIL_PROVIDER=resend is active, but RESEND_FROM is missing (expected domain hvvertex.in).",
    );
    return;
  }

  const domain = extractEmailDomain(rawFrom);
  if (domain !== "hvvertex.in") {
    console.error(
      "[EmailService] Configuration error: EMAIL_PROVIDER=resend is active, but RESEND_FROM domain is not hvvertex.in.",
    );
  }
}

/**
 * Retrieves Resend transactional email settings from environment variables.
 */
export function getResendConfig(): ResendConfig | null {
  loadLocalEnv();
  let apiKey = (getEnvVar("RESEND_API_KEY") || "").trim();
  if (
    (apiKey.startsWith('"') && apiKey.endsWith('"')) ||
    (apiKey.startsWith("'") && apiKey.endsWith("'"))
  ) {
    apiKey = apiKey.slice(1, -1).trim();
  }
  if (!apiKey) return null;
  let from = (getEnvVar("RESEND_FROM") || "HV VERTEX <hr@hvvertex.in>").trim();
  if (
    (from.startsWith('"') && from.endsWith('"')) ||
    (from.startsWith("'") && from.endsWith("'"))
  ) {
    from = from.slice(1, -1).trim();
  }
  return { apiKey, from };
}

/**
 * Verifies with Resend Domains API whether the target sender domain (e.g. hvvertex.in)
 * is registered and verified before attempting live email delivery.
 */
export async function checkResendDomainStatus(targetDomain: string = "hvvertex.in"): Promise<{
  configured: boolean;
  domainFound: boolean;
  domainName: string;
  status?: string | undefined;
  error?: string | undefined;
}> {
  const config = getResendConfig();
  if (!config) {
    return {
      configured: false,
      domainFound: false,
      domainName: targetDomain,
      error: "RESEND_API_KEY is not configured.",
    };
  }

  try {
    const res = await fetch("https://api.resend.com/domains", {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) {
      const errData: any = await res.json().catch(() => ({}));
      return {
        configured: true,
        domainFound: false,
        domainName: targetDomain,
        error: `Resend domains API returned HTTP ${res.status}: ${errData?.message || res.statusText}`,
      };
    }

    const data: any = await res.json().catch(() => ({}));
    const domains: any[] = Array.isArray(data?.data) ? data.data : [];
    const match = domains.find(
      (d: any) => (d?.name || "").toLowerCase() === targetDomain.toLowerCase(),
    );

    if (match) {
      return {
        configured: true,
        domainFound: true,
        domainName: match.name,
        status: match.status,
      };
    }

    return {
      configured: true,
      domainFound: false,
      domainName: targetDomain,
      status: "not_found",
    };
  } catch (err: any) {
    return {
      configured: true,
      domainFound: false,
      domainName: targetDomain,
      error: `Network error querying Resend: ${err?.message || String(err)}`,
    };
  }
}

// SMTP Quota Circuit Breaker state
interface SmtpCircuitBreakerState {
  isExhausted: boolean;
  exhaustedUntil: number;
  reason: string;
}

let smtpCircuitBreaker: SmtpCircuitBreakerState = {
  isExhausted: false,
  exhaustedUntil: 0,
  reason: "",
};

export function isSmtpQuotaCircuitBreakerActive(): boolean {
  if (smtpCircuitBreaker.isExhausted) {
    if (Date.now() < smtpCircuitBreaker.exhaustedUntil) {
      return true;
    }
    smtpCircuitBreaker = { isExhausted: false, exhaustedUntil: 0, reason: "" };
  }
  return false;
}

export function resetSmtpCircuitBreaker(): void {
  smtpCircuitBreaker = { isExhausted: false, exhaustedUntil: 0, reason: "" };
}

export function tripSmtpCircuitBreaker(reason: string, durationMs: number = 3600000): void {
  smtpCircuitBreaker = {
    isExhausted: true,
    exhaustedUntil: Date.now() + durationMs,
    reason,
  };
}

export function getSmtpCircuitBreakerState(): {
  isExhausted: boolean;
  exhaustedUntil: number;
  reason: string;
} {
  return { ...smtpCircuitBreaker };
}

export function isQuotaExceededError(err: any): boolean {
  const msg = (
    (err?.message || "") +
    " " +
    (err?.response || "") +
    " " +
    (typeof err === "string" ? err : "")
  ).toLowerCase();
  return (
    msg.includes("550 5.4.5") ||
    msg.includes("daily user sending limit exceeded") ||
    msg.includes("sending limit exceeded") ||
    msg.includes("daily sending limit") ||
    msg.includes("quota exceeded") ||
    msg.includes("rate limit exceeded") ||
    msg.includes("account sending limit")
  );
}

export function getEmailProviderStatus(): {
  provider: "RESEND" | "SMTP" | "DEV_LOGGER";
  providerMode: "resend" | "smtp" | "auto";
  activeProvider: "RESEND" | "SMTP" | "DEV_LOGGER";
  resendConfigured: boolean;
  resendFrom: string;
  smtpConfigured: boolean;
  smtpHost: string;
  smtpQuotaCircuitBreakerActive: boolean;
  smtpQuotaResetInSeconds: number;
} {
  loadLocalEnv();
  const providerMode = resolveConfiguredEmailProviderMode();
  console.log(`[EmailService] Active provider=${providerMode}`);
  validateResendProviderConfig(providerMode);

  const resend = getResendConfig();
  const smtp = getSmtpConfig();

  let activeProvider: "RESEND" | "SMTP" | "DEV_LOGGER" = "DEV_LOGGER";
  if (providerMode === "resend") {
    activeProvider = "RESEND";
  } else if (providerMode === "smtp") {
    activeProvider = "SMTP";
  } else {
    if (resend) {
      activeProvider = "RESEND";
    } else if (smtp.host) {
      activeProvider = "SMTP";
    }
  }

  const isCb = isSmtpQuotaCircuitBreakerActive();
  const remainingSec = isCb
    ? Math.max(0, Math.ceil((smtpCircuitBreaker.exhaustedUntil - Date.now()) / 1000))
    : 0;

  return {
    provider: activeProvider,
    providerMode,
    activeProvider,
    resendConfigured: Boolean(resend),
    resendFrom: resend ? resend.from : getEnvVar("RESEND_FROM") || "HV VERTEX <hr@hvvertex.in>",
    smtpConfigured: Boolean(smtp.host),
    smtpHost: smtp.host || "none",
    smtpQuotaCircuitBreakerActive: isCb,
    smtpQuotaResetInSeconds: remainingSec,
  };
}

export const SMTP_CONNECTION_TIMEOUT_MS = 35000;
export const SMTP_GREETING_TIMEOUT_MS = 35000;
export const SMTP_SOCKET_TIMEOUT_MS = 40000;
export const SMTP_POOL_MAX_CONNECTIONS = 2;
export const SMTP_POOL_MAX_MESSAGES = 50;

// In-memory or custom mock transporter for automated test suites
let customTransporter: Transporter | null = null;
const transporterCache = new Map<string, Transporter>();

/**
 * Injects a custom or mock transporter for testing.
 */
export function setCustomTransporter(transporter: Transporter | null): void {
  customTransporter = transporter;
}

/**
 * Closes and clears all cached (including pooled) transporters.
 */
export function resetTransporter(): void {
  customTransporter = null;
  for (const transporter of transporterCache.values()) {
    try {
      if (typeof transporter?.close === "function") {
        transporter.close();
      }
    } catch {
      // Ignore close errors during reset
    }
  }
  transporterCache.clear();
}

/**
 * Resolves the public site URL from environment variables for email template links.
 * Falls back to http://localhost:3000 only for local development.
 */
export function getSiteUrl(): string {
  const raw = (
    getEnvVar("SITE_URL") ||
    getEnvVar("PUBLIC_SITE_URL") ||
    "http://localhost:3000"
  ).trim();
  return raw.replace(/\/+$/, "");
}

function parsePositiveTimeoutMs(envKey: string, fallbackMs: number): number {
  const raw = getEnvVar(envKey).trim();
  if (!raw) return fallbackMs;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackMs;
}

/**
 * Resolves configurable SMTP timeouts from environment variables with Titan-safe defaults.
 */
export function getSmtpTimeouts(): {
  connectionTimeoutMs: number;
  greetingTimeoutMs: number;
  socketTimeoutMs: number;
} {
  loadLocalEnv();
  return {
    connectionTimeoutMs: parsePositiveTimeoutMs(
      "SMTP_CONNECTION_TIMEOUT_MS",
      SMTP_CONNECTION_TIMEOUT_MS,
    ),
    greetingTimeoutMs: parsePositiveTimeoutMs("SMTP_GREETING_TIMEOUT_MS", SMTP_GREETING_TIMEOUT_MS),
    socketTimeoutMs: parsePositiveTimeoutMs("SMTP_SOCKET_TIMEOUT_MS", SMTP_SOCKET_TIMEOUT_MS),
  };
}

/**
 * Returns true only when opt-in SMTP_FORCE_IPV4=true (or "1") is configured.
 * Defaults to false so OS routing handles IPv4, IPv6, and NAT64 automatically.
 */
export function isSmtpForceIpv4Enabled(): boolean {
  loadLocalEnv();
  const flag = getEnvVar("SMTP_FORCE_IPV4").trim().toLowerCase();
  return flag === "true" || flag === "1";
}

/**
 * Returns true when optional SMTP_PREFER_IPV6=true (or "1") is set so IPv6/NAT64
 * addresses are attempted before IPv4 during sequential Happy Eyeballs connection.
 */
export function isSmtpPreferIpv6Enabled(): boolean {
  loadLocalEnv();
  const flag = getEnvVar("SMTP_PREFER_IPV6").trim().toLowerCase();
  return flag === "true" || flag === "1";
}

/**
 * Retrieves SMTP settings from environment variables.
 */
export function getSmtpConfig(): SmtpConfig {
  loadLocalEnv();
  const host = getEnvVar("SMTP_HOST").trim();
  const parsedPort = parseInt(getEnvVar("SMTP_PORT", "465"), 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 465;

  const secureEnv = getEnvVar("SMTP_SECURE").trim().toLowerCase();
  let secure: boolean;
  if (secureEnv === "true" || secureEnv === "1") {
    secure = true;
  } else if (secureEnv === "false" || secureEnv === "0") {
    secure = false;
  } else {
    secure = port === 465;
  }

  const user = getEnvVar("SMTP_USER").trim();
  const pass = getEnvVar("SMTP_PASS").trim();
  let from = getEnvVar("SMTP_FROM").trim();
  const forceIpv4 = isSmtpForceIpv4Enabled();
  const preferIpv6 = isSmtpPreferIpv6Enabled();
  const timeouts = getSmtpTimeouts();

  // If SMTP_FROM is omitted, derive sender from SMTP_USER if available
  if (!from && user) {
    from = user;
  }

  // Ensure RFC 5322 compliance and align sender domain with SMTP_USER's domain
  const userDomain = user.includes("@") ? user.split("@")[1]!.toLowerCase() : "";
  if (from) {
    if (from.includes("<") && from.includes(">")) {
      const match = from.match(/^(.*?)(<([^>]+)>)$/);
      if (match && typeof match[1] === "string" && typeof match[3] === "string") {
        const namePart = match[1].trim().replace(/["']/g, "").trim();
        let emailAddr = match[3].trim();
        const fromDomain = emailAddr.includes("@") ? emailAddr.split("@")[1]!.toLowerCase() : "";
        if (userDomain && fromDomain && fromDomain !== userDomain) {
          console.warn(
            `[EmailService] SMTP_FROM domain (${fromDomain}) does not match SMTP_USER domain (${userDomain}). Aligning sender to SMTP_USER.`,
          );
          emailAddr = user;
        }
        from = namePart ? `"${namePart}" <${emailAddr}>` : emailAddr;
      }
    } else if (from.includes("@")) {
      const fromDomain = from.split("@")[1]!.toLowerCase();
      if (userDomain && fromDomain !== userDomain) {
        console.warn(
          `[EmailService] SMTP_FROM domain (${fromDomain}) does not match SMTP_USER domain (${userDomain}). Aligning sender to SMTP_USER.`,
        );
        from = user;
      }
    }
  }

  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
    forceIpv4,
    preferIpv6,
    connectionTimeoutMs: timeouts.connectionTimeoutMs,
    greetingTimeoutMs: timeouts.greetingTimeoutMs,
    socketTimeoutMs: timeouts.socketTimeoutMs,
  };
}

/**
 * Renders high-quality responsive HTML and plain text templates for 2FA OTP delivery.
 */
export function renderOtpEmailTemplate(options: {
  otp: string;
  userName?: string | undefined;
  expiresInMinutes?: number | undefined;
}): { subject: string; html: string; text: string } {
  const { otp, userName = "Valued Customer", expiresInMinutes = 5 } = options;
  const subject = "HV VERTEX — Your One-Time Two-Step Verification Code";

  const text = [
    `Hello ${userName},`,
    "",
    "You recently requested to sign in to your HV VERTEX account.",
    "",
    `Your One-Time Verification Code is: ${otp}`,
    "",
    `⏱️  This code expires in ${expiresInMinutes} minutes and is single-use.`,
    "",
    "⚠️  SECURITY ADVISORY:",
    "Do NOT share this code with anyone. HV VERTEX representatives will never ask for your verification code.",
    "If you did not request this code, your account credentials may be compromised. Please secure your account immediately.",
    "",
    "— HV VERTEX Security Team",
    "Direct from Manufacturer | Fasteners & Electronic Hardware",
    `${getSiteUrl()} | support@vertex.in`,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${subject}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f4f6f8; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width: 560px; background-color: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);">
          
          <!-- Brand Header -->
          <tr>
            <td style="background-color: #0f172a; padding: 28px 32px; text-align: left;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <span style="font-size: 22px; font-weight: 800; letter-spacing: 1.5px; color: #ffffff; text-transform: uppercase;">HV VERTEX</span>
                    <span style="display: block; font-size: 11px; font-weight: 500; letter-spacing: 0.5px; color: #94a3b8; margin-top: 4px; text-transform: uppercase;">Industrial Fasteners & Electronic Hardware</span>
                  </td>
                  <td align="right">
                    <span style="display: inline-block; background-color: rgba(255, 255, 255, 0.12); color: #38bdf8; font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 9999px; text-transform: uppercase; letter-spacing: 0.5px;">2FA Security</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td style="padding: 36px 32px 28px 32px;">
              <h1 style="margin: 0 0 16px 0; font-size: 20px; font-weight: 700; color: #0f172a;">Two-Step Verification Code</h1>
              <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #475569;">
                Hello <strong>${escapeHtml(userName)}</strong>,<br>
                You recently initiated a sign-in to the HV VERTEX platform. Enter the verification code below to authorize your session:
              </p>

              <!-- Prominent OTP Code Box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin: 24px 0;">
                <tr>
                  <td align="center" style="background-color: #f8fafc; border: 2px dashed #cbd5e1; border-radius: 10px; padding: 22px 16px;">
                    <span style="font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace; font-size: 36px; font-weight: 800; letter-spacing: 10px; color: #0f172a; display: block; margin-left: 10px;">${otp}</span>
                    <span style="display: block; font-size: 12px; font-weight: 600; color: #64748b; margin-top: 10px; letter-spacing: 0.5px;">VALID FOR ${expiresInMinutes} MINUTES</span>
                  </td>
                </tr>
              </table>

              <p style="margin: 0 0 20px 0; font-size: 13px; line-height: 1.5; color: #64748b;">
                ⏱️ This code is single-use and will automatically expire in <strong>${expiresInMinutes} minutes</strong>.
              </p>

              <!-- Security Notice -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #fffbeb; border-left: 4px solid #f59e0b; border-radius: 4px; margin: 24px 0 12px 0;">
                <tr>
                  <td style="padding: 14px 16px;">
                    <strong style="display: block; font-size: 13px; color: #b45309; margin-bottom: 4px;">⚠️ Security Advisory</strong>
                    <span style="font-size: 12px; line-height: 1.5; color: #92400e; display: block;">
                      Never share this code with anyone. HV VERTEX customer service and technical staff will never ask for your verification code.<br>
                      If you did not request this login, please change your password immediately.
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color: #f8fafc; padding: 24px 32px; border-top: 1px solid #e2e8f0; text-align: center;">
              <p style="margin: 0 0 6px 0; font-size: 12px; font-weight: 600; color: #475569;">
                HV VERTEX Industrial Dynamics
              </p>
              <p style="margin: 0 0 12px 0; font-size: 11px; line-height: 1.5; color: #94a3b8;">
                Direct from Manufacturer · Pan-India Dispatch · 100% Quality Assured<br>
                This is an automated security transmission. Please do not reply directly to this email.
              </p>
              <p style="margin: 0; font-size: 11px; color: #94a3b8;">
                Questions? Contact <a href="mailto:support@vertex.in" style="color: #16A34A; text-decoration: none;">support@vertex.in</a>
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

/**
 * Opt-in fallback (used only when SMTP_FORCE_IPV4=true) that resolves an SMTP hostname
 * to an IPv4 literal for SMTP only. Disabled by default so OS routing handles IPv4,
 * IPv6, and NAT64 natively.
 */
export async function resolveSmtpHostIpv4(hostname: string): Promise<string> {
  if (!hostname || net.isIP(hostname) !== 0) {
    return hostname;
  }
  try {
    const res = await dns.promises.lookup(hostname, { family: 4 });
    if (res?.address) return res.address;
  } catch {
    // Fallback to resolve4 if system lookup fails
  }
  try {
    const addrs = await dns.promises.resolve4(hostname);
    if (addrs && addrs.length > 0 && addrs[0]) return addrs[0];
  } catch {
    // Fall back to original hostname if both IPv4 lookups fail
  }
  return hostname;
}

export const SMTP_PER_ADDRESS_CONNECT_TIMEOUT_MS = 5000;

export interface SmtpSocketRequest {
  host?: string | undefined;
  port?: number | string | undefined;
  connectionTimeout?: number | undefined;
  preferIpv6?: boolean | undefined;
}

export type SmtpSocketCallback = (
  err: Error | null,
  socketOptions?: { connection?: net.Socket | undefined; [key: string]: any } | false,
) => void;

export interface ResolvedSmtpAddress {
  address: string;
  family: number;
}

const FAST_CONNECTION_FAILURE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENETUNREACH",
  "EHOSTUNREACH",
]);

const SOCKET_TEARDOWN_NOOP = () => {};

/**
 * Deduplicates OS-resolved addresses and orders them in alternating Happy Eyeballs
 * family sequence (IPv6/IPv4 or IPv4/IPv6). Sets IPv6 first when `preferIpv6` is true
 * or when the OS verbatim order starts with IPv6.
 */
export function orderSmtpAddresses(
  addresses: ResolvedSmtpAddress[],
  preferIpv6: boolean = false,
): ResolvedSmtpAddress[] {
  const unique: ResolvedSmtpAddress[] = [];
  const seen = new Set<string>();
  for (const entry of addresses) {
    if (!entry?.address || seen.has(entry.address)) continue;
    seen.add(entry.address);
    const family = entry.family === 6 || net.isIPv6(entry.address) ? 6 : 4;
    unique.push({ address: entry.address, family });
  }

  const ipv6 = unique.filter((entry) => entry.family === 6);
  const ipv4 = unique.filter((entry) => entry.family === 4);

  const startWithIpv6 = preferIpv6 && ipv6.length > 0 ? true : unique[0]?.family === 6;

  const primary = startWithIpv6 ? ipv6 : ipv4;
  const secondary = startWithIpv6 ? ipv4 : ipv6;

  const interleaved: ResolvedSmtpAddress[] = [];
  const maxLen = Math.max(primary.length, secondary.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < primary.length) interleaved.push(primary[i]!);
    if (i < secondary.length) interleaved.push(secondary[i]!);
  }
  return interleaved;
}

/**
 * Custom Nodemailer `getSocket` connector that resolves the SMTP hostname via OS
 * `dns.lookup(host, { all: true, verbatim: true })` and tries addresses sequentially
 * in alternating IPv6/IPv4 Happy Eyeballs order (at least 5000 ms per address within
 * overall `connectionTimeout`), destroying failed sockets and clearing all timers.
 */
export function connectSmtpSocketWithOsLookup(
  socketOpts: SmtpSocketRequest,
  callback: SmtpSocketCallback,
): void {
  const targetHost = (socketOpts.host || "").trim();
  if (!targetHost || net.isIP(targetHost) !== 0) {
    setImmediate(() => callback(null, false));
    return;
  }

  const targetPort = Number(socketOpts.port) || 587;
  const totalTimeoutMs =
    Number(socketOpts.connectionTimeout) || getSmtpTimeouts().connectionTimeoutMs;
  const preferIpv6 = socketOpts.preferIpv6 ?? isSmtpPreferIpv6Enabled();
  const overallDeadline = Date.now() + totalTimeoutMs;

  let settled = false;
  let activeSocket: net.Socket | null = null;
  let activeCleanup: (() => void) | null = null;
  let attemptTimer: ReturnType<typeof setTimeout> | null = null;
  let overallTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (attemptTimer) {
      clearTimeout(attemptTimer);
      attemptTimer = null;
    }
    if (overallTimer) {
      clearTimeout(overallTimer);
      overallTimer = null;
    }
  };

  const teardownActiveSocket = () => {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }
    if (activeSocket) {
      const sock = activeSocket;
      activeSocket = null;
      try {
        sock.setTimeout(0);
        sock.on("error", SOCKET_TEARDOWN_NOOP);
        sock.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
  };

  const finishError = (err: Error & { code?: string; command?: string }) => {
    if (settled) return;
    settled = true;
    clearTimers();
    teardownActiveSocket();
    callback(err);
  };

  overallTimer = setTimeout(() => {
    finishError(
      Object.assign(new Error(`Connection timeout after ${totalTimeoutMs}ms`), {
        code: "ETIMEDOUT",
        command: "CONN",
      }),
    );
  }, totalTimeoutMs);

  (dns.lookup as any)(
    targetHost,
    { all: true, verbatim: true },
    (
      lookupErr: NodeJS.ErrnoException | null,
      rawAddresses: dns.LookupAddress[] | string | undefined,
    ) => {
      if (settled) return;

      const addressList: ResolvedSmtpAddress[] = Array.isArray(rawAddresses)
        ? rawAddresses.map((entry) => ({
            address: String(entry?.address || ""),
            family: Number(entry?.family) || (net.isIPv6(String(entry?.address || "")) ? 6 : 4),
          }))
        : typeof rawAddresses === "string" && rawAddresses
          ? [{ address: rawAddresses, family: net.isIPv6(rawAddresses) ? 6 : 4 }]
          : [];

      const ordered = orderSmtpAddresses(addressList, preferIpv6);

      if (lookupErr || ordered.length === 0) {
        const msg = lookupErr?.message || `Could not resolve SMTP host ${targetHost}`;
        finishError(Object.assign(new Error(msg), { code: "EDNS", command: "CONN" }));
        return;
      }

      const perAddressBudgetMs = Math.max(
        SMTP_PER_ADDRESS_CONNECT_TIMEOUT_MS,
        Math.floor(totalTimeoutMs / ordered.length),
      );
      const failures: Array<{ address: string; family: number; code: string; message: string }> =
        [];

      const tryNext = (index: number) => {
        if (settled) return;

        if (index >= ordered.length) {
          const allFast =
            failures.length > 0 && failures.every((f) => FAST_CONNECTION_FAILURE_CODES.has(f.code));
          const finalCode = allFast
            ? failures[0]!.code
            : failures.some((f) => f.code === "ETIMEDOUT")
              ? "ETIMEDOUT"
              : failures[0]?.code || "ESOCKET";
          const summary =
            failures.map((f) => `${f.address}: ${f.code}`).join("; ") ||
            `Failed to connect to ${targetHost}:${targetPort}`;
          finishError(Object.assign(new Error(summary), { code: finalCode, command: "CONN" }));
          return;
        }

        const remainingMs = overallDeadline - Date.now();
        if (remainingMs <= 0) {
          finishError(
            Object.assign(new Error(`Connection timeout after ${totalTimeoutMs}ms`), {
              code: "ETIMEDOUT",
              command: "CONN",
            }),
          );
          return;
        }

        const candidate = ordered[index]!;
        const attemptTimeoutMs = Math.min(remainingMs, perAddressBudgetMs);
        let attemptDone = false;

        const sock = net.connect({
          host: candidate.address,
          port: targetPort,
          family: candidate.family,
        });
        activeSocket = sock;

        const cleanupListeners = () => {
          sock.removeListener("connect", onConnect);
          sock.removeListener("error", onAttemptError);
          sock.removeListener("close", onAttemptClose);
        };
        activeCleanup = cleanupListeners;

        const failAttempt = (rawCode: string, message: string) => {
          if (attemptDone || settled) return;
          attemptDone = true;
          if (attemptTimer) {
            clearTimeout(attemptTimer);
            attemptTimer = null;
          }
          teardownActiveSocket();

          const upper = rawCode.toUpperCase();
          const normalizedCode =
            upper === "ETIMEDOUT"
              ? "ETIMEDOUT"
              : FAST_CONNECTION_FAILURE_CODES.has(upper)
                ? upper
                : "ESOCKET";
          failures.push({
            address: candidate.address,
            family: candidate.family,
            code: normalizedCode,
            message,
          });
          tryNext(index + 1);
        };

        const onConnect = () => {
          if (attemptDone || settled) return;
          attemptDone = true;
          settled = true;
          cleanupListeners();
          activeCleanup = null;
          activeSocket = null;
          clearTimers();
          sock.setTimeout(0);
          sock.pause();
          callback(null, { connection: sock });
        };

        const onAttemptError = (err: NodeJS.ErrnoException) => {
          failAttempt(String(err?.code || "ESOCKET"), err?.message || "Socket connect error");
        };

        const onAttemptClose = () => {
          failAttempt("ECONNRESET", "Socket closed before connect");
        };

        attemptTimer = setTimeout(() => {
          failAttempt(
            "ETIMEDOUT",
            `Connect timeout after ${attemptTimeoutMs}ms (${candidate.address})`,
          );
        }, attemptTimeoutMs);

        sock.once("connect", onConnect);
        sock.once("error", onAttemptError);
        sock.once("close", onAttemptClose);
      };

      tryNext(0);
    },
  );
}

export interface SmtpTransportOverride {
  host?: string | undefined;
  port?: number | undefined;
  secure?: boolean | undefined;
}

const PRE_AUTH_SMTP_COMMANDS = new Set(["", "CONN", "EHLO", "HELO", "STARTTLS", "API"]);

/**
 * Builds the transporter cache key so changing host, resolved IP, port, TLS mode,
 * IPv6 preference, pool mode, or timeout configuration always isolates and reuses
 * the matching transport.
 */
export function getTransporterCacheKey(opts: {
  host: string;
  connectHost?: string | undefined;
  port: number;
  secure: boolean;
  preferIpv6?: boolean | undefined;
  pool?: boolean | undefined;
  connectionTimeoutMs?: number | undefined;
  greetingTimeoutMs?: number | undefined;
  socketTimeoutMs?: number | undefined;
}): string {
  const poolFlag = opts.pool ?? true;
  const ipv6Flag = opts.preferIpv6 ?? false;
  const cTimeout = opts.connectionTimeoutMs ?? SMTP_CONNECTION_TIMEOUT_MS;
  const gTimeout = opts.greetingTimeoutMs ?? SMTP_GREETING_TIMEOUT_MS;
  const sTimeout = opts.socketTimeoutMs ?? SMTP_SOCKET_TIMEOUT_MS;
  return `${opts.host}|${opts.connectHost || opts.host}|${opts.port}|${opts.secure}|v6=${ipv6Flag}|pool=${poolFlag}|${cTimeout}/${gTimeout}/${sTimeout}`;
}

/**
 * Returns the alternate SMTP port/TLS pair for pre-auth connection recovery (587 <-> 465).
 */
export function getAlternateSmtpTarget(port: number): { port: number; secure: boolean } | null {
  if (port === 587) {
    return { port: 465, secure: true };
  }
  if (port === 465) {
    return { port: 587, secure: false };
  }
  return null;
}

/**
 * Returns true ONLY for fast pre-auth connection failures (`ECONNREFUSED`, `ECONNRESET`,
 * `ENETUNREACH`, `EHOSTUNREACH`) before SMTP authentication or message transmission
 * (`MAIL FROM` / `RCPT TO` / `DATA`) has started. Never retries after timeouts (`ETIMEDOUT`
 * or "Greeting never received"), authentication failures (`EAUTH`), or send start.
 */
export function isPreAuthConnectionFailure(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return false;
  }
  if (isQuotaExceededError(err)) {
    return false;
  }

  const errObj = err as {
    code?: unknown;
    errno?: unknown;
    command?: unknown;
    message?: unknown;
    response?: unknown;
    responseCode?: unknown;
    stage?: unknown;
  };

  const code = String(errObj.code ?? "")
    .toUpperCase()
    .trim();
  const errno = String(errObj.errno ?? "")
    .toUpperCase()
    .trim();
  const command = String(errObj.command ?? "")
    .toUpperCase()
    .trim();
  const rawMessage = String(errObj.message ?? "");
  const message = rawMessage.toLowerCase();
  const response = String(errObj.response ?? "").toLowerCase();
  const stage = String(errObj.stage ?? "")
    .toLowerCase()
    .trim();
  const responseCode =
    typeof errObj.responseCode === "number"
      ? errObj.responseCode
      : Number(errObj.responseCode || 0);

  if (code === "EAUTH" || responseCode === 535) {
    return false;
  }
  if (
    stage &&
    stage !== "connect" &&
    stage !== "connection" &&
    stage !== "greeting" &&
    stage !== "starttls"
  ) {
    return false;
  }
  if (!PRE_AUTH_SMTP_COMMANDS.has(command)) {
    return false;
  }
  if (
    !command &&
    (responseCode >= 250 ||
      message.includes("authentication failed") ||
      response.includes("authentication failed"))
  ) {
    return false;
  }

  if (
    code === "ETIMEDOUT" ||
    message.includes("greeting never received") ||
    message.includes("timed out") ||
    message.includes("timeout")
  ) {
    return false;
  }

  if (FAST_CONNECTION_FAILURE_CODES.has(code) || FAST_CONNECTION_FAILURE_CODES.has(errno)) {
    return true;
  }

  // Handle wrapped Nodemailer socket errors when the original fast error code appears in message
  if (code === "ESOCKET" || code === "ECONNECTION") {
    return /\b(ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH)\b/i.test(rawMessage);
  }

  return false;
}

/**
 * Builds pooled Nodemailer SMTP transport options for implicit TLS (465) or STARTTLS (587).
 * Connects by hostname with OS `dns.lookup` (`getSocket`) by default so IPv4/IPv6/NAT64
 * routing works, while keeping `tls.servername` set to the configured hostname even if
 * `SMTP_FORCE_IPV4=true` overrides `connectHost` to an IPv4 literal.
 */
export function buildSmtpTransportOptions(
  config: {
    host: string;
    port: number;
    secure: boolean;
    user?: string | undefined;
    pass?: string | undefined;
    connectionTimeoutMs?: number | undefined;
    greetingTimeoutMs?: number | undefined;
    socketTimeoutMs?: number | undefined;
  },
  connectHost?: string | undefined,
) {
  const effectiveConnectHost = connectHost || config.host;
  const isHostname = Boolean(config.host && net.isIP(config.host) === 0);
  const usesHostnameConnect = Boolean(effectiveConnectHost && net.isIP(effectiveConnectHost) === 0);
  const tlsOptions: { servername?: string; minVersion?: "TLSv1.2" } = {};
  if (isHostname) {
    tlsOptions.servername = config.host;
  }
  if (!config.secure) {
    tlsOptions.minVersion = "TLSv1.2";
  }

  const defaultTimeouts = getSmtpTimeouts();
  const connectionTimeout = config.connectionTimeoutMs ?? defaultTimeouts.connectionTimeoutMs;
  const greetingTimeout = config.greetingTimeoutMs ?? defaultTimeouts.greetingTimeoutMs;
  const socketTimeout = config.socketTimeoutMs ?? defaultTimeouts.socketTimeoutMs;

  return {
    pool: true as const,
    maxConnections: SMTP_POOL_MAX_CONNECTIONS,
    maxMessages: SMTP_POOL_MAX_MESSAGES,
    host: effectiveConnectHost,
    port: config.port,
    secure: config.secure,
    ...(!config.secure ? { requireTLS: true } : {}),
    ...(config.user && config.pass ? { auth: { user: config.user, pass: config.pass } } : {}),
    ...(Object.keys(tlsOptions).length > 0 ? { tls: tlsOptions } : {}),
    ...(usesHostnameConnect ? { getSocket: connectSmtpSocketWithOsLookup } : {}),
    connectionTimeout,
    greetingTimeout,
    socketTimeout,
  };
}

/**
 * Returns or creates a cached pooled Nodemailer Transporter keyed by host, connectHost,
 * port, secure, pool mode, and timeout settings.
 */
export function getTransporter(
  resolvedHostOverride?: string | undefined,
  configOverride?: SmtpTransportOverride | undefined,
): Transporter | null {
  if (customTransporter) {
    return customTransporter;
  }

  const config = getSmtpConfig();
  const effectiveHost = (configOverride?.host ?? config.host).trim();
  if (!effectiveHost) {
    return null;
  }

  const effectivePort = configOverride?.port ?? config.port;
  const effectiveSecure = configOverride?.secure ?? config.secure;
  const connectHost = resolvedHostOverride || effectiveHost;

  const cacheKey = getTransporterCacheKey({
    host: effectiveHost,
    connectHost,
    port: effectivePort,
    secure: effectiveSecure,
    preferIpv6: config.preferIpv6,
    pool: true,
    connectionTimeoutMs: config.connectionTimeoutMs,
    greetingTimeoutMs: config.greetingTimeoutMs,
    socketTimeoutMs: config.socketTimeoutMs,
  });

  const cached = transporterCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const transportOptions = buildSmtpTransportOptions(
    {
      host: effectiveHost,
      port: effectivePort,
      secure: effectiveSecure,
      user: config.user,
      pass: config.pass,
      connectionTimeoutMs: config.connectionTimeoutMs,
      greetingTimeoutMs: config.greetingTimeoutMs,
      socketTimeoutMs: config.socketTimeoutMs,
    },
    connectHost,
  );

  const transporter = nodemailer.createTransport(transportOptions);
  transporterCache.set(cacheKey, transporter);
  return transporter;
}

/**
 * Unified transactional email input options.
 */
export interface TransactionalEmailInput {
  to: string;
  subject: string;
  html: string;
  text?: string | undefined;
  headers?: Record<string, string> | undefined;
  tag?: string | undefined;
  from?: string | undefined;
}

/**
 * Sends transactional email via Resend HTTP REST API.
 */
export async function sendViaResend(options: TransactionalEmailInput): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const masked = maskEmail(cleanTo);
  const config = getResendConfig();
  const apiKey = config?.apiKey || (process.env["RESEND_API_KEY"] || "").trim();
  const from = options.from || config?.from || "HV VERTEX <hr@hvvertex.in>";

  if (!apiKey) {
    return {
      success: false,
      transport: "RESEND",
      provider: "RESEND",
      recipientMasked: masked,
      error: "Resend API key is not configured.",
    };
  }

  try {
    const payload: {
      from: string;
      to: string[];
      subject: string;
      html: string;
      text?: string;
      headers?: Record<string, string>;
      tags?: Array<{ name: string; value: string }>;
    } = {
      from,
      to: [cleanTo],
      subject: options.subject,
      html: options.html,
    };
    if (options.text) payload.text = options.text;
    if (options.headers) payload.headers = options.headers;
    if (options.tag) payload.tags = [{ name: "category", value: options.tag }];

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const data: any = await response.json().catch(() => ({}));

    if (!response.ok) {
      const isQuota = response.status === 429 || isQuotaExceededError(data?.message);
      const senderDomain = extractEmailDomain(from) || "hvvertex.in";
      let detailedError =
        data?.message || data?.name || response.statusText || `HTTP ${response.status} error`;
      if (response.status === 403 && detailedError.toLowerCase().includes("domain")) {
        detailedError += ` (Ensure domain ${senderDomain} is verified at https://resend.com/domains, or use RESEND_FROM="HV VERTEX <onboarding@resend.dev>" to send test emails to your Resend account email)`;
      }
      console.error(
        `[EmailService] Resend API rejected send (HTTP ${response.status}) for ${masked}: ${detailedError}`,
      );
      return {
        success: false,
        transport: "RESEND",
        provider: "RESEND",
        recipientMasked: masked,
        quotaExceeded: isQuota,
        error: `Resend error (${response.status}): ${detailedError}`,
      };
    }

    console.log(
      `[EmailService] Resend email dispatched successfully to ${masked}. Message-ID: ${data.id}`,
    );
    return {
      success: true,
      transport: "RESEND",
      provider: "RESEND",
      recipientMasked: masked,
      messageId: data.id,
      accepted: [cleanTo],
    };
  } catch (err: any) {
    const isQuota = isQuotaExceededError(err);
    console.error(`[EmailService] Resend HTTP fetch failed for ${masked}:`, err?.message || err);
    return {
      success: false,
      transport: "RESEND",
      provider: "RESEND",
      recipientMasked: masked,
      quotaExceeded: isQuota,
      error: `Resend HTTP failure: ${err?.message || String(err)}`,
    };
  }
}

/**
 * Sends transactional email via SMTP (using Nodemailer).
 */
export async function sendViaSmtp(options: TransactionalEmailInput): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const masked = maskEmail(cleanTo);

  // Check circuit breaker first
  if (isSmtpQuotaCircuitBreakerActive()) {
    console.warn(
      `[EmailService] SMTP circuit breaker is ACTIVE. Fast-failing dispatch to ${masked}.`,
    );
    return {
      success: false,
      transport: "SMTP",
      provider: "SMTP",
      recipientMasked: masked,
      quotaExceeded: true,
      error: `SMTP sending limit exceeded. Circuit breaker active until ${new Date(smtpCircuitBreaker.exhaustedUntil).toISOString()}.`,
    };
  }

  const config = getSmtpConfig();
  const resolvedHost =
    !customTransporter && config.forceIpv4 ? await resolveSmtpHostIpv4(config.host) : config.host;
  let activePort = config.port;
  let activeSecure = config.secure;
  const transporter = getTransporter(resolvedHost, {
    port: activePort,
    secure: activeSecure,
  });
  if (!transporter) {
    return {
      success: false,
      transport: "SMTP",
      provider: "SMTP",
      recipientMasked: masked,
      error: "SMTP transporter is not configured.",
    };
  }

  try {
    const from = (
      options.from ||
      config.from ||
      config.user ||
      (customTransporter ? "no-reply@test.local" : "")
    ).trim();
    if (!from) {
      return {
        success: false,
        transport: "SMTP",
        provider: "SMTP",
        recipientMasked: masked,
        error: "SMTP_FROM (or SMTP_USER) is not configured in environment.",
      };
    }

    const envelopeMatch = from.match(/<([^>]+)>/);
    const envelopeFrom = (envelopeMatch?.[1] || from).trim();
    const mailOptions = {
      from,
      to: cleanTo,
      envelope: envelopeFrom ? { from: envelopeFrom, to: cleanTo } : undefined,
      subject: options.subject,
      text: options.text || "",
      html: options.html,
      headers: options.headers,
    };

    console.log(
      `[EmailService] Sending email to ${masked} via provider=SMTP (host=${config.host || "custom"}, connectHost=${resolvedHost || "custom"}, port=${activePort}, secure=${activeSecure}, forceIpv4=${Boolean(config.forceIpv4)}).`,
    );

    let info;
    try {
      info = await transporter.sendMail(mailOptions);
    } catch (primaryErr: any) {
      const alternate = !customTransporter ? getAlternateSmtpTarget(activePort) : null;
      if (!alternate || !isPreAuthConnectionFailure(primaryErr)) {
        throw primaryErr;
      }

      const primaryCode = primaryErr?.code || "UNKNOWN";
      const primaryCommand = primaryErr?.command || "CONN";
      console.warn(
        `[EmailService] SMTP pre-auth connection failure on port=${activePort} (secure=${activeSecure}, code=${primaryCode}, command=${primaryCommand}). Retrying once on alternate port=${alternate.port} (secure=${alternate.secure}).`,
      );

      const altTransporter = getTransporter(resolvedHost, {
        port: alternate.port,
        secure: alternate.secure,
      });
      if (!altTransporter) {
        throw primaryErr;
      }

      activePort = alternate.port;
      activeSecure = alternate.secure;
      info = await altTransporter.sendMail(mailOptions);
    }

    console.log(
      `[EmailService] SMTP email dispatched successfully to ${masked} via port=${activePort} (secure=${activeSecure}). Message-ID: ${info.messageId}`,
    );
    return {
      success: true,
      transport: customTransporter ? "MOCK" : "SMTP",
      provider: "SMTP",
      recipientMasked: masked,
      messageId: info.messageId,
      smtpResponse: info.response,
      accepted: info.accepted ? info.accepted.map(String) : undefined,
    };
  } catch (err: any) {
    const isQuota = isQuotaExceededError(err);
    const errCode = err?.code || "UNKNOWN";
    const errRespCode = err?.responseCode ? String(err.responseCode) : "N/A";
    const errResponse = err?.response || err?.message || "SMTP connection failure";
    const errMessageLower = String(err?.message || "").toLowerCase();
    const isTimeoutOrSlowGreeting =
      errCode === "ETIMEDOUT" ||
      errMessageLower.includes("greeting never received") ||
      errMessageLower.includes("timed out") ||
      errMessageLower.includes("timeout");
    const isFastConnectionFailure = !isTimeoutOrSlowGreeting && isPreAuthConnectionFailure(err);
    const isDnsError = errCode === "EDNS";

    if (isQuota) {
      tripSmtpCircuitBreaker(`SMTP quota/rate limit error (${errCode} / ${errRespCode})`);
      console.error(
        `[EmailService] SMTP sending limit exceeded for ${masked} (code=${errCode}, responseCode=${errRespCode}, response=${errResponse}). Circuit breaker TRIPPED.`,
      );
    } else if (isTimeoutOrSlowGreeting) {
      console.error(
        `[EmailService] Mail server slow to respond (host=${config.host}, port=${activePort}, secure=${activeSecure}, code=${errCode}, command=${err?.command || "CONN"}, response=${errResponse}).`,
      );
    } else if (isFastConnectionFailure || isDnsError) {
      console.error(
        `[EmailService] Network/DNS problem reaching SMTP host, not a credentials issue (host=${config.host}, port=${activePort}, secure=${activeSecure}, code=${errCode}, response=${errResponse}).`,
      );
    } else {
      console.error(
        `[EmailService] SMTP delivery failed to ${masked} (port=${activePort}, code=${errCode}, responseCode=${errRespCode}, response=${errResponse}).`,
      );
    }

    return {
      success: false,
      transport: customTransporter ? "MOCK" : "SMTP",
      provider: "SMTP",
      recipientMasked: masked,
      quotaExceeded: isQuota,
      error:
        process.env["NODE_ENV"] === "production"
          ? "Unable to send verification email at the moment. Please try again later."
          : isTimeoutOrSlowGreeting
            ? `The mail server (${config.host}:${activePort}) was slow to respond and did not finish in time. Please try again in a moment.`
            : isFastConnectionFailure
              ? `Could not connect to the SMTP server on port ${activePort} (${errCode}). Check your network or try the other port (587 or 465).`
              : isDnsError
                ? `Network/DNS problem reaching SMTP host (${config.host}:${activePort}, ${errCode}), not a credentials issue: ${errResponse}`
                : `SMTP delivery failed (${errCode}): ${errResponse}`,
    };
  }
}

/**
 * Unified transactional email dispatcher supporting Resend HTTP REST API,
 * SMTP with quota circuit breaking, automated test mocks, and graceful fallback.
 */
export async function dispatchTransactionalEmail(
  options: TransactionalEmailInput,
): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const masked = maskEmail(cleanTo);

  // Validate destination email structure
  if (!cleanTo || !cleanTo.includes("@") || !cleanTo.includes(".")) {
    return {
      success: false,
      transport: "SMTP",
      provider: "SMTP",
      recipientMasked: masked || "unknown",
      error: "Invalid destination email address.",
    };
  }

  // Priority 1: Mock transporter injected for tests
  if (customTransporter) {
    return sendViaSmtp(options);
  }

  loadLocalEnv();
  const providerMode = resolveConfiguredEmailProviderMode();
  validateResendProviderConfig(providerMode);
  const resend = getResendConfig();
  const smtp = getSmtpConfig();

  // Mode 1: Explicit Resend Mode (EMAIL_PROVIDER=resend) - Strict Resend Enforced
  if (providerMode === "resend") {
    if (!resend) {
      return {
        success: false,
        transport: "RESEND",
        provider: "RESEND",
        recipientMasked: masked,
        error:
          "RESEND_API_KEY is not configured in .env. Please configure RESEND_API_KEY or set EMAIL_PROVIDER=auto / EMAIL_PROVIDER=smtp.",
      };
    }
    return await sendViaResend(options);
  }

  // Mode 2: Explicit SMTP Mode (EMAIL_PROVIDER=smtp) - Strict SMTP Enforced
  if (providerMode === "smtp") {
    console.log(`[EmailService] Provider mode=SMTP selected for ${masked}.`);
    const missingVars: string[] = [];
    if (!smtp.host) missingVars.push("SMTP_HOST");
    if (!smtp.user) missingVars.push("SMTP_USER");
    if (!smtp.pass) missingVars.push("SMTP_PASS");

    if (missingVars.length > 0) {
      const errMsg = `Missing required SMTP environment variable(s) when EMAIL_PROVIDER=smtp: ${missingVars.join(", ")}.`;
      console.error(`[EmailService] ${errMsg}`);
      return {
        success: false,
        transport: "SMTP",
        provider: "SMTP",
        recipientMasked: masked,
        error: errMsg,
      };
    }
    return await sendViaSmtp(options);
  }

  // Mode 3: Auto Mode (EMAIL_PROVIDER=auto)
  if (resend) {
    console.log(`[EmailService] Provider mode=AUTO attempting RESEND for ${masked}.`);
    const resendResult = await sendViaResend(options);
    if (resendResult.success) {
      return resendResult;
    }
    console.warn(
      `[EmailService] Resend failed in auto mode (${resendResult.error}). Attempting SMTP fallback for ${masked}...`,
    );
  }

  // If Resend failed or is not configured, attempt SMTP
  if (smtp.host) {
    if (isSmtpQuotaCircuitBreakerActive()) {
      return {
        success: false,
        transport: "SMTP",
        provider: "SMTP",
        recipientMasked: masked,
        quotaExceeded: true,
        error:
          "SMTP sending quota or rate limit exceeded. Circuit breaker is active; please retry later or check your SMTP provider limits.",
      };
    }
    return sendViaSmtp(options);
  }

  // In production, reject if no real email transport is functional
  const isProd = getEnvVar("NODE_ENV") === "production";
  if (isProd) {
    return {
      success: false,
      transport: "DEV_LOGGER",
      provider: "DEV_LOGGER",
      recipientMasked: masked,
      error:
        "No live email transport is configured or operational. Please configure RESEND_API_KEY or SMTP credentials in your environment variables.",
    };
  }

  // Development / Local Logger Fallback when in development or tests with no credentials
  const messageId = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  console.log(
    `[EmailService] [DEV_LOGGER] Transactional email dispatched to: ${masked} [Subject: ${options.subject}]`,
  );

  return {
    success: true,
    transport: "DEV_LOGGER",
    provider: "DEV_LOGGER",
    recipientMasked: masked,
    messageId,
  };
}

/**
 * Sends an OTP email to the user's verified registered email address.
 */
export async function sendOtpEmail(options: SendOtpEmailOptions): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const masked = maskEmail(cleanTo);

  // Validate destination email structure
  if (!cleanTo || !cleanTo.includes("@") || !cleanTo.includes(".")) {
    return {
      success: false,
      transport: "SMTP",
      recipientMasked: masked || "unknown",
      error: "Invalid destination email address.",
    };
  }

  const { subject, html, text } = renderOtpEmailTemplate({
    otp: options.otp,
    userName: options.userName,
    expiresInMinutes: options.expiresInMinutes || 5,
  });

  return dispatchTransactionalEmail({
    to: cleanTo,
    subject,
    html,
    text,
    headers: {
      "X-Entity-Ref-ID": options.challengeId || String(Date.now()),
      "X-Priority": "1", // High priority security email
    },
    tag: "auth-otp",
  });
}

/**
 * Verifies SMTP connectivity and credentials.
 */
export async function verifySmtpConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string | undefined;
}> {
  const config = getSmtpConfig();
  if (!config.host) {
    return { configured: false, connected: false, error: "SMTP_HOST is not configured." };
  }

  const resolvedHost =
    !customTransporter && config.forceIpv4 ? await resolveSmtpHostIpv4(config.host) : config.host;
  const transporter = getTransporter(resolvedHost);
  if (!transporter) {
    return { configured: true, connected: false, error: "Could not create SMTP transporter." };
  }

  try {
    await transporter.verify();
    return { configured: true, connected: true };
  } catch (err: any) {
    return {
      configured: true,
      connected: false,
      error: err?.message || "SMTP verification failed.",
    };
  }
}

/**
 * Sends a customer registration verification OTP.
 */
export async function sendRegistrationOtpEmail(options: {
  to: string;
  otp: string;
  userName?: string;
}): Promise<EmailSendResult> {
  return sendOtpEmail({
    to: options.to,
    otp: options.otp,
    userName: options.userName || "Valued Customer",
    expiresInMinutes: 10,
  });
}

/**
 * Sends an administrative authentication OTP code.
 */
export async function sendAdminAuthOtpEmail(options: {
  to: string;
  otp: string;
  userName?: string;
  challengeId?: string;
}): Promise<EmailSendResult> {
  return sendOtpEmail({
    to: options.to,
    otp: options.otp,
    userName: options.userName || "Administrator",
    challengeId: options.challengeId,
    expiresInMinutes: 5,
  });
}

/**
 * Sends a password reset verification or link email.
 */
export async function sendPasswordResetEmail(options: {
  to: string;
  otp?: string;
  resetUrl?: string;
  userName?: string;
}): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const userName = options.userName || "Valued Customer";
  const subject = "HV VERTEX — Password Reset Request";

  const text = [
    `Hello ${userName},`,
    "",
    "We received a request to reset the password for your HV VERTEX account.",
    options.otp ? `Your Password Reset Code is: ${options.otp} (valid for 15 minutes)` : "",
    options.resetUrl
      ? `Click the following link to choose a new password: ${options.resetUrl}`
      : "",
    "",
    "If you did not request this, please ignore this email. Your current password remains secure.",
    "",
    "— HV VERTEX Security Team",
  ]
    .filter(Boolean)
    .join("\n");

  const html = `<div style="font-family: sans-serif; max-width: 560px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px;">
    <h2 style="color: #0f172a;">HV VERTEX — Password Reset</h2>
    <p>Hello <strong>${escapeHtml(userName)}</strong>,</p>
    <p>We received a request to reset your password. Use the code below to complete the reset:</p>
    ${options.otp ? `<div style="font-size: 32px; font-weight: bold; letter-spacing: 6px; padding: 16px; background: #f8fafc; text-align: center; border-radius: 6px;">${escapeHtml(options.otp)}</div>` : ""}
    ${options.resetUrl ? `<p><a href="${escapeHtml(options.resetUrl)}" style="display: inline-block; padding: 10px 20px; background: #0f172a; color: #fff; text-decoration: none; border-radius: 6px;">Reset Password</a></p>` : ""}
    <p style="font-size: 12px; color: #64748b; margin-top: 24px;">If you did not request this, you can safely ignore this email.</p>
  </div>`;

  return dispatchTransactionalEmail({
    to: cleanTo,
    subject,
    html,
    text,
    tag: "password-reset",
  });
}

/**
 * Sends order placement and status update notifications.
 */
export async function sendOrderNotificationEmail(options: {
  to: string;
  orderNumber: string;
  customerName: string;
  totalAmount: number;
  status: string;
  itemsCount: number;
  paymentMethod?: string;
}): Promise<EmailSendResult> {
  const siteUrl = getSiteUrl();
  const cleanTo = (options.to || "").trim().toLowerCase();
  const subject = `HV VERTEX Order Confirmation — #${options.orderNumber}`;

  const text = [
    `Hello ${options.customerName},`,
    "",
    `Thank you for your order with HV VERTEX!`,
    `Order Number: #${options.orderNumber}`,
    `Order Status: ${options.status}`,
    `Total Amount: INR ${options.totalAmount.toFixed(2)}`,
    `Total Items: ${options.itemsCount}`,
    options.paymentMethod ? `Payment Method: ${options.paymentMethod}` : "",
    "",
    `We are processing your order for immediate dispatch. Track your shipment at ${siteUrl}/orders`,
    "",
    "— HV VERTEX Orders Team",
  ]
    .filter(Boolean)
    .join("\n");

  const html = `<div style="font-family: sans-serif; max-width: 560px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px;">
    <h2 style="color: #0f172a;">HV VERTEX Order Confirmation</h2>
    <p>Hello <strong>${escapeHtml(options.customerName)}</strong>,</p>
    <p>Thank you for choosing HV VERTEX. Your order has been placed successfully:</p>
    <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
      <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Order Number:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">#${escapeHtml(options.orderNumber)}</td></tr>
      <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Status:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${escapeHtml(options.status)}</td></tr>
      <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Total Amount:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">INR ${options.totalAmount.toFixed(2)}</td></tr>
      <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Items:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${options.itemsCount} item(s)</td></tr>
    </table>
    <p style="font-size: 13px; color: #475569;">Track your shipment anytime in your <a href="${escapeHtml(siteUrl)}/account" style="color: #16A34A;">Account Dashboard</a>.</p>
  </div>`;

  return dispatchTransactionalEmail({
    to: cleanTo,
    subject,
    html,
    text,
    tag: "order-confirmation",
  });
}

/**
 * Sends a payment receipt email confirming successful capture through Cashfree PG.
 */
export async function sendPaymentSuccessEmail(options: {
  to: string;
  orderNumber: string;
  customerName: string;
  amount: number;
  paymentMethod: string;
  transactionReference: string;
  paidAt?: string | undefined;
}): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const subject = `Payment Received — HV VERTEX Order #${options.orderNumber}`;

  const text = [
    `Hello ${options.customerName},`,
    "",
    `We have successfully received your payment for HV VERTEX Order #${options.orderNumber}.`,
    "",
    `Amount Paid: INR ${options.amount.toFixed(2)}`,
    `Payment Method: ${options.paymentMethod}`,
    `Transaction Reference / UTR: ${options.transactionReference}`,
    options.paidAt ? `Payment Timestamp: ${options.paidAt}` : "",
    "",
    "Your order is now verified and has been queued for immediate priority packing and dispatch.",
    `View your order details anytime at: ${getSiteUrl()}/orders`,
    "",
    "— HV VERTEX Accounts & Logistics",
  ]
    .filter(Boolean)
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding: 40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width: 560px; background-color: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);">
          <tr>
            <td style="background-color: #0f172a; padding: 24px 32px;">
              <span style="font-size: 20px; font-weight: 800; letter-spacing: 1.5px; color: #ffffff; text-transform: uppercase;">HV VERTEX</span>
              <span style="display: block; font-size: 11px; color: #94a3b8; margin-top: 4px; text-transform: uppercase;">Official Payment Receipt</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px;">
              <div style="background-color: #E1F5E0; border-left: 4px solid #16A34A; border-radius: 4px; padding: 14px 16px; margin-bottom: 24px;">
                <strong style="color: #05893E; font-size: 15px;">✓ Payment Confirmed Successfully</strong>
                <p style="margin: 4px 0 0 0; font-size: 13px; color: #05893E;">Your payment has been verified by Cashfree Payment Gateway.</p>
              </div>
              <p style="font-size: 15px; color: #334155; margin-bottom: 20px;">
                Hello <strong>${escapeHtml(options.customerName)}</strong>,<br>
                Thank you for your business. We have received your payment for Order <strong>#${escapeHtml(options.orderNumber)}</strong>.
              </p>
              <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Order Number:</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">#${escapeHtml(options.orderNumber)}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Amount Paid:</td><td style="padding: 10px 0; text-align: right; font-weight: 700; color: #16A34A;">INR ${options.amount.toFixed(2)}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Payment Method:</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">${escapeHtml(options.paymentMethod)}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Transaction Reference / UTR:</td><td style="padding: 10px 0; text-align: right; font-family: monospace; font-size: 12px;">${escapeHtml(options.transactionReference)}</td></tr>
              </table>
              <p style="font-size: 13px; color: #64748b; margin-top: 24px;">Your order has been queued for warehouse packing. You will receive dispatch tracking updates via email and SMS.</p>
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; padding: 20px 32px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 11px; color: #94a3b8;">
              HV VERTEX Industrial Dynamics · Direct from Manufacturer · Support: support@vertex.in
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return dispatchTransactionalEmail({
    to: cleanTo,
    subject,
    html,
    text,
    tag: "payment-success",
  });
}

/**
 * Sends a notification when an online payment attempt has failed or dropped.
 */
export async function sendPaymentFailedEmail(options: {
  to: string;
  orderNumber: string;
  customerName: string;
  amount: number;
  failureReason?: string | undefined;
}): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const subject = `Payment Unsuccessful — HV VERTEX Order #${options.orderNumber}`;

  const text = [
    `Hello ${options.customerName},`,
    "",
    `We noticed that the online payment for HV VERTEX Order #${options.orderNumber} could not be completed.`,
    options.failureReason ? `Reason: ${options.failureReason}` : "",
    `Amount: INR ${options.amount.toFixed(2)}`,
    "",
    "No funds have been charged from your account.",
    "Your order items remain reserved in your account for a limited time. You can retry payment anytime at:",
    `${getSiteUrl()}/orders`,
    "",
    "If you need assistance, contact support@vertex.in.",
    "",
    "— HV VERTEX Customer Support",
  ]
    .filter(Boolean)
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding: 40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width: 560px; background-color: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);">
          <tr>
            <td style="background-color: #0f172a; padding: 24px 32px;">
              <span style="font-size: 20px; font-weight: 800; letter-spacing: 1.5px; color: #ffffff; text-transform: uppercase;">HV VERTEX</span>
              <span style="display: block; font-size: 11px; color: #94a3b8; margin-top: 4px; text-transform: uppercase;">Payment Notice</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px;">
              <div style="background-color: #fef2f2; border-left: 4px solid #ef4444; border-radius: 4px; padding: 14px 16px; margin-bottom: 24px;">
                <strong style="color: #991b1b; font-size: 15px;">Payment Incomplete</strong>
                <p style="margin: 4px 0 0 0; font-size: 13px; color: #b91c1c;">Your transaction was not completed. No money was deducted.</p>
              </div>
              <p style="font-size: 15px; color: #334155; margin-bottom: 16px;">
                Hello <strong>${escapeHtml(options.customerName)}</strong>,<br>
                The online payment for Order <strong>#${escapeHtml(options.orderNumber)}</strong> (INR ${options.amount.toFixed(2)}) was not completed.
              </p>
              ${options.failureReason ? `<p style="font-size: 13px; color: #64748b; background: #f8fafc; padding: 12px; border-radius: 6px;">Details: ${escapeHtml(options.failureReason)}</p>` : ""}
              <p style="font-size: 14px; color: #334155; margin-top: 20px;">
                You can retry payment or choose an alternate payment method (such as Cash on Delivery) by visiting your <a href="${escapeHtml(getSiteUrl())}/orders" style="color: #16A34A; text-decoration: underline;">Orders Page</a>.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; padding: 20px 32px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 11px; color: #94a3b8;">
              HV VERTEX Industrial Dynamics · Need help? support@vertex.in
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return dispatchTransactionalEmail({
    to: cleanTo,
    subject,
    html,
    text,
    tag: "payment-failed",
  });
}

/**
 * Sends confirmation email to customer upon submitting an RFQ.
 */
export async function sendRfqConfirmationEmail(options: {
  to: string;
  customerName: string;
  rfqNumber: string;
  productName: string;
  quantity: number;
}): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const subject = `RFQ Received: ${options.rfqNumber} — HV VERTEX Commercial Quotes`;

  const text = [
    `Hello ${options.customerName},`,
    "",
    `Thank you for requesting a quotation from HV VERTEX. We have received your inquiry.`,
    `RFQ Reference: ${options.rfqNumber}`,
    `Product: ${options.productName}`,
    `Requested Quantity: ${options.quantity} units`,
    "",
    "Our commercial sales and technical engineering team is reviewing your specifications.",
    "You will receive a formal commercial quotation by email shortly.",
    "",
    `Track your quotation anytime at: ${getSiteUrl()}/account`,
    "",
    "— HV VERTEX Commercial Sales Team",
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding: 40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width: 560px; background-color: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);">
          <tr>
            <td style="background-color: #0f172a; padding: 24px 32px;">
              <span style="font-size: 20px; font-weight: 800; letter-spacing: 1.5px; color: #ffffff; text-transform: uppercase;">HV VERTEX</span>
              <span style="display: block; font-size: 11px; color: #94a3b8; margin-top: 4px; text-transform: uppercase;">Request for Quotation (RFQ)</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px;">
              <div style="background-color: #f0fdf4; border-left: 4px solid #16A34A; border-radius: 4px; padding: 14px 16px; margin-bottom: 24px;">
                <strong style="color: #15803d; font-size: 15px;">Inquiry Successfully Registered</strong>
                <p style="margin: 4px 0 0 0; font-size: 13px; color: #166534;">Your inquiry #${escapeHtml(options.rfqNumber)} has been logged in our system.</p>
              </div>
              <p style="font-size: 15px; color: #334155; margin-bottom: 20px;">
                Hello <strong>${escapeHtml(options.customerName)}</strong>,<br>
                We have received your commercial quote request. Our engineering and estimation team is reviewing your requirements.
              </p>
              <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">RFQ Number:</td><td style="padding: 10px 0; text-align: right; font-weight: 700; color: #16A34A;">${escapeHtml(options.rfqNumber)}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Product:</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">${escapeHtml(options.productName)}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Requested Quantity:</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">${options.quantity}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Status:</td><td style="padding: 10px 0; text-align: right; font-weight: 600; color: #d97706;">UNDER REVIEW</td></tr>
              </table>
              <p style="font-size: 13px; color: #64748b; margin-top: 24px;">
                You will receive an email as soon as our official quotation is issued. You can also view and manage this quotation in your customer portal.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; padding: 20px 32px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 11px; color: #94a3b8;">
              HV VERTEX Industrial Dynamics · Commercial Procurement · Quotes: quotes@vertex.in
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return dispatchTransactionalEmail({
    to: cleanTo,
    subject,
    html,
    text,
    tag: "rfq-received",
  });
}

/**
 * Sends official quotation proposal email to customer.
 */
export async function sendQuotationNotificationEmail(options: {
  to: string;
  customerName: string;
  rfqNumber: string;
  productName: string;
  quantity: number;
  quotedPrice: number;
  shippingFee: number;
  taxAmount: number;
  totalAmount: number;
  validityDate?: string | undefined;
  adminNotes?: string | undefined;
}): Promise<EmailSendResult> {
  const cleanTo = (options.to || "").trim().toLowerCase();
  const subject = `Official Commercial Quotation: ${options.rfqNumber} — HV VERTEX`;

  const text = [
    `Hello ${options.customerName},`,
    "",
    `We are pleased to provide you with our official quotation for RFQ ${options.rfqNumber}.`,
    `Product: ${options.productName}`,
    `Quantity: ${options.quantity} units`,
    `Unit Price: INR ${options.quotedPrice.toFixed(2)}`,
    `Shipping Fee: INR ${options.shippingFee.toFixed(2)}`,
    `Estimated Taxes (GST): INR ${options.taxAmount.toFixed(2)}`,
    `Total Quoted Amount: INR ${options.totalAmount.toFixed(2)}`,
    options.validityDate ? `Quotation Validity: ${options.validityDate}` : "",
    options.adminNotes ? `Terms / Notes: ${options.adminNotes}` : "",
    "",
    "To accept or review this quotation, please log in to your HV VERTEX customer account at:",
    `${getSiteUrl()}/account`,
    "",
    "— HV VERTEX Commercial Sales",
  ]
    .filter(Boolean)
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding: 40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width: 580px; background-color: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);">
          <tr>
            <td style="background-color: #0f172a; padding: 24px 32px;">
              <span style="font-size: 20px; font-weight: 800; letter-spacing: 1.5px; color: #ffffff; text-transform: uppercase;">HV VERTEX</span>
              <span style="display: block; font-size: 11px; color: #94a3b8; margin-top: 4px; text-transform: uppercase;">Commercial Proposal</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px;">
              <div style="background-color: #f0fdf4; border-left: 4px solid #16A34A; border-radius: 4px; padding: 14px 16px; margin-bottom: 24px;">
                <strong style="color: #15803d; font-size: 15px;">Official Quotation Issued</strong>
                <p style="margin: 4px 0 0 0; font-size: 13px; color: #166534;">Your custom price quotation #${escapeHtml(options.rfqNumber)} is ready for review.</p>
              </div>
              <p style="font-size: 15px; color: #334155; margin-bottom: 20px;">
                Dear <strong>${escapeHtml(options.customerName)}</strong>,<br>
                Please find our technical and commercial pricing for your requested items below:
              </p>
              <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">RFQ Reference:</td><td style="padding: 10px 0; text-align: right; font-weight: 700; color: #16A34A;">${escapeHtml(options.rfqNumber)}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Product Description:</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">${escapeHtml(options.productName)}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Quoted Quantity:</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">${options.quantity} units</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Quoted Unit Price:</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">INR ${options.quotedPrice.toFixed(2)}</td></tr>
                <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Delivery Charges:</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">INR ${options.shippingFee.toFixed(2)}</td></tr>
                ${options.taxAmount > 0 ? `<tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 10px 0; color: #64748b;">Taxes (GST):</td><td style="padding: 10px 0; text-align: right; font-weight: 600;">INR ${options.taxAmount.toFixed(2)}</td></tr>` : ""}
                <tr style="border-top: 2px solid #0f172a; font-size: 16px;"><td style="padding: 14px 0; font-weight: 700;">Total Quoted Value:</td><td style="padding: 14px 0; text-align: right; font-weight: 800; color: #16A34A;">INR ${options.totalAmount.toFixed(2)}</td></tr>
              </table>
              ${options.validityDate ? `<p style="font-size: 13px; color: #64748b; margin-top: 8px;"><strong>Quotation Validity:</strong> ${escapeHtml(options.validityDate)}</p>` : ""}
              ${options.adminNotes ? `<div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px; margin-top: 16px; font-size: 13px; color: #475569;"><strong>Notes / Terms:</strong><br>${escapeHtml(options.adminNotes)}</div>` : ""}
              <div style="margin-top: 28px; text-align: center;">
                <a href="${escapeHtml(getSiteUrl())}/account" style="display: inline-block; background-color: #16A34A; color: #ffffff; padding: 12px 28px; border-radius: 6px; text-decoration: none; font-weight: 700; font-size: 14px;">
                  View & Accept Quotation
                </a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; padding: 20px 32px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 11px; color: #94a3b8;">
              HV VERTEX Industrial Dynamics · Commercial Procurement · Support: quotes@vertex.in
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return dispatchTransactionalEmail({
    to: cleanTo,
    subject,
    html,
    text,
    tag: "quotation-issued",
  });
}

// Log active email provider mode and validate Resend config at server startup
getEmailProviderStatus();
