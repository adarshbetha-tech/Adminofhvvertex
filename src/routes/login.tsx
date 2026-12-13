import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { pageHead } from "@/components/PageShell";
import AdminLogin from "@/admin/pages/Login";
import { AdminThemeProvider, useAdminTheme } from "@/admin/context/AdminThemeContext";
import { ToastProvider } from "@/admin/context/ToastContext";
import { getCurrentUser } from "@/admin/services/authApi";
import "@/admin/styles/admin-theme.css";

function getSafeRedirect(raw?: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/login")) {
    return "/";
  }
  return raw;
}

export const Route = createFileRoute("/login")({
  validateSearch: (s: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: typeof s["redirect"] === "string" ? s["redirect"] : undefined,
  }),
  head: pageHead("Sign In", "Sign in to the HV Vertex Admin Portal."),
  component: AdminLoginRoute,
});

function AdminLoginThemedContainer() {
  const { theme } = useAdminTheme();
  const navigate = useNavigate();
  const { redirect } = Route.useSearch();

  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then((res) => {
        if (!active) return;
        if (res?.user && (res.user.role === "ADMIN" || res.user.role === "SUPER_ADMIN")) {
          navigate({ to: getSafeRedirect(redirect) as any, replace: true });
        }
      })
      .catch(() => {
        // Not authenticated — stay on login page
      });
    return () => {
      active = false;
    };
  }, [navigate, redirect]);

  return (
    <div
      data-admin-theme={theme}
      className={
        theme === "dark"
          ? "dark min-h-screen bg-background text-foreground"
          : "min-h-screen bg-background text-foreground"
      }
    >
      <AdminLogin
        onLoginSuccess={() => {
          navigate({ to: getSafeRedirect(redirect) as any, replace: true });
        }}
      />
    </div>
  );
}

function AdminLoginRoute() {
  return (
    <AdminThemeProvider>
      <ToastProvider>
        <AdminLoginThemedContainer />
      </ToastProvider>
    </AdminThemeProvider>
  );
}
