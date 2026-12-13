import * as fs from "node:fs";
import * as path from "node:path";
import { getEnvVar } from "../db/config";

export interface CashfreeConfig {
  env: "sandbox" | "production";
  clientId: string;
  clientSecret: string;
  apiVersion: string;
  baseUrl: string;
}

export interface CreateCashfreeRefundInput {
  orderId: string;
  refundId: string;
  refundAmount: number;
  refundNote?: string;
  refundSpeed?: "STANDARD" | "INSTANT";
}

export interface CashfreeRefundResponse {
  cfRefundId: string;
  refundId: string;
  orderId: string;
  refundAmount: number;
  refundCurrency: string;
  refundStatus: "SUCCESS" | "PENDING" | "FAILED" | "CANCELLED";
  refundNote?: string | undefined;
  refundArn?: string | undefined;
  rawResponse: Record<string, any>;
}

/**
 * Synchronously reloads .env variables from disk when running in local dev mode.
 * No-op in production and during automated Vitest runs.
 */
export function reloadCashfreeEnv(): void {
  if (process.env["NODE_ENV"] === "production") return;
  const isTest = process.env["NODE_ENV"] === "test" || Boolean(process.env["VITEST"]);
  if (isTest) return;

  try {
    const envPath = path.resolve(process.cwd(), ".env");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf-8");
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith("#") && trimmed.includes("=")) {
          const idx = trimmed.indexOf("=");
          const key = trimmed.slice(0, idx).trim();
          const val = trimmed
            .slice(idx + 1)
            .trim()
            .replace(/^["']|["']$/g, "");
          process.env[key] = val;
        }
      }
    }
  } catch {
    // Graceful ignore
  }
}

/**
 * Loads Cashfree Refund API credentials (Admin executes refunds only;
 * checkout create-order, verify, QR, and webhooks live in the Store app).
 */
export function getCashfreeConfig(): CashfreeConfig {
  reloadCashfreeEnv();

  const envRaw = (getEnvVar("CASHFREE_ENV") || process.env["CASHFREE_ENV"] || "sandbox")
    .toLowerCase()
    .trim();
  const env: "sandbox" | "production" = envRaw === "production" ? "production" : "sandbox";
  const isTest =
    (process.env["NODE_ENV"] === "test" || Boolean(process.env["VITEST"])) &&
    !process.env["CF_LIVE_TEST"];

  let clientId = "";
  let clientSecret = "";

  if (env === "production") {
    clientId =
      getEnvVar("CASHFREE_PROD_CLIENT_ID") ||
      getEnvVar("CASHFREE_PRODUCTION_CLIENT_ID") ||
      getEnvVar("CASHFREE_CLIENT_ID") ||
      process.env["CASHFREE_PROD_CLIENT_ID"] ||
      process.env["CASHFREE_PRODUCTION_CLIENT_ID"] ||
      process.env["CASHFREE_CLIENT_ID"] ||
      "";
    clientSecret =
      getEnvVar("CASHFREE_PROD_CLIENT_SECRET") ||
      getEnvVar("CASHFREE_PRODUCTION_CLIENT_SECRET") ||
      getEnvVar("CASHFREE_CLIENT_SECRET") ||
      getEnvVar("CASHFREE_SECRET_KEY") ||
      process.env["CASHFREE_PROD_CLIENT_SECRET"] ||
      process.env["CASHFREE_PRODUCTION_CLIENT_SECRET"] ||
      process.env["CASHFREE_CLIENT_SECRET"] ||
      "";

    if (clientId.startsWith("TEST") || clientSecret.startsWith("cfsk_ma_test_")) {
      throw new Error(
        "SECURITY FAULT: Sandbox credentials (TEST / cfsk_ma_test_) cannot be used in PRODUCTION mode. Aborting request.",
      );
    }
  } else {
    clientId =
      getEnvVar("CASHFREE_SANDBOX_CLIENT_ID") ||
      getEnvVar("CASHFREE_APP_ID") ||
      process.env["CASHFREE_SANDBOX_CLIENT_ID"] ||
      "";
    clientSecret =
      getEnvVar("CASHFREE_SANDBOX_CLIENT_SECRET") ||
      getEnvVar("CASHFREE_SECRET_KEY") ||
      process.env["CASHFREE_SANDBOX_CLIENT_SECRET"] ||
      "";

    const fallbackId = (getEnvVar("CASHFREE_CLIENT_ID") || process.env["CASHFREE_CLIENT_ID"] || "").trim();
    if (!clientId && fallbackId && (fallbackId.startsWith("TEST") || isTest)) {
      clientId = fallbackId;
    }
    const fallbackSecret = (
      getEnvVar("CASHFREE_CLIENT_SECRET") ||
      process.env["CASHFREE_CLIENT_SECRET"] ||
      ""
    ).trim();
    if (
      !clientSecret &&
      fallbackSecret &&
      !fallbackSecret.startsWith("cfsk_ma_prod_") &&
      (fallbackSecret.startsWith("cfsk_ma_test_") || isTest)
    ) {
      clientSecret = fallbackSecret;
    }

    const rawProdSecret =
      getEnvVar("CASHFREE_PROD_CLIENT_SECRET") ||
      getEnvVar("CASHFREE_PRODUCTION_CLIENT_SECRET") ||
      getEnvVar("CASHFREE_CLIENT_SECRET") ||
      "";
    if (
      clientSecret.startsWith("cfsk_ma_prod_") ||
      (!getEnvVar("CASHFREE_SANDBOX_CLIENT_SECRET") &&
        !process.env["CASHFREE_SANDBOX_CLIENT_SECRET"] &&
        rawProdSecret.startsWith("cfsk_ma_prod_"))
    ) {
      throw new Error(
        "SECURITY FAULT: Production credentials (cfsk_ma_prod_) cannot be used in SANDBOX mode. Aborting request.",
      );
    }
  }

  const baseUrl =
    env === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
  const apiVersion =
    getEnvVar("CASHFREE_API_VERSION") || process.env["CASHFREE_API_VERSION"] || "2023-08-01";

  return {
    env,
    clientId,
    clientSecret,
    apiVersion,
    baseUrl,
  };
}

function getCashfreeHeaders(config: CashfreeConfig): Record<string, string> {
  return {
    "x-client-id": config.clientId,
    "x-client-secret": config.clientSecret,
    "x-api-version": config.apiVersion,
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "HV-VERTEX-ADMIN-PG/1.0",
  };
}

/**
 * Initiates an authoritative refund through Cashfree Payment Gateway.
 */
export async function createCashfreeRefund(
  input: CreateCashfreeRefundInput,
  customConfig?: CashfreeConfig,
): Promise<{ success: boolean; data?: CashfreeRefundResponse; error?: string }> {
  let config: CashfreeConfig;
  try {
    config = customConfig || getCashfreeConfig();
  } catch (err: any) {
    if (err?.message?.includes("SECURITY FAULT") || err?.message?.includes("Production credentials")) {
      return {
        success: false,
        error:
          "Cashfree credentials are not configured for SANDBOX mode. Please configure CASHFREE_SANDBOX_CLIENT_ID and CASHFREE_SANDBOX_CLIENT_SECRET in .env.",
      };
    }
    return {
      success: false,
      error: err.message || "Failed to load payment gateway configuration.",
    };
  }

  if (input.refundAmount <= 0) {
    return { success: false, error: "Refund amount must be greater than zero." };
  }

  const isProductionRuntime = process.env["NODE_ENV"] === "production";
  const isTest =
    (process.env["NODE_ENV"] === "test" || Boolean(process.env["VITEST"])) &&
    !process.env["CF_LIVE_TEST"];
  if (!isProductionRuntime && (!config.clientId || !config.clientSecret || isTest)) {
    return {
      success: true,
      data: {
        cfRefundId: `cf_ref_sim_${input.refundId}`,
        refundId: input.refundId,
        orderId: input.orderId,
        refundAmount: input.refundAmount,
        refundCurrency: "INR",
        refundStatus: "SUCCESS",
        refundNote: input.refundNote,
        refundArn: `ARN-SIM-${Date.now()}`,
        rawResponse: { simulated: true },
      },
    };
  }
  if (!config.clientId || !config.clientSecret) {
    return {
      success: false,
      error: "Cashfree credentials are not configured for production refund processing.",
    };
  }

  const payload = {
    refund_amount: Number(input.refundAmount.toFixed(2)),
    refund_id: input.refundId,
    refund_note: input.refundNote || "Order cancellation / damage refund",
    refund_speed: input.refundSpeed || "STANDARD",
  };

  try {
    const resp = await fetch(
      `${config.baseUrl}/orders/${encodeURIComponent(input.orderId)}/refunds`,
      {
        method: "POST",
        headers: getCashfreeHeaders(config),
        body: JSON.stringify(payload),
      },
    );

    const resJson: any = await resp.json().catch(() => null);

    if (!resp.ok) {
      const errMsg = resJson?.message || `Cashfree Refund API returned ${resp.status}`;
      return { success: false, error: errMsg };
    }

    const rawStatus = (resJson.refund_status || "PENDING").toUpperCase();
    let refundStatus: "SUCCESS" | "PENDING" | "FAILED" | "CANCELLED" = "PENDING";
    if (rawStatus === "SUCCESS") refundStatus = "SUCCESS";
    else if (rawStatus === "FAILED") refundStatus = "FAILED";
    else if (rawStatus === "CANCELLED") refundStatus = "CANCELLED";

    return {
      success: true,
      data: {
        cfRefundId: String(resJson.cf_refund_id || ""),
        refundId: resJson.refund_id || input.refundId,
        orderId: resJson.order_id || input.orderId,
        refundAmount: Number(resJson.refund_amount || input.refundAmount),
        refundCurrency: resJson.refund_currency || "INR",
        refundStatus,
        refundNote: resJson.refund_note,
        refundArn: resJson.refund_arn,
        rawResponse: resJson,
      },
    };
  } catch (err: any) {
    return { success: false, error: `Failed to initiate Cashfree refund: ${err.message}` };
  }
}
