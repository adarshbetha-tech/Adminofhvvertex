import * as net from "node:net";
import * as dns from "node:dns";
import { safeDecodeURIComponent } from "../../lib/urlSafety";
import { getEnvVar, getDbConfig, resolveDatabaseUrl, type DatabaseProvider } from "./config";
import { testConnection } from "./index";
import {
  resolveDatabaseHost,
  resolveViaCloudflareDoH,
  resolveViaGoogleDoH,
  resolveViaSystemDns,
  KNOWN_SUPABASE_POOLER_IPS,
} from "./dnsResolver";

export interface ProductionDiagnosticsReport {
  timestamp: string;
  success: boolean;
  provider: DatabaseProvider;
  database: string;
  user: string;
  host: string;
  port: number;
  latencyMs?: number | undefined;
  version?: string | undefined;
  serverTime?: string | undefined;
  overallStatus: "HEALTHY" | "DNS_ERROR" | "TCP_ERROR" | "AUTH_ERROR" | "CONFIG_ERROR";
  summary: string;
  runtime: {
    environment: string;
    isCloudflareWorker: boolean;
    isNode: boolean;
    nodeVersion: string;
    platform: string;
  };
  configuration: {
    provider: DatabaseProvider;
    envSource: string;
    isConfigured: boolean;
    host: string;
    port: number;
    database: string;
    user: string;
    hasPassword: boolean;
    passwordLength: number;
    isPooler: boolean;
    sslEnabled: boolean;
    expectedSupabaseHost: string;
    hostnameMatchesSupabase: boolean;
  };
  dnsResolution: {
    targetHost: string;
    cloudflareDoH: {
      status: "SUCCESS" | "FAILED";
      addresses: string[];
      latencyMs: number;
      error?: string;
    };
    googleDoH: {
      status: "SUCCESS" | "FAILED";
      addresses: string[];
      latencyMs: number;
      error?: string;
    };
    systemDns: { status: "SUCCESS" | "FAILED" | "UNSUPPORTED"; address?: string; error?: string };
    effectiveResolvedIp: string | null;
    resolutionMethod: string;
  };
  tcpConnectivity: {
    targetHost: string;
    targetPort: number;
    hostnameTcp: {
      status: "SUCCESS" | "FAILED" | "TIMEOUT";
      latencyMs?: number | undefined;
      error?: string | undefined;
    };
    directIpTcp: {
      targetIp: string;
      status: "SUCCESS" | "FAILED" | "TIMEOUT";
      latencyMs?: number | undefined;
      error?: string | undefined;
    };
  };
  databaseHealth: {
    querySuccess: boolean;
    serverVersion?: string | undefined;
    serverTime?: string | undefined;
    latencyMs?: number | undefined;
    error?: string | undefined;
  };
  remediationAdvice: string[];
}

/**
 * Tests raw TCP connectivity to a host and port with timeout.
 */
function testTcpSocket(
  host: string,
  port: number,
  timeoutMs = 3000,
): Promise<{
  status: "SUCCESS" | "FAILED" | "TIMEOUT";
  latencyMs?: number;
  error?: string;
}> {
  return new Promise((resolve) => {
    if (typeof net === "undefined" || typeof net.connect !== "function") {
      resolve({ status: "FAILED", error: "node:net is not supported in this runtime" });
      return;
    }

    const start = Date.now();
    let isDone = false;

    const socket = net.connect(port, host, () => {
      if (isDone) return;
      isDone = true;
      const latencyMs = Date.now() - start;
      socket.destroy();
      resolve({ status: "SUCCESS", latencyMs });
    });

    socket.setTimeout(timeoutMs, () => {
      if (isDone) return;
      isDone = true;
      socket.destroy();
      resolve({ status: "TIMEOUT", error: `Connection timed out after ${timeoutMs}ms` });
    });

    socket.on("error", (err: any) => {
      if (isDone) return;
      isDone = true;
      socket.destroy();
      resolve({ status: "FAILED", error: err?.message || String(err) });
    });
  });
}

/**
 * Runs a comprehensive production backend diagnostic test,
 * isolating environment variable ingestion, DNS resolution across multiple tiers,
 * raw TCP socket handshakes, and PostgreSQL query execution.
 */
export async function runProductionDiagnostics(): Promise<ProductionDiagnosticsReport> {
  const timestamp = new Date().toISOString();

  // 1. Detect Runtime
  const isCloudflare =
    typeof (globalThis as any).WebSocketPair !== "undefined" ||
    (typeof navigator !== "undefined" && navigator?.userAgent === "Cloudflare-Workers") ||
    typeof (globalThis as any).__env__ !== "undefined";
  const isNode = typeof process !== "undefined" && Boolean(process.versions?.node);
  const runtimeInfo = {
    environment: isCloudflare
      ? "Cloudflare Workers / Workerd Edge"
      : isNode
        ? "Node.js Server"
        : "Unknown Edge Runtime",
    isCloudflareWorker: isCloudflare,
    isNode,
    nodeVersion: typeof process !== "undefined" && process.version ? process.version : "N/A",
    platform: typeof process !== "undefined" && process.platform ? process.platform : "edge",
  };

  // 2. Inspect Environment Variables (Strictly safe - never prints raw password)
  let dbUrl = "";
  let envSource = "NONE";
  if ((globalThis as any).__env__?.["SUPABASE_DATABASE_URL"]) {
    dbUrl = (globalThis as any).__env__["SUPABASE_DATABASE_URL"];
    envSource = "globalThis.__env__ (Worker Binding)";
  } else if (typeof process !== "undefined" && process.env?.["SUPABASE_DATABASE_URL"]) {
    dbUrl = process.env["SUPABASE_DATABASE_URL"]!;
    envSource = "process.env (Node / SSR)";
  } else {
    dbUrl = getEnvVar("SUPABASE_DATABASE_URL");
    if (dbUrl) envSource = "getEnvVar Resolver";
  }

  const isConfigured = Boolean(dbUrl && dbUrl.trim());
  let parsedHost = "aws-0-ap-south-1.pooler.supabase.com";
  let parsedPort = 6543;
  let parsedDb = "postgres";
  let parsedUser = "postgres";
  let hasPassword = false;
  let passwordLength = 0;
  let isPooler = true;

  if (isConfigured) {
    try {
      const cleanUrl = dbUrl
        .trim()
        .replace(/^["']|["']$/g, "")
        .trim();
      const u = new URL(cleanUrl);
      parsedHost = u.hostname || parsedHost;
      parsedPort = u.port ? parseInt(u.port, 10) : parsedPort;
      parsedDb = u.pathname ? u.pathname.replace(/^\//, "") : parsedDb;
      parsedUser = u.username ? (safeDecodeURIComponent(u.username) ?? u.username) : parsedUser;
      if (u.password) {
        hasPassword = true;
        passwordLength = (safeDecodeURIComponent(u.password) ?? u.password).length;
      }
      isPooler =
        parsedPort === 6543 || u.searchParams.has("pgbouncer") || parsedHost.includes("pooler");
    } catch {
      // Keep defaults if parsing raw URL fails
    }
  }

  const expectedSupabaseHost = "aws-0-ap-south-1.pooler.supabase.com";
  const hostnameMatchesSupabase =
    parsedHost.toLowerCase().includes("supabase.com") ||
    parsedHost.toLowerCase().includes("pooler.supabase.com") ||
    Boolean(KNOWN_SUPABASE_POOLER_IPS[parsedHost]);

  // 3. Multi-tier DNS Resolution Tests
  const targetHost = parsedHost;

  // 3a. Cloudflare DoH (1.1.1.1)
  const cfStart = Date.now();
  let cfDohResult: {
    status: "SUCCESS" | "FAILED";
    addresses: string[];
    latencyMs: number;
    error?: string;
  };
  try {
    const cfIp = await resolveViaCloudflareDoH(targetHost, 3000);
    const latency = Date.now() - cfStart;
    if (cfIp) {
      cfDohResult = { status: "SUCCESS", addresses: [cfIp], latencyMs: latency };
    } else {
      cfDohResult = {
        status: "FAILED",
        addresses: [],
        latencyMs: latency,
        error: "No IPv4 records returned",
      };
    }
  } catch (err: any) {
    cfDohResult = {
      status: "FAILED",
      addresses: [],
      latencyMs: Date.now() - cfStart,
      error: err.message,
    };
  }

  // 3b. Google DoH (8.8.8.8)
  const googleStart = Date.now();
  let googleDohResult: {
    status: "SUCCESS" | "FAILED";
    addresses: string[];
    latencyMs: number;
    error?: string;
  };
  try {
    const gIp = await resolveViaGoogleDoH(targetHost, 3000);
    const latency = Date.now() - googleStart;
    if (gIp) {
      googleDohResult = { status: "SUCCESS", addresses: [gIp], latencyMs: latency };
    } else {
      googleDohResult = {
        status: "FAILED",
        addresses: [],
        latencyMs: latency,
        error: "No IPv4 records returned",
      };
    }
  } catch (err: any) {
    googleDohResult = {
      status: "FAILED",
      addresses: [],
      latencyMs: Date.now() - googleStart,
      error: err.message,
    };
  }

  // 3c. System DNS (libc)
  let sysDnsResult: {
    status: "SUCCESS" | "FAILED" | "UNSUPPORTED";
    address?: string;
    error?: string;
  };
  try {
    const sysIp = await resolveViaSystemDns(targetHost, 2000);
    if (sysIp) {
      sysDnsResult = { status: "SUCCESS", address: sysIp };
    } else {
      sysDnsResult = {
        status: "FAILED",
        error: "getaddrinfo returned no IPv4 address or timed out",
      };
    }
  } catch (err: any) {
    sysDnsResult = { status: "FAILED", error: err.message };
  }

  // Multi-tier combined host resolution
  const resolvedHostInfo = await resolveDatabaseHost(targetHost);
  const effectiveIp = resolvedHostInfo.resolvedIp || KNKNOWN_FALLBACK_IP(targetHost);

  // 4. TCP Connectivity Tests
  const hostTcp = await testTcpSocket(targetHost, parsedPort, 3000);
  const ipTcp = await testTcpSocket(effectiveIp || "65.0.195.55", parsedPort, 3000);

  // 5. Database Connection Test
  let dbResult: {
    querySuccess: boolean;
    serverVersion?: string | undefined;
    serverTime?: string | undefined;
    latencyMs?: number | undefined;
    error?: string | undefined;
  } = { querySuccess: false };

  try {
    const testRes = await testConnection("supabase");
    if (testRes.success) {
      dbResult = {
        querySuccess: true,
        serverVersion: testRes.version,
        serverTime: testRes.serverTime,
        latencyMs: testRes.latencyMs,
      };
    } else {
      dbResult = {
        querySuccess: false,
        error: testRes.error,
      };
    }
  } catch (err: any) {
    dbResult = {
      querySuccess: false,
      error: err?.message || String(err),
    };
  }

  // 6. Overall Status Evaluation
  let overallStatus: "HEALTHY" | "DNS_ERROR" | "TCP_ERROR" | "AUTH_ERROR" | "CONFIG_ERROR" =
    "HEALTHY";
  let summary = "";
  const advice: string[] = [];

  if (!isConfigured || !hasPassword) {
    overallStatus = "CONFIG_ERROR";
    summary = "SUPABASE_DATABASE_URL is missing or does not contain a password.";
    advice.push("Configure SUPABASE_DATABASE_URL in your hosting provider environment variables.");
  } else if (dbResult.querySuccess) {
    overallStatus = "HEALTHY";
    summary = `PostgreSQL is fully functional and responsive (Latency: ${dbResult.latencyMs || 0}ms).`;
  } else if (
    dbResult.error?.includes("ENOTFOUND") ||
    dbResult.error?.includes("getaddrinfo") ||
    (hostTcp.status !== "SUCCESS" && ipTcp.status === "SUCCESS")
  ) {
    overallStatus = "DNS_ERROR";
    summary = `DNS resolution failure (getaddrinfo ENOTFOUND) for ${targetHost}. Direct TCP to IP ${effectiveIp} is ${ipTcp.status}.`;
    advice.push(
      "The runtime has restricted or failing system DNS. Connecting via the resolved IP bypasses this restriction.",
    );
  } else if (hostTcp.status !== "SUCCESS" && ipTcp.status !== "SUCCESS") {
    overallStatus = "TCP_ERROR";
    summary = `TCP port ${parsedPort} is unreachable on both hostname and direct IP.`;
    advice.push(
      `Check whether your hosting provider blocks outbound connections to TCP port ${parsedPort}.`,
    );
  } else if (dbResult.error?.includes("password authentication failed")) {
    overallStatus = "AUTH_ERROR";
    summary = "Database reachable, but password authentication failed for user.";
    advice.push(
      "Check that the password in SUPABASE_DATABASE_URL matches your Supabase database password.",
    );
  } else {
    overallStatus = "CONFIG_ERROR";
    summary = `Database connection failed: ${dbResult.error || "Unknown error"}`;
  }

  return {
    timestamp,
    success: dbResult.querySuccess,
    provider: "supabase",
    database: parsedDb,
    user: parsedUser,
    host: targetHost,
    port: parsedPort,
    latencyMs: dbResult.latencyMs,
    version: dbResult.serverVersion,
    serverTime: dbResult.serverTime,
    overallStatus,
    summary,
    runtime: runtimeInfo,
    configuration: {
      provider: "supabase",
      envSource,
      isConfigured,
      host: targetHost,
      port: parsedPort,
      database: parsedDb,
      user: parsedUser,
      hasPassword,
      passwordLength,
      isPooler,
      sslEnabled: true,
      expectedSupabaseHost,
      hostnameMatchesSupabase,
    },
    dnsResolution: {
      targetHost,
      cloudflareDoH: cfDohResult,
      googleDoH: googleDohResult,
      systemDns: sysDnsResult,
      effectiveResolvedIp: effectiveIp,
      resolutionMethod: resolvedHostInfo.method,
    },
    tcpConnectivity: {
      targetHost,
      targetPort: parsedPort,
      hostnameTcp: hostTcp,
      directIpTcp: {
        targetIp: effectiveIp || "65.0.195.55",
        status: ipTcp.status,
        latencyMs: ipTcp.latencyMs,
        error: ipTcp.error,
      },
    },
    databaseHealth: dbResult,
    remediationAdvice: advice,
  };
}

function KNKNOWN_FALLBACK_IP(host: string): string {
  const ips = KNOWN_SUPABASE_POOLER_IPS[host.trim().toLowerCase()];
  return ips && ips[0] ? ips[0] : "65.0.195.55";
}
