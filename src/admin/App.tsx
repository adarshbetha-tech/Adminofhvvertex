import React, { useState, useEffect, Suspense, lazy } from "react";
import { Logo } from "@/components/Logo";
import { getCurrentUser, logoutUser } from "./services/authApi";
import { AdminUser } from "./types";

const AdminShell = lazy(() => import("./layouts/AdminShell"));
const Login = lazy(() => import("./pages/Login"));

function getSectionFromPath(): string {
  if (typeof window === "undefined") return "dashboard";
  const path = window.location.pathname;
  if (path.startsWith("/admin/")) {
    return path.replace("/admin/", "").split("/")[0] || "dashboard";
  }
  return "dashboard";
}

function BrandedLoadingScreen({ message = "Loading Admin Portal..." }: { message?: string }) {
  return (
    <div
      className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900"
      role="status"
    >
      <div className="text-center">
        <div className="mb-4 flex justify-center">
          <Logo size="lg" />
        </div>
        <div
          className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-2 border-slate-200 border-t-emerald-600"
          aria-hidden="true"
        />
        <h2 className="font-display text-lg font-bold">HV VERTEX Admin Portal</h2>
        <p className="mt-1 text-sm text-slate-500">{message}</p>
      </div>
    </div>
  );
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<AdminUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [adminSection, setAdminSection] = useState<string>(getSectionFromPath);

  useEffect(() => {
    // Verify active administrator session against the server (GET /api/auth/me)
    getCurrentUser()
      .then((res: any) => {
        if (res?.user && (res.user.role === "ADMIN" || res.user.role === "SUPER_ADMIN")) {
          setCurrentUser(res.user);
          if (
            typeof window !== "undefined" &&
            (window.location.pathname === "/login" || window.location.pathname === "/")
          ) {
            window.history.replaceState(null, "", "/admin");
          }
        } else {
          setCurrentUser(null);
          if (
            typeof window !== "undefined" &&
            (window.location.pathname === "/" || window.location.pathname.startsWith("/admin"))
          ) {
            window.history.replaceState(null, "", "/login");
          }
        }
      })
      .catch(() => {
        setCurrentUser(null);
        if (
          typeof window !== "undefined" &&
          (window.location.pathname === "/" || window.location.pathname.startsWith("/admin"))
        ) {
          window.history.replaceState(null, "", "/login");
        }
      })
      .finally(() => {
        setCheckingAuth(false);
      });

    // Handle back/forward browser navigation
    const handlePopState = () => {
      setAdminSection(getSectionFromPath());
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const handleLoginSuccess = (user: AdminUser) => {
    setCurrentUser(user);
    setAdminSection("dashboard");
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", "/admin");
    }
  };

  const handleLogout = async () => {
    await logoutUser();
    setCurrentUser(null);
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", "/login");
    }
  };

  if (checkingAuth) {
    return <BrandedLoadingScreen />;
  }

  // If unauthenticated, render the functional Admin Login page directly
  if (!currentUser) {
    return (
      <Suspense fallback={<BrandedLoadingScreen message="Loading Admin Sign In..." />}>
        <Login
          onLoginSuccess={handleLoginSuccess}
          onNavigateHome={() => setAdminSection("dashboard")}
        />
      </Suspense>
    );
  }

  // Authenticated Admin Shell
  return (
    <Suspense fallback={<BrandedLoadingScreen message="Loading Admin Portal..." />}>
      <AdminShell
        currentUser={currentUser}
        initialSection={adminSection}
        onNavigateHome={() => {
          setAdminSection("dashboard");
          window.history.pushState(null, "", "/admin");
        }}
        onNavigateLogin={handleLogout}
      />
    </Suspense>
  );
}
