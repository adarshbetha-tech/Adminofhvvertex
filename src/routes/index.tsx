import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { pageHead } from "@/components/PageShell";
import AdminShell from "@/admin/layouts/AdminShell";

export const Route = createFileRoute("/")({
  head: pageHead("Dashboard", "HV Vertex store management dashboard."),
  component: AdminIndexPage,
});

function navigateToStorefront() {
  if (typeof window === "undefined") return;
  const configured =
    (typeof import.meta !== "undefined" &&
      (import.meta as { env?: Record<string, string | undefined> }).env?.["VITE_STORE_URL"]) ||
    "";
  const isLocalHost =
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "[::1]";
  const cleanConfigured = configured.trim();
  const isConfiguredLocal = /localhost|127\.0\.0\.1/i.test(cleanConfigured);
  const storeUrl =
    cleanConfigured && (isLocalHost || !isConfiguredLocal)
      ? cleanConfigured
      : isLocalHost
        ? "http://localhost:3000"
        : "https://hvvertex.in";
  window.location.assign(storeUrl);
}

function AdminIndexPage() {
  const navigate = useNavigate();

  return (
    <AdminShell
      initialSection="dashboard"
      currentUser={null}
      onNavigateHome={navigateToStorefront}
      onNavigateLogin={(dest) => {
        navigate({
          to: "/login",
          search: { redirect: (dest && dest.startsWith("/") ? dest : "/") as any },
        });
      }}
    />
  );
}
