import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { adminSections } from "@/lib/admin";
import AdminShell from "@/admin/layouts/AdminShell";
import { getStoredSession } from "@/admin/services/authApi";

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
  const storeUrl =
    (typeof import.meta !== "undefined" &&
      (import.meta as { env?: Record<string, string | undefined> }).env?.["VITE_STORE_URL"]) ||
    "http://localhost:3000";
  window.location.assign(storeUrl);
}

function AdminSectionPage() {
  const { section } = Route.useParams();
  const navigate = useNavigate();
  const session = getStoredSession();

  return (
    <AdminShell
      key={section}
      initialSection={section}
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
