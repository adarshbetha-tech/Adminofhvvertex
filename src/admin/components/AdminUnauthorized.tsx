import React from "react";
import { Lock, ShieldAlert } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAdminTheme } from "../context/AdminThemeContext";
import type { AdminUser } from "../types";

export interface AdminUnauthorizedProps {
  errorStatus?: number | null | undefined;
  errorMessage?: string | null | undefined;
  currentUser?: AdminUser | null | undefined;
  onNavigateLogin?: (() => void) | undefined;
  onNavigateHome?: (() => void) | undefined;
  onDemoLogin?: (() => void) | undefined;
}

export default function AdminUnauthorized({
  errorStatus,
  errorMessage,
  currentUser,
  onNavigateLogin,
  onNavigateHome,
  onDemoLogin,
}: AdminUnauthorizedProps) {
  const { theme } = useAdminTheme();
  const isForbidden = errorStatus === 403;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <Card className="w-full max-w-lg border-border bg-card shadow-sm" role="alert">
        <CardContent className="p-8 text-center">
          <div className="mb-4 flex justify-center">
            <Logo size="md" onDark={theme === "dark"} />
          </div>

          <div
            className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-border bg-muted text-foreground"
            aria-hidden="true"
          >
            {isForbidden ? (
              <ShieldAlert className="h-6 w-6 text-destructive" />
            ) : (
              <Lock className="h-6 w-6 text-amber-600 dark:text-amber-400" />
            )}
          </div>

          <h1 className="font-display text-xl font-bold text-foreground">
            {isForbidden ? "Admin Access Restricted" : "Authentication Required"}
          </h1>

          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {isForbidden ? (
              <>
                You are currently signed in as <strong>{currentUser?.email}</strong> with role{" "}
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold text-foreground">
                  {currentUser?.role || "CUSTOMER"}
                </span>
                . Only accounts with verified <strong>ADMIN</strong> privileges can access the
                admin portal.
              </>
            ) : (
              errorMessage ||
              "You must be signed in with an authorized HV Vertex administrator account to view the admin portal."
            )}
          </p>

          <div className="mt-5 rounded-md border border-border bg-muted/60 p-3 text-left text-xs text-muted-foreground">
            <strong>Notice:</strong> Sign in with your administrator credentials via the Store
            Portal.
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            {onNavigateHome && (
              <Button type="button" variant="outline" onClick={onNavigateHome}>
                Reset to Dashboard
              </Button>
            )}
            {onDemoLogin && !isForbidden && (
              <Button type="button" variant="secondary" onClick={onDemoLogin}>
                Sign In Directly (Local Demo)
              </Button>
            )}
            <Button type="button" onClick={onNavigateLogin}>
              {isForbidden ? "Switch to Admin Account" : "Sign In via Store Portal"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
