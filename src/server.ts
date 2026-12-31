import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import "./lib/error-capture";

import { consumeLastCapturedError, isAbortError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { handleFetchApi } from "./server/ordersApi";
import { applySecurityHeaders } from "./server/middleware/securityHeaders";
import { setRuntimeEnv } from "./server/db/config";
import { verifyAdminDatabaseStartup } from "./server/db/startupCheck";
import { closePool } from "./server/db/index";

const SHUTDOWN_HOOK_KEY = "__hvAdminGracefulShutdownRegistered";

const SHUTDOWN_HANDLERS_KEY = "__hvAdminShutdownHandlerRefs";

export function registerGracefulShutdownHooks(options?: { force?: boolean }): boolean {
  if (typeof process === "undefined" || typeof process.once !== "function") {
    return false;
  }
  if (process.env["VITEST"] === "true" && !options?.force) {
    return false;
  }
  const g = globalThis as Record<string, unknown>;
  if (g[SHUTDOWN_HOOK_KEY] && !options?.force) {
    return false;
  }

  const prev = g[SHUTDOWN_HANDLERS_KEY] as
    | {
        onSigterm: () => void;
        onSigint: () => void;
        onUnhandledRejection: (reason: unknown) => void;
        onUncaughtException: (err: unknown) => void;
      }
    | undefined;
  if (prev && typeof process.removeListener === "function") {
    process.removeListener("SIGTERM", prev.onSigterm);
    process.removeListener("SIGINT", prev.onSigint);
    process.removeListener("unhandledRejection", prev.onUnhandledRejection);
    process.removeListener("uncaughtException", prev.onUncaughtException);
  }
  g[SHUTDOWN_HOOK_KEY] = true;

  const drainAndExit = (label: string, exitCode: number) => {
    void closePool()
      .catch((err) => {
        console.warn(`[AdminServer] Graceful pool shutdown error (${label}):`, err);
      })
      .finally(() => {
        if (!options?.force && typeof process.exit === "function") {
          process.exit(exitCode);
        }
      });
  };

  const onSigterm = () => drainAndExit("SIGTERM", 0);
  const onSigint = () => drainAndExit("SIGINT", 0);
  const onUnhandledRejection = (reason: unknown) => {
    console.error(
      "[AdminServer] Unhandled promise rejection:",
      reason instanceof Error ? reason.message : String(reason),
    );
  };
  const onUncaughtException = (err: unknown) => {
    console.error(
      "[AdminServer] Uncaught exception:",
      err instanceof Error ? err.message : String(err),
    );
    // Fatal exception MUST exit with non-zero code (1), never 0.
    drainAndExit("uncaughtException", 1);
  };

  g[SHUTDOWN_HANDLERS_KEY] = {
    onSigterm,
    onSigint,
    onUnhandledRejection,
    onUncaughtException,
  };

  process.once("SIGTERM", onSigterm);
  process.once("SIGINT", onSigint);
  process.on("unhandledRejection", onUnhandledRejection);
  process.once("uncaughtException", onUncaughtException);
  return true;
}

registerGracefulShutdownHooks();

const cspNonceStorage = new AsyncLocalStorage<string>();
(globalThis as any).__hvGetCspNonce = () => cspNonceStorage.getStore();

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

async function normalizeCatastrophicSsrResponse(
  response: Response,
  request?: Request,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  const captured = consumeLastCapturedError();
  if (isAbortError(captured) || (request && request.signal.aborted)) {
    return new Response(null, {
      status: 499,
      statusText: "Client Closed Request",
    });
  }

  console.error(captured ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const activeEnv =
        (env && typeof env === "object" ? env : null) ||
        (globalThis as any).__env__ ||
        (request as any)?.runtime?.cloudflare?.env;

      if (activeEnv && typeof activeEnv === "object") {
        setRuntimeEnv(activeEnv);
      }

      void verifyAdminDatabaseStartup({ logOnly: true });

      const apiResponse = await handleFetchApi(request, activeEnv);
      if (apiResponse) {
        return apiResponse;
      }
      const cspNonce = randomBytes(16).toString("base64");
      const handler = await getServerEntry();
      const response = await cspNonceStorage.run(cspNonce, () =>
        handler.fetch(request, activeEnv || env, ctx),
      );
      const normalized = await normalizeCatastrophicSsrResponse(response, request);
      return applySecurityHeaders(normalized, request, { cspNonce });
    } catch (error) {
      if (isAbortError(error) || request.signal.aborted) {
        return new Response(null, {
          status: 499,
          statusText: "Client Closed Request",
        });
      }
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
