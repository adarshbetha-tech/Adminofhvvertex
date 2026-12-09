import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { pageHead } from "@/components/PageShell";
import AdminShell from "@/admin/layouts/AdminShell";
import { getStoredSession } from "@/admin/services/authApi";

export const Route = createFileRoute("/")({
  head: pageHead("Dashboard", "HV Vertex store management dashboard."),
  component: AdminIndexPage,
});

function navigateToStorefront() {
  if (typeof window === "undefined") return;
  const storeUrl =
    (typeof import.meta !== "undefined" &&
      (import.meta as { env?: Record<string, string | undefined> }).env?.["VITE_STORE_URL"]) ||
    "http://localhost:3000";
  window.location.assign(storeUrl);
}

function AdminIndexPage() {
  const navigate = useNavigate();
  const session = getStoredSession();

  return (
    <AdminShell
      initialSection="dashboard"
      currentUser={session}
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
