import React from "react";
import { PanelLeftClose, PanelLeftOpen, Store } from "lucide-react";
import { Logo } from "@/components/Logo";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ADMIN_NAV_GROUPS } from "../config/navigation";
import { useAdminTheme } from "../context/AdminThemeContext";

export interface AdminSidebarProps {
  activeSection: string;
  onSelectSection: (section: string, params?: any) => void;
  collapsed?: boolean | undefined;
  onToggleCollapse?: (() => void) | undefined;
  mobileOpen?: boolean | undefined;
  onCloseMobile?: (() => void) | undefined;
  onNavigateStorefront?: (() => void) | undefined;
  healthStatus?: any;
}

export default function AdminSidebar({
  activeSection,
  onSelectSection,
  collapsed: collapsedProp,
  onToggleCollapse,
  onCloseMobile,
  onNavigateStorefront,
  healthStatus,
}: AdminSidebarProps) {
  const { state, isMobile, setOpenMobile, toggleSidebar } = useSidebar();
  const { theme } = useAdminTheme();
  const isCollapsed = collapsedProp ?? (state === "collapsed" && !isMobile);

  const handleNavClick = (sectionId: string) => {
    onSelectSection(sectionId);
    if (isMobile) {
      setOpenMobile(false);
    }
    onCloseMobile?.();
  };

  const handleToggle = () => {
    if (onToggleCollapse) {
      onToggleCollapse();
    } else {
      toggleSidebar();
    }
  };

  const isHealthy = healthStatus?.status === "UP";
  const isLiveDb = isHealthy && healthStatus?.database?.connected;
  const statusLabel = isLiveDb
    ? "Database Connected"
    : isHealthy
      ? "Local Mode"
      : "Database Disconnected";

  return (
    <Sidebar
      collapsible="icon"
      aria-label="Admin Navigation"
      className="border-r border-sidebar-border"
    >
      <SidebarHeader className="border-b border-sidebar-border px-3 py-3">
        <div
          className={cn(
            "flex items-center gap-2",
            isCollapsed ? "justify-center" : "justify-between",
          )}
        >
          <button
            type="button"
            onClick={() => handleNavClick("dashboard")}
            title="HV Vertex Admin"
            className="flex items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            {isCollapsed ? (
              <img
                src="/images/hv-vertex-favicon.png"
                alt="HV Vertex"
                className="h-7 w-7 shrink-0 object-contain"
              />
            ) : (
              <div className="flex flex-col">
                <Logo size="sm" onDark={theme === "dark"} />
                <span className="mt-0.5 text-[11px] font-medium text-muted-foreground">
                  Admin Console
                </span>
              </div>
            )}
          </button>

          {!isMobile && !isCollapsed && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleToggle}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>

        {!isMobile && isCollapsed && (
          <div className="mt-1 flex justify-center">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleToggle}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        )}
      </SidebarHeader>

      <SidebarContent className="px-1 py-2">
        {ADMIN_NAV_GROUPS.map((group) => (
          <SidebarGroup key={group.groupTitle} className="py-1.5">
            <SidebarGroupLabel className="px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {group.groupTitle}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const isActive = activeSection === item.id;
                  const IconComponent = item.icon;
                  return (
                    <SidebarMenuItem key={item.id}>
                      <SidebarMenuButton
                        type="button"
                        isActive={isActive}
                        tooltip={item.label}
                        data-section={item.id}
                        data-testid={`adm-nav-${item.id}`}
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => handleNavClick(item.id)}
                        className={cn(
                          "h-9 gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors duration-150",
                          isActive
                            ? "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground data-[active=true]:bg-primary data-[active=true]:text-primary-foreground"
                            : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                        )}
                      >
                        <IconComponent className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                        {item.badge !== undefined && (
                          <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                            {item.badge}
                          </span>
                        )}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-2.5">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              type="button"
              tooltip="Storefront"
              onClick={onNavigateStorefront || (() => handleNavClick("dashboard"))}
              className="h-9 gap-2.5 rounded-md border border-border bg-card px-2.5 text-sm font-medium text-foreground hover:bg-accent hover:text-accent-foreground"
            >
              <Store className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Storefront</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>

        {!isCollapsed && (
          <div className="mt-1 flex items-center gap-2 rounded-md border border-border bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
            <span
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                isHealthy ? "bg-emerald-600 dark:bg-emerald-400" : "bg-destructive",
              )}
              aria-hidden="true"
            />
            <span className="truncate font-medium">{statusLabel}</span>
          </div>
        )}
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
