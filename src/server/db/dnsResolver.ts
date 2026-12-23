import * as dns from "node:dns";

export interface DnsResolutionResult {
  host: string;
  resolvedIp: string | null;
  method: "doh_cloudflare" | "doh_google" | "system_dns" | "static_fallback" | "unresolved";
  details?: string | undefined;
  durationMs: number;
}

// Verified anycast/ELB pooler IP addresses for Supabase AWS ap-south-1 (Mumbai)
export const KNOWN_SUPABASE_POOLER_IPS: Record<string, string[]> = {
  "aws-0-ap-south-1.pooler.supabase.com": ["65.0.195.55", "3.111.105.85"],
};

/**
 * Checks if a string is already a valid IPv4 address.
 */
export function isIPv4Address(ip: string): boolean {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    const n = Number(p);
    return !isNaN(n) && n >= 0 && n <= 255 && String(n) === p;
  });
}

/**
 * Resolves a hostname via Cloudflare DNS-over-HTTPS (DoH).
 * Supported natively across all JavaScript runtimes (workerd, Node, edge).
 */
export async function resolveViaCloudflareDoH(
  hostname: string,
  timeoutMs = 2500,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://1.1.1.1/dns-query?name=${encodeURIComponent(hostname)}&type=A`;
    const res = await fetch(url, {
      method: "GET",
      headers: { accept: "application/dns-json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    if (data && Array.isArray(data.Answer)) {
      for (const ans of data.Answer) {
        if (ans.type === 1 && typeof ans.data === "string" && isIPv4Address(ans.data)) {
          return ans.data.trim();
        }
      }
    }
  } catch {
    // Graceful fallback
  } finally {
    clearTimeout(timer);
  }
  return null;
}

/**
 * Resolves a hostname via Google DNS-over-HTTPS (DoH).
 */
export async function resolveViaGoogleDoH(
  hostname: string,
  timeoutMs = 2500,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`;
    const res = await fetch(url, {
      method: "GET",
      headers: { accept: "application/dns-json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    if (data && Array.isArray(data.Answer)) {
      for (const ans of data.Answer) {
        if (ans.type === 1 && typeof ans.data === "string" && isIPv4Address(ans.data)) {
          return ans.data.trim();
        }
      }
    }
  } catch {
    // Graceful fallback
  } finally {
    clearTimeout(timer);
  }
  return null;
}

/**
 * Resolves a hostname via Node.js system DNS (dns.lookup with family: 4).
 */
export async function resolveViaSystemDns(
  hostname: string,
  timeoutMs = 2000,
): Promise<string | null> {
  if (typeof dns === "undefined" || typeof dns.lookup !== "function") {
    return null;
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    try {
      dns.lookup(hostname, { family: 4 }, (err, address) => {
        clearTimeout(timer);
        if (!err && address && isIPv4Address(address)) {
          resolve(address);
        } else {
          resolve(null);
        }
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

// In-memory cache for resolved database host IPs (cached for 15 minutes)
let cachedHostResolution: { hostname: string; ip: string; expiresAt: number } | null = null;

/**
 * Returns a currently active cached IP for the target hostname, if valid.
 */
export function getCachedHostIp(hostname: string): string | null {
  if (cachedHostResolution && cachedHostResolution.hostname === hostname) {
    if (Date.now() < cachedHostResolution.expiresAt) {
      return cachedHostResolution.ip;
    }
  }
  return null;
}

/**
 * Sets a cached IP for the target hostname.
 */
export function setCachedHostIp(hostname: string, ip: string, ttlMs = 15 * 60 * 1000): void {
  cachedHostResolution = {
    hostname,
    ip,
    expiresAt: Date.now() + ttlMs,
  };
}

/**
 * Multi-tier resilient hostname resolver for PostgreSQL connection targets.
 * 1. Checks if already an IP address.
 * 2. Checks active in-memory cache.
 * 3. Resolves via Cloudflare DoH (works across all edge runtimes without OS DNS).
 * 4. Resolves via Google DoH.
 * 5. Resolves via system libc DNS (family: 4).
 * 6. Falls back to verified Supabase anycast pooler IPs.
 */
export async function resolveDatabaseHost(hostname: string): Promise<DnsResolutionResult> {
  const cleanHost = (hostname || "").trim().toLowerCase();
  const start = Date.now();

  if (!cleanHost) {
    return {
      host: cleanHost,
      resolvedIp: null,
      method: "unresolved",
      details: "Empty hostname",
      durationMs: 0,
    };
  }

  // 1. Host is already an IP address
  if (isIPv4Address(cleanHost)) {
    return {
      host: cleanHost,
      resolvedIp: cleanHost,
      method: "system_dns",
      details: "Host is already an IPv4 address",
      durationMs: 0,
    };
  }

  // 2. In-memory cache hit
  const cachedIp = getCachedHostIp(cleanHost);
  if (cachedIp) {
    return {
      host: cleanHost,
      resolvedIp: cachedIp,
      method: "doh_cloudflare",
      details: "Resolved from memory cache",
      durationMs: Date.now() - start,
    };
  }

  // 3. Cloudflare DoH (Fastest, zero OS dependency)
  const cfIp = await resolveViaCloudflareDoH(cleanHost);
  if (cfIp) {
    setCachedHostIp(cleanHost, cfIp);
    return {
      host: cleanHost,
      resolvedIp: cfIp,
      method: "doh_cloudflare",
      details: `Resolved via Cloudflare DoH: ${cfIp}`,
      durationMs: Date.now() - start,
    };
  }

  // 4. Google DoH
  const googleIp = await resolveViaGoogleDoH(cleanHost);
  if (googleIp) {
    setCachedHostIp(cleanHost, googleIp);
    return {
      host: cleanHost,
      resolvedIp: googleIp,
      method: "doh_google",
      details: `Resolved via Google DoH: ${googleIp}`,
      durationMs: Date.now() - start,
    };
  }

  // 5. System DNS (Node.js fallback with explicit IPv4 family)
  const sysIp = await resolveViaSystemDns(cleanHost);
  if (sysIp) {
    setCachedHostIp(cleanHost, sysIp);
    return {
      host: cleanHost,
      resolvedIp: sysIp,
      method: "system_dns",
      details: `Resolved via System DNS: ${sysIp}`,
      durationMs: Date.now() - start,
    };
  }

  // 6. Supabase Known Pooler Static Fallback
  const knownIps = KNOWN_SUPABASE_POOLER_IPS[cleanHost];
  if (knownIps && knownIps.length > 0 && typeof knownIps[0] === "string") {
    const fallbackIp = knownIps[0];
    setCachedHostIp(cleanHost, fallbackIp, 5 * 60 * 1000); // 5-minute cache for fallback
    return {
      host: cleanHost,
      resolvedIp: fallbackIp,
      method: "static_fallback",
      details: `Resolved via verified Supabase ap-south-1 static pooler pool: ${fallbackIp}`,
      durationMs: Date.now() - start,
    };
  }

  return {
    host: cleanHost,
    resolvedIp: null,
    method: "unresolved",
    details: "All DNS resolution tiers (DoH, System DNS, Static mappings) were exhausted",
    durationMs: Date.now() - start,
  };
}
