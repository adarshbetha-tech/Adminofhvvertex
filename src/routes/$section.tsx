import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { adminSections } from "@/lib/admin";
import AdminShell from "@/admin/layouts/AdminShell";

export const Route = createFileRoute("/$section")({
  validateSearch: (s: Record<string, unknown>): { status?: string | undefined } => ({
    status: typeof s["status"] === "string" ? s["status"] : undefined,
  }),
  loader: ({ params }) => {
    const item = adminSections.find(([id]) => id === params.section);
    if (!item) throw notFound();
    return { label: item[1] };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.label ?? "Management"} | HV Vertex Admin` },
      {
        name: "description",
        content: `HV Vertex ${loaderData?.label ?? "management"} portal.`,
      },
    ],
  }),
  component: AdminSectionPage,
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

function AdminSectionPage() {
  const { section } = Route.useParams();
  const navigate = useNavigate();

  return (
    <AdminShell
      key={section}
      initialSection={section}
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
