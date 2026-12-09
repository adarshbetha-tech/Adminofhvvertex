import React, { useEffect, useState } from "react";
import { LogOut, Menu, Moon, Search, Sun, User as UserIcon } from "lucide-react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { ADMIN_NAV_GROUPS, ADMIN_SECTION_LABELS } from "../config/navigation";
import { useAdminTheme } from "../context/AdminThemeContext";
import type { AdminUser } from "../types";
import NotificationCenter from "./NotificationCenter";

export interface AdminHeaderProps {
  activeSection: string;
  onSelectSection: (section: string) => void;
  onOpenMobile?: () => void;
  currentUser?: AdminUser | null;
  onLogout: () => void;
  healthStatus?: {
    status?: string;
    database?: { type?: string; connected?: boolean };
    service?: string;
    mode?: string;
    timestamp?: string;
  } | null;
}

export default function AdminHeader({
  activeSection,
  onSelectSection,
  onOpenMobile,
  currentUser,
  onLogout,
  healthStatus,
}: AdminHeaderProps) {
  const { toggleSidebar, isMobile } = useSidebar();
  const { theme, toggleTheme } = useAdminTheme();
  const [commandOpen, setCommandOpen] = useState(false);

  const currentTitle = ADMIN_SECTION_LABELS[activeSection] || "Dashboard";

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleMobileOpen = () => {
    if (isMobile) {
      toggleSidebar();
    }
    onOpenMobile?.();
  };

  const isHealthy = healthStatus?.status === "UP";
  const isPg = isHealthy && healthStatus?.database?.type === "PostgreSQL";
  const healthLabel = isPg
    ? "Live DB"
    : isHealthy
      ? "Local Mode"
      : "DB Offline";

  const displayName = currentUser?.fullName?.split(" ")[0] || "Administrator";
  const fullDisplayName = currentUser?.fullName || "Administrator";
  const initial = displayName.charAt(0).toUpperCase() || "A";

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={handleMobileOpen}
          aria-label="Open navigation menu"
          className="h-9 w-9 shrink-0 md:hidden"
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
        </Button>

        <div className="flex min-w-0 flex-col">
          <Breadcrumb className="hidden sm:block">
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <button
                    type="button"
                    onClick={() => onSelectSection("dashboard")}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    Home
                  </button>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <button
                    type="button"
                    onClick={() => onSelectSection("dashboard")}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    Admin
                  </button>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage className="text-xs font-semibold text-foreground">
                  {currentTitle}
                </BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>

          <h1
            className="truncate font-display text-sm font-bold text-foreground sm:text-base"
            data-testid="admin-header-title"
          >
            {currentTitle}
          </h1>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setCommandOpen(true)}
          aria-label="Search admin sections"
          data-testid="admin-command-trigger"
          className="h-9 gap-2 border-border bg-background px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground sm:w-48 sm:justify-between lg:w-56"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden truncate sm:inline">Jump to section...</span>
          </span>
          <kbd className="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground lg:inline-block">
            Ctrl K
          </kbd>
        </Button>

        {healthStatus && (
          <div
            className={cn(
              "hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium lg:inline-flex",
              isHealthy
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-destructive/30 bg-destructive/10 text-destructive",
            )}
            title={
              healthStatus.database?.type
                ? `Connected to ${healthStatus.database.type}`
                : "Local browser data mode"
            }
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                isHealthy ? "bg-emerald-600 dark:bg-emerald-400" : "bg-destructive",
              )}
              aria-hidden="true"
            />
            <span>{healthLabel}</span>
          </div>
        )}

        <NotificationCenter onSelectSection={onSelectSection} />

        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={toggleTheme}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          data-testid="admin-theme-toggle"
          className="h-9 w-9 shrink-0"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Open administrator profile menu"
              data-testid="admin-profile-menu-trigger"
              className="h-9 gap-2 px-2 sm:px-2.5"
            >
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
                aria-hidden="true"
              >
                {initial}
              </span>
              <span className="hidden flex-col items-start text-left leading-tight md:flex">
                <span className="text-xs font-semibold text-foreground">{displayName}</span>
                <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  {currentUser?.role || "ADMIN"}
                </span>
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="font-normal">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <UserIcon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{fullDisplayName}</span>
                </div>
                {currentUser?.email && (
                  <p className="truncate text-xs text-muted-foreground">{currentUser.email}</p>
                )}
                <span className="w-fit rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent-foreground">
                  {currentUser?.role || "ADMIN"}
                </span>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={onLogout}
              data-testid="admin-signout-btn"
              className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
            >
              <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
              <span>Sign Out</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
        <CommandInput placeholder="Search admin sections..." />
        <CommandList>
          <CommandEmpty>No matching section found.</CommandEmpty>
          {ADMIN_NAV_GROUPS.map((group) => (
            <CommandGroup key={group.groupTitle} heading={group.groupTitle}>
              {group.items.map((item) => {
                const IconComponent = item.icon;
                return (
                  <CommandItem
                    key={item.id}
                    value={`${item.label} ${item.id} ${group.groupTitle}`}
                    onSelect={() => {
                      onSelectSection(item.id);
                      setCommandOpen(false);
                    }}
                    className="cursor-pointer"
                  >
                    <IconComponent className="mr-2 h-4 w-4" aria-hidden="true" />
                    <span>{item.label}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </header>
  );
}
