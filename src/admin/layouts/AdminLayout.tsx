import React, { useState, useEffect, useCallback, Suspense, lazy } from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import AdminSidebar from "../components/AdminSidebar";
import AdminHeader from "../components/AdminHeader";
import { verifyAdminAuthorization, getSystemHealth } from "../services/adminApi";
import { logoutUser, getCurrentUser } from "../services/authApi";
import AdminUnauthorized from "../components/AdminUnauthorized";
import type { AdminUser } from "../types";
import "../styles/AdminPortal.css";
import "../styles/admin-theme.css";

// Lazy-loaded Admin Page Modules for optimal bundle splitting
const AdminDashboard = lazy(() => import("../pages/Dashboard"));
const AdminProducts = lazy(() => import("../pages/Products"));
const AdminCategories = lazy(() => import("../pages/Categories"));
const AdminInventory = lazy(() => import("../pages/Inventory"));
const AdminOrders = lazy(() => import("../pages/Orders"));
const AdminSalesAnalytics = lazy(() => import("../pages/SalesAnalytics"));
const AdminPayments = lazy(() => import("../pages/Payments"));
const AdminQuotes = lazy(() => import("../pages/Quotes"));
const AdminDiscounts = lazy(() => import("../pages/Discounts"));
const AdminReplacements = lazy(() => import("../pages/Replacements"));
const AdminReviews = lazy(() => import("../pages/Reviews"));
const AdminCustomers = lazy(() => import("../pages/Customers"));
const AdminMessages = lazy(() => import("../pages/Messages"));
const AdminNewsletter = lazy(() => import("../pages/Newsletter"));
const AdminReports = lazy(() => import("../pages/Reports"));
const AdminUsers = lazy(() => import("../pages/Users"));
const AdminSettings = lazy(() => import("../pages/Settings"));
const AdminAuditLogs = lazy(() => import("../pages/AuditLogs"));

// Branded loading fallback matching HV VERTEX design tokens
function AdminPageLoader() {
  return (
    <div
      className="flex min-h-[360px] flex-col items-center justify-center px-6 py-12 text-center"
      role="status"
      aria-live="polite"
    >
      <div
        className="mb-4 h-9 w-9 animate-spin rounded-full border-2 border-border border-t-primary"
        aria-hidden="true"
      />
      <h2 className="font-display text-base font-bold text-foreground">Loading section...</h2>
      <p className="mt-1 text-sm text-muted-foreground">Preparing workspace view</p>
    </div>
  );
}

export interface AdminLayoutProps {
  onNavigateHome?: (() => void) | undefined;
  onNavigateLogin?: ((destination?: string) => void) | undefined;
  initialSection?: string | undefined;
  currentUser?: AdminUser | null | undefined;
}

export interface AuthErrorState {
  status: number;
  message: string;
}

export default function AdminLayout({
  onNavigateHome,
  onNavigateLogin,
  initialSection = "dashboard",
  currentUser = null,
}: AdminLayoutProps) {
  const [activeSection, setActiveSection] = useState<string>(initialSection);
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [mobileOpen, setMobileOpen] = useState<boolean>(false);

  // Authentication & Authorization state
  const [authLoading, setAuthLoading] = useState<boolean>(!currentUser);
  const [adminUser, setAdminUser] = useState<AdminUser | null>(currentUser);
  const [authError, setAuthError] = useState<AuthErrorState | null>(null);

  // Health telemetry
  const [healthStatus, setHealthStatus] = useState<any>(null);

  const checkAuthorization = useCallback(async () => {
    try {
      if (!currentUser) setAuthLoading(true);
      setAuthError(null);

      const authRes = await verifyAdminAuthorization();
      setAdminUser(authRes?.user || null);

      const health = await getSystemHealth().catch(() => null);
      setHealthStatus(health);
    } catch (err: any) {
      const status = err.status || 401;

      if (status === 401 && typeof onNavigateLogin === "function") {
        const destination =
          typeof window !== "undefined" &&
          window.location.pathname &&
          window.location.pathname !== "/login"
            ? window.location.pathname + window.location.search
            : "/";
        onNavigateLogin(destination);
      }

      if (status === 403) {
        try {
          const res = getCurrentUser?.();
          if (res && typeof res.then === "function") {
            res
              .then((data: any) => {
                if (data?.user) setAdminUser(data.user);
              })
              .catch(() => {});
          }
        } catch {
          // ignore
        }
      }

      setAuthError({
        status,
        message: err.message || "Admin authorization check failed.",
      });
    } finally {
      setAuthLoading(false);
    }
  }, [onNavigateLogin, currentUser]);

  useEffect(() => {
    checkAuthorization();
  }, [checkAuthorization]);

  // Synchronize activeSection with window.location on browser back/forward navigation
  useEffect(() => {
    const handlePopState = () => {
      if (typeof window === "undefined") return;
      const path = window.location.pathname || "/";
      const cleanPath = path.startsWith("/admin/")
        ? path.replace("/admin/", "")
        : path === "/admin" || path === "/admin/"
          ? ""
          : path.replace(/^\//, "");
      const section = cleanPath.split("/")[0] || "dashboard";
      setActiveSection(section);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (initialSection) {
      setActiveSection(initialSection);
    }
  }, [initialSection]);

  const [sectionParams, setSectionParams] = useState<any>(null);

  const handleSelectSection = (sectionId: string, params: any = null) => {
    setActiveSection(sectionId);
    if (sectionId === "orders" || sectionId === "inventory" || sectionId === "quotes") {
      setSectionParams(params);
    } else {
      setSectionParams(null);
    }
    const targetUrl = sectionId === "dashboard" ? "/" : `/${sectionId}`;
    if (window.location.pathname !== targetUrl) {
      window.history.pushState(null, "", targetUrl);
    }
    if (typeof document !== "undefined") {
      const label = sectionId.replace(/-/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
      document.title =
        sectionId === "dashboard" ? "HV Vertex Admin Portal" : `${label} — HV Vertex Admin`;
    }
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? "auto" : "smooth" });
  };

  const handleLogout = async () => {
    try {
      await logoutUser();
    } catch {
      // Ignored
    }
    if (typeof onNavigateLogin === "function") {
      onNavigateLogin();
    }
  };

  // Loading Screen
  if (authLoading) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-background p-8 text-foreground"
        role="status"
      >
        <div className="text-center">
          <div
            className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-2 border-border border-t-primary"
            aria-hidden="true"
          />
          <h2 className="font-display text-lg font-bold text-foreground">
            Verifying Admin Session
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Checking administrator access permissions...
          </p>
        </div>
      </div>
    );
  }

  // Access Denied / Unauthorized Screen
  if (authError) {
    return (
      <AdminUnauthorized
        errorStatus={authError.status}
        errorMessage={authError.message}
        currentUser={currentUser || adminUser}
        onNavigateLogin={() =>
          typeof onNavigateLogin === "function" ? onNavigateLogin("/") : undefined
        }
        onNavigateHome={onNavigateHome}
      />
    );
  }

  // Render Admin Shell
  return (
    <SidebarProvider
      open={!collapsed}
      onOpenChange={(nextOpen) => setCollapsed(!nextOpen)}
      className="min-h-screen w-full bg-background text-foreground"
    >
      <AdminSidebar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed(!collapsed)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onNavigateStorefront={onNavigateHome}
        healthStatus={healthStatus}
      />

      <SidebarInset className="flex min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <AdminHeader
          activeSection={activeSection}
          onSelectSection={handleSelectSection}
          onOpenMobile={() => setMobileOpen(true)}
          currentUser={adminUser}
          onLogout={handleLogout}
          healthStatus={healthStatus}
        />

        <main className="adm-content min-w-0 flex-1 p-4 sm:p-6" id="admin-main-content">
          <Suspense fallback={<AdminPageLoader />}>
            {activeSection === "dashboard" && (
              <AdminDashboard
                onNavigateSection={handleSelectSection}
                onNavigateStorefront={onNavigateHome}
              />
            )}
            {activeSection === "products" && <AdminProducts />}
            {activeSection === "categories" && <AdminCategories />}
            {activeSection === "inventory" && (
              <AdminInventory
                initialStatusFilter={
                  sectionParams?.statusFilter ||
                  (typeof sectionParams === "string" ? sectionParams : "all")
                }
              />
            )}
            {activeSection === "orders" && (
              <AdminOrders
                initialFilter={
                  sectionParams?.filter ||
                  (typeof sectionParams === "string" ? sectionParams : "all")
                }
                initialDateFilter={
                  sectionParams?.dateFilter ||
                  (typeof sectionParams === "string" && sectionParams.toLowerCase() === "today"
                    ? "today"
                    : "all")
                }
              />
            )}
            {activeSection === "sales-analytics" && (
              <AdminSalesAnalytics
                onNavigateOrders={(filter: any) => handleSelectSection("orders", filter)}
              />
            )}
            {activeSection === "payments" && (
              <AdminPayments
                onNavigateOrders={(filter: any) => handleSelectSection("orders", filter)}
              />
            )}
            {activeSection === "quotes" && (
              <AdminQuotes
                initialStatusFilter={
                  sectionParams?.statusFilter ||
                  sectionParams?.filter ||
                  (typeof sectionParams === "string" ? sectionParams : "all")
                }
              />
            )}
            {activeSection === "discounts" && <AdminDiscounts />}
            {activeSection === "replacements" && (
              <AdminReplacements
                onNavigateOrders={(filter?: string) => handleSelectSection("orders", filter)}
              />
            )}
            {activeSection === "reviews" && <AdminReviews />}
            {activeSection === "customers" && <AdminCustomers currentAdminUser={adminUser} />}
            {activeSection === "messages" && <AdminMessages />}
            {activeSection === "newsletter" && <AdminNewsletter />}
            {activeSection === "reports" && (
              <AdminReports onNavigateSection={handleSelectSection} />
            )}
            {activeSection === "users" && <AdminUsers currentAdminUser={adminUser} />}
            {activeSection === "settings" && (
              <AdminSettings healthStatus={healthStatus} currentAdminUser={adminUser} />
            )}
            {(activeSection === "audit-logs" || activeSection === "audit") && <AdminAuditLogs />}
            {![
              "dashboard",
              "products",
              "categories",
              "inventory",
              "orders",
              "sales-analytics",
              "payments",
              "quotes",
              "discounts",
              "replacements",
              "reviews",
              "customers",
              "messages",
              "newsletter",
              "reports",
              "users",
              "settings",
              "audit-logs",
              "audit",
            ].includes(activeSection) && (
              <AdminDashboard
                onNavigateSection={handleSelectSection}
                onNavigateStorefront={onNavigateHome}
              />
            )}
          </Suspense>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
