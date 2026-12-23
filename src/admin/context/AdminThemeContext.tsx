import React, { createContext, useContext, useState, useEffect, useCallback } from "react";

export type AdminTheme = "light" | "dark";

export const ADMIN_THEME_STORAGE_KEY = "vx-admin-theme-v1";

export interface AdminThemeContextValue {
  theme: AdminTheme;
  setTheme: (theme: AdminTheme) => void;
  toggleTheme: () => void;
}

const AdminThemeContext = createContext<AdminThemeContextValue | null>(null);

function readInitialAdminTheme(): AdminTheme {
  if (typeof window === "undefined") return "light";
  try {
    const stored = window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY);
    return stored === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function AdminThemeProvider({
  children,
  defaultTheme,
}: {
  children: React.ReactNode;
  defaultTheme?: AdminTheme;
}) {
  const [theme, setThemeState] = useState<AdminTheme>(
    () => defaultTheme ?? readInitialAdminTheme(),
  );

  const setTheme = useCallback((next: AdminTheme) => {
    setThemeState(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(ADMIN_THEME_STORAGE_KEY, next);
      } catch {
        // ignore storage quota errors
      }
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [theme, setTheme]);

  // Sync data-admin-theme on documentElement while AdminShell is mounted so Radix portals inherit admin tokens;
  // clean up on unmount so storefront routes remain completely unaffected.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.setAttribute("data-admin-theme", theme);
    return () => {
      root.removeAttribute("data-admin-theme");
    };
  }, [theme]);

  return (
    <AdminThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </AdminThemeContext.Provider>
  );
}

export function useAdminTheme(): AdminThemeContextValue {
  const ctx = useContext(AdminThemeContext);
  if (!ctx) {
    return {
      theme: "light",
      setTheme: () => {},
      toggleTheme: () => {},
    };
  }
  return ctx;
}
