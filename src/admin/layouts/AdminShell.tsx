import React from "react";
import { AdminThemeProvider, useAdminTheme } from "../context/AdminThemeContext";
import { ToastProvider } from "../context/ToastContext";
import AdminLayout, { type AdminLayoutProps } from "./AdminLayout";
import "../styles/admin-theme.css";

function AdminThemedRoot({ children }: { children: React.ReactNode }) {
  const { theme } = useAdminTheme();
  return (
    <div
      data-admin-theme={theme}
      className={
        theme === "dark"
          ? "dark min-h-screen bg-background text-foreground"
          : "min-h-screen bg-background text-foreground"
      }
    >
      {children}
    </div>
  );
}

/**
 * Unified AdminShell used by both TanStack Router admin routes and standalone src/admin/App.tsx.
 * Provides scoped AdminThemeProvider, ToastProvider, and AdminLayout.
 */
export default function AdminShell(props: AdminLayoutProps) {
  return (
    <AdminThemeProvider>
      <ToastProvider>
        <AdminThemedRoot>
          <AdminLayout {...props} />
        </AdminThemedRoot>
      </ToastProvider>
    </AdminThemeProvider>
  );
}
