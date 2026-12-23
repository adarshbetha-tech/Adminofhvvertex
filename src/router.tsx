import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient();
  const rawNonce =
    typeof globalThis !== "undefined" ? (globalThis as any).__hvGetCspNonce?.() : undefined;
  const ssrNonce = typeof rawNonce === "string" && rawNonce ? rawNonce : undefined;

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    ...(ssrNonce ? { ssr: { nonce: ssrNonce } } : {}),
  });

  return router;
};
