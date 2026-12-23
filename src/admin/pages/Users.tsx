import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Users,
  Shield,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  Calendar,
  Crown,
  Lock,
  AlertTriangle,
} from "lucide-react";
import { getAdminCustomers, updateAdminUserRole } from "../services/adminApi";
import { useToast } from "../context/ToastContext";
import {
  PageHeader,
  StatCard,
  FilterBar,
  DataTable,
  StatusBadge,
  ErrorState,
  type AdminColumnDef,
} from "../components/ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Formats ISO timestamp to local readable date
const formatDate = (isoString: any) => {
  if (!isoString) return "—";
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

// Generates 2-letter uppercase initials for user avatars
const getInitials = (name: any) => {
  if (!name) return "U";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return parts[0].slice(0, 2).toUpperCase();
};

// Checks if a date falls within the last 30 days
const isRecentlyRegistered = (dateStr: any) => {
  if (!dateStr) return true;
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return true;
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  return date.getTime() >= thirtyDaysAgo;
};

// Helper for role badge styling
const getRoleBadge = (role: string): { label: string; tone: "success" | "info" | "neutral" } => {
  switch (role) {
    case "ADMIN":
      return { label: "ADMIN", tone: "success" };
    case "B2B":
      return { label: "B2B WHOLESALE", tone: "info" };
    case "CUSTOMER":
      return { label: "CUSTOMER", tone: "neutral" };
    default:
      return { label: role || "USER", tone: "neutral" };
  }
};

interface AdminUsersProps {
  currentAdminUser?: any;
}

export default function AdminUsers({ currentAdminUser }: AdminUsersProps) {
  const toast = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspectingUser, setInspectingUser] = useState<any>(null);

  // Search & Filters & Pagination
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Role & status management state
  const [selectedRole, setSelectedRole] = useState("CUSTOMER");
  const [selectedStatus, setSelectedStatus] = useState("ACTIVE");
  const [roleUpdating, setRoleUpdating] = useState(false);
  const [roleFeedback, setRoleFeedback] = useState<{ type: string; text: string } | null>(null);

  useEffect(() => {
    if (inspectingUser) {
      setSelectedRole(inspectingUser.role || "CUSTOMER");
      setSelectedStatus(inspectingUser.status || "ACTIVE");
      setRoleFeedback(null);
    }
  }, [inspectingUser]);

  const loadUsers = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);

        const res = await getAdminCustomers({ page: 1, limit: 50 });
        const customerList: any[] =
          res?.customers && Array.isArray(res.customers) ? res.customers : [];

        // Merge current active admin user with loaded accounts
        const unified: any[] = [];

        if (currentAdminUser && currentAdminUser.email) {
          unified.push({
            id: currentAdminUser.id || "admin-current",
            fullName: currentAdminUser.fullName || "Chief Engineer (Administrator)",
            email: currentAdminUser.email,
            role: currentAdminUser.role || "ADMIN",
            phone: currentAdminUser.phone || "+91 98765 11111",
            mfaEnabled: currentAdminUser.mfaEnabled ?? true,
            status: "ACTIVE",
            createdAt: currentAdminUser.createdAt || "2026-01-01T08:00:00.000Z",
            lastLoginAt: currentAdminUser.lastLoginAt || new Date().toISOString(),
          });
        }

        customerList.forEach((c: any) => {
          if (!unified.some((u: any) => u.email === c.email || (u.id && u.id === c.id))) {
            unified.push({
              id: c.id || `user-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
              fullName: c.fullName || "Registered User",
              email: c.email,
              role: c.role || "CUSTOMER",
              phone: c.phone || "—",
              companyName: c.companyName,
              gstin: c.gstin,
              mfaEnabled: Boolean(c.mfaEnabled),
              status: c.status || "ACTIVE",
              createdAt: c.createdAt || "2026-02-15T10:00:00.000Z",
              lastLoginAt: c.lastLoginAt || null,
            });
          }
        });

        setUsers(unified);
        if (isRefresh) {
          toast.success("User accounts refreshed");
        }
      } catch (err: any) {
        const errMsg = (err as any)?.message || "Failed to query system user accounts.";
        setError(errMsg);
        toast.error(errMsg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentAdminUser, toast],
  );

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleUpdateUserRole = async (e?: any) => {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    if (!inspectingUser || roleUpdating) return;

    try {
      setRoleUpdating(true);
      setRoleFeedback(null);

      await updateAdminUserRole(inspectingUser.id, {
        role: selectedRole,
        status: selectedStatus === "ACTIVE" ? "ACTIVE" : "SUSPENDED",
        isActive: selectedStatus === "ACTIVE",
      });

      const successText = `User ${inspectingUser.fullName} role updated to ${selectedRole} (${selectedStatus}) successfully.`;
      setRoleFeedback({
        type: "success",
        text: successText,
      });
      toast.success(successText);

      setInspectingUser((prev: any) =>
        prev ? { ...prev, role: selectedRole, status: selectedStatus } : null,
      );
      setUsers((prev) =>
        prev.map((u) =>
          u.id === inspectingUser.id ? { ...u, role: selectedRole, status: selectedStatus } : u,
        ),
      );

      loadUsers(true);
    } catch (err: any) {
      const errText = (err as any)?.message || "Failed to update user role and account status.";
      setRoleFeedback({
        type: "error",
        text: errText,
      });
      toast.error(errText);
    } finally {
      setRoleUpdating(false);
    }
  };

  // Filtered users calculation
  const filteredUsers = useMemo(() => {
    return users.filter((u: any) => {
      const term = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !term ||
        (u.fullName && u.fullName.toLowerCase().includes(term)) ||
        (u.email && u.email.toLowerCase().includes(term)) ||
        (u.role && u.role.toLowerCase().includes(term)) ||
        (u.id && u.id.toLowerCase().includes(term)) ||
        (u.companyName && u.companyName.toLowerCase().includes(term));

      const matchesRole = roleFilter === "all" || u.role === roleFilter;
      const isInactiveUser =
        u.status === "INACTIVE" || u.status === "SUSPENDED" || u.isActive === false;
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "ACTIVE" && !isInactiveUser) ||
        (statusFilter === "INACTIVE" && isInactiveUser);

      return matchesSearch && matchesRole && matchesStatus;
    });
  }, [users, searchQuery, roleFilter, statusFilter]);

  const totalPages = Math.ceil(filteredUsers.length / pageSize) || 1;
  const paginatedUsers = useMemo(
    () => filteredUsers.slice((page - 1) * pageSize, page * pageSize),
    [filteredUsers, page],
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() || roleFilter !== "all" || statusFilter !== "all",
  );

  const handleClearFilters = () => {
    setSearchQuery("");
    setRoleFilter("all");
    setStatusFilter("all");
    setPage(1);
  };

  const totalUsersCount = users.length;
  const activeUsersCount = users.filter((u: any) => u.status !== "INACTIVE").length;
  const adminUsersCount = users.filter((u) => u.role === "ADMIN").length;
  const recentlyRegisteredCount = users.filter((u) => isRecentlyRegistered(u.createdAt)).length;

  const columns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "user",
        header: "User & Identity",
        cell: ({ row }) => {
          const user = row.original;
          return (
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                {getInitials(user.fullName)}
              </div>
              <div className="space-y-0.5">
                <div className="font-medium text-foreground">{user.fullName}</div>
                {user.companyName && (
                  <div className="text-xs text-muted-foreground">{user.companyName}</div>
                )}
                {user.id && (
                  <div className="font-mono text-[11px] text-muted-foreground">
                    ID: {String(user.id).slice(0, 8)}...
                  </div>
                )}
              </div>
            </div>
          );
        },
      },
      {
        id: "email",
        header: "Email Address",
        cell: ({ row }) => (
          <code className="font-mono text-xs text-foreground">{row.original.email}</code>
        ),
      },
      {
        id: "role",
        header: "System Role",
        cell: ({ row }) => {
          const roleBadge = getRoleBadge(row.original.role);
          return <StatusBadge tone={roleBadge.tone} label={roleBadge.label} />;
        },
      },
      {
        id: "mfa",
        header: "Security / MFA",
        cell: ({ row }) => {
          const user = row.original;
          return user.mfaEnabled ? (
            <StatusBadge tone="success" label="TOTP Enabled" />
          ) : (
            <StatusBadge tone="warning" label="Recommended" />
          );
        },
      },
      {
        id: "createdAt",
        header: "Registration Date",
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {formatDate(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const inactive =
            row.original.status === "INACTIVE" ||
            row.original.status === "SUSPENDED" ||
            row.original.isActive === false;
          return (
            <StatusBadge
              tone={inactive ? "neutral" : "success"}
              label={inactive ? "Suspended" : "Active"}
            />
          );
        },
      },
      {
        id: "actions",
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const user = row.original;
          return (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setInspectingUser(user)}
                data-testid={`inspect-user-${user.id || user.email}`}
                title={`Inspect security profile for ${user.fullName}`}
              >
                Inspect Profile
              </Button>
            </div>
          );
        },
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin Users & Access Control"
        description="Configure role privileges, verify user accounts, and review access policies."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => loadUsers(true)}
            disabled={loading || refreshing}
            data-testid="refresh-users-btn"
            title="Refresh users directory"
          >
            <RefreshCw
              className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            {refreshing ? "Refreshing..." : "Refresh Users"}
          </Button>
        }
      />

      {/* Security Provisioning Banner */}
      <div
        role="status"
        className="flex items-start gap-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3.5 text-sm text-foreground"
      >
        <ShieldCheck
          className="mt-0.5 h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400"
          aria-hidden="true"
        />
        <div className="leading-relaxed">
          <strong className="font-semibold">Controlled Administration Policy:</strong> Public
          registration of administrator accounts is blocked by the server-side validator. New
          administrators must be provisioned via the CLI procedure (
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
            node src/scripts/seedAdmin.js
          </code>
          ) to prevent privilege escalation.
        </div>
      </div>

      {error && (
        <ErrorState title="User Directory Notice" message={error} onRetry={() => loadUsers(true)} />
      )}

      {/* Summary KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total Users"
          value={totalUsersCount.toLocaleString("en-IN")}
          icon={Users}
          loading={loading && !users.length}
        />
        <StatCard
          label="Active Users"
          value={activeUsersCount.toLocaleString("en-IN")}
          icon={CheckCircle2}
          changeTone="positive"
          loading={loading && !users.length}
        />
        <StatCard
          label="Admin Users"
          value={adminUsersCount.toLocaleString("en-IN")}
          icon={Shield}
          loading={loading && !users.length}
        />
        <StatCard
          label="Recent Registrations"
          value={recentlyRegisteredCount.toLocaleString("en-IN")}
          icon={Calendar}
          loading={loading && !users.length}
        />
      </div>

      {/* Current Active Administrator Card */}
      {currentAdminUser && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <div className="flex items-center gap-2">
              <Crown className="h-4 w-4 text-primary" aria-hidden="true" />
              <CardTitle className="text-base">Current Active Administrator</CardTitle>
            </div>
            <StatusBadge tone="success" label="Session Active" />
          </CardHeader>
          <CardContent className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <span className="text-xs text-muted-foreground">Full Name</span>
              <div className="font-semibold text-foreground">
                {currentAdminUser.fullName || "Administrator"}
              </div>
            </div>
            <div>
              <span className="text-xs text-muted-foreground">Email Address</span>
              <div>
                <code className="font-mono text-xs text-foreground">{currentAdminUser.email}</code>
              </div>
            </div>
            <div>
              <span className="text-xs text-muted-foreground">System Role</span>
              <div className="pt-0.5">
                <StatusBadge tone="success" label={currentAdminUser.role} />
              </div>
            </div>
            <div>
              <span className="text-xs text-muted-foreground">Two-Factor Authentication</span>
              <div className="pt-0.5">
                {currentAdminUser.mfaEnabled ? (
                  <StatusBadge tone="success" label="TOTP Enabled" />
                ) : (
                  <StatusBadge tone="warning" label="Recommended" />
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Search and Filters */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setPage(1);
        }}
        searchPlaceholder="Search by user name, email, or role..."
        searchLabel="Search users"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={handleClearFilters}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by role"
            >
              <option value="all">All Roles ({users.length})</option>
              <option value="ADMIN">Administrators ({adminUsersCount})</option>
              <option value="B2B">B2B Wholesale Accounts</option>
              <option value="CUSTOMER">Retail Customers</option>
            </select>

            <select
              className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by account status"
            >
              <option value="all">All Statuses</option>
              <option value="ACTIVE">Active Accounts</option>
              <option value="INACTIVE">Inactive / Suspended</option>
            </select>
          </div>
        }
      />

      {/* Users Table */}
      <DataTable
        columns={columns}
        data={paginatedUsers}
        loading={loading}
        skeletonRows={6}
        ariaLabel="System users list"
        toolbarLeft={
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">
              System Identity &amp; Access Directory
            </span>
            <span className="text-xs text-muted-foreground">
              Displaying {filteredUsers.length} of {users.length} registered accounts
            </span>
            <StatusBadge tone="success" label="Server-Enforced RBAC" />
          </div>
        }
        emptyTitle={hasActiveFilters ? "No Matching Users Found" : "No Users Registered"}
        emptyDescription={
          hasActiveFilters
            ? "No system user accounts match your search query or filter criteria. Clear your filters to view all registered users."
            : "No user identity accounts are currently active in the system."
        }
        onClearFilters={hasActiveFilters ? handleClearFilters : undefined}
        getRowId={(row) => String(row.id || row.email)}
        pagination={
          filteredUsers.length > 0
            ? {
                page,
                limit: pageSize,
                totalItems: filteredUsers.length,
                totalPages,
              }
            : undefined
        }
        pageSizeOptions={[10]}
        onPageChange={setPage}
      />

      {/* User Security Profile & Role Dialog */}
      <Dialog
        open={Boolean(inspectingUser)}
        onOpenChange={(open) => !open && setInspectingUser(null)}
      >
        <DialogContent
          className="max-h-[90vh] max-w-2xl overflow-y-auto"
          aria-labelledby="user-inspect-title"
        >
          {inspectingUser && (
            <>
              <DialogHeader className="border-b border-border pb-4">
                <DialogTitle id="user-inspect-title">
                  User Security Profile: {inspectingUser.fullName}
                </DialogTitle>
                <DialogDescription>
                  Review account credentials, access scope, and role assignments.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-5">
                {/* User Hero */}
                <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-muted/40 p-4">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-bold text-primary">
                    {getInitials(inspectingUser.fullName)}
                  </div>
                  <div className="space-y-1">
                    <div className="text-lg font-bold text-foreground">
                      {inspectingUser.fullName}
                    </div>
                    <div>
                      <code className="font-mono text-xs text-muted-foreground">
                        {inspectingUser.email}
                      </code>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <StatusBadge
                        tone={getRoleBadge(inspectingUser.role).tone}
                        label={getRoleBadge(inspectingUser.role).label}
                      />
                      <StatusBadge
                        tone={inspectingUser.status === "INACTIVE" ? "neutral" : "success"}
                        label={inspectingUser.status || "Active"}
                      />
                      {inspectingUser.mfaEnabled ? (
                        <StatusBadge tone="success" label="TOTP Enabled" />
                      ) : (
                        <StatusBadge tone="warning" label="MFA Optional" />
                      )}
                    </div>
                  </div>
                </div>

                {/* Account Details Grid */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    Identity &amp; Security Details
                  </h3>
                  <div className="grid gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-lg border border-border bg-card p-3">
                      <div className="text-xs text-muted-foreground">User Identifier (UUID)</div>
                      <div className="mt-0.5 break-all font-mono text-xs text-foreground">
                        {inspectingUser.id}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-card p-3">
                      <div className="text-xs text-muted-foreground">Assigned System Role</div>
                      <div className="mt-0.5 font-medium text-foreground">
                        {inspectingUser.role}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-card p-3">
                      <div className="text-xs text-muted-foreground">Registration Date</div>
                      <div className="mt-0.5 font-medium text-foreground">
                        {formatDate(inspectingUser.createdAt)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-card p-3">
                      <div className="text-xs text-muted-foreground">Contact Phone</div>
                      <div className="mt-0.5 font-medium text-foreground">
                        {inspectingUser.phone || "Not recorded"}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Corporate Wholesale Entity (if B2B) */}
                {inspectingUser.role === "B2B" && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      Corporate Wholesale Entity
                    </h3>
                    <div className="grid gap-3 text-sm sm:grid-cols-2">
                      <div className="rounded-lg border border-border bg-card p-3">
                        <div className="text-xs text-muted-foreground">Registered Company Name</div>
                        <div className="mt-0.5 font-medium text-foreground">
                          {inspectingUser.companyName || "Industrial Enterprise"}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-card p-3">
                        <div className="text-xs text-muted-foreground">
                          Business / Organization ID
                        </div>
                        <div className="mt-0.5 font-mono text-xs text-foreground">
                          {inspectingUser.gstin || "Pending Verification"}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Privileges Summary */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    Role Privileges &amp; Policy
                  </h3>
                  <div className="rounded-lg border border-border bg-muted/40 p-3.5 text-sm">
                    <p className="font-medium text-foreground">
                      {inspectingUser.role === "ADMIN"
                        ? "Full Access: Read/Write catalog, inventory counts, order dispatch, and user oversight."
                        : inspectingUser.role === "B2B"
                          ? "Industrial Partner: Access to wholesale tiered price schedules and bulk quote generation."
                          : "Retail Customer: Standard consumer catalog checkout, order history, and self-service address management."}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Authorization is validated on every request by server-side middleware (
                      <code className="font-mono">authenticateSession</code> +{" "}
                      <code className="font-mono">requireRole</code>).
                    </p>
                  </div>
                </div>

                {/* Administrative Role & Status Assignment */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    Role Assignment &amp; Access Status
                  </h3>
                  <div className="rounded-lg border border-border bg-muted/40 p-4">
                    {roleFeedback && (
                      <div
                        role="alert"
                        data-testid="user-role-feedback"
                        className={`mb-3 flex items-center gap-2 rounded-lg border p-3 text-sm ${
                          roleFeedback.type === "success"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                        }`}
                      >
                        {roleFeedback.type === "success" ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        )}
                        <span>{roleFeedback.text}</span>
                      </div>
                    )}

                    {currentAdminUser && inspectingUser.email === currentAdminUser.email ? (
                      <div className="flex items-start gap-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-foreground">
                        <Lock
                          className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
                          aria-hidden="true"
                        />
                        <div>
                          <strong className="font-semibold">Active Self-Session:</strong> You are
                          currently signed in as this administrator. Modifying your own role or
                          deactivating yourself is blocked to prevent account lockout.
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={handleUpdateUserRole} className="space-y-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <Label htmlFor="assign-user-role">System Role *</Label>
                            <select
                              id="assign-user-role"
                              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                              data-testid="user-role-select"
                              value={selectedRole}
                              onChange={(e) => setSelectedRole(e.target.value)}
                              disabled={roleUpdating}
                            >
                              <option value="CUSTOMER">CUSTOMER (Standard Retail)</option>
                              <option value="B2B">B2B (Wholesale Commercial)</option>
                              <option value="ADMIN">ADMIN (Full Access)</option>
                            </select>
                          </div>

                          <div className="space-y-1.5">
                            <Label htmlFor="assign-user-status">Account Access Status *</Label>
                            <select
                              id="assign-user-status"
                              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                              data-testid="user-status-select"
                              value={selectedStatus}
                              onChange={(e) => setSelectedStatus(e.target.value)}
                              disabled={roleUpdating}
                            >
                              <option value="ACTIVE">ACTIVE (Authorized Access)</option>
                              <option value="INACTIVE">INACTIVE / SUSPENDED (Login Blocked)</option>
                            </select>
                          </div>
                        </div>

                        <div className="flex justify-end">
                          <Button
                            type="submit"
                            data-testid="save-user-role-btn"
                            disabled={
                              roleUpdating ||
                              (selectedRole === inspectingUser.role &&
                                selectedStatus === (inspectingUser.status || "ACTIVE"))
                            }
                          >
                            {roleUpdating ? "Updating Role..." : "Save Role & Privileges"}
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>
              </div>

              <DialogFooter className="border-t border-border pt-4">
                <Button type="button" variant="outline" onClick={() => setInspectingUser(null)}>
                  Close Profile
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Role Permissions Matrix */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <CardTitle className="text-base">Role Permissions Matrix</CardTitle>
          <Badge variant="secondary" className="text-xs font-medium">
            Server-Enforced
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          <div className="w-full overflow-x-auto border-t border-border">
            <table className="w-full min-w-[640px] text-sm" aria-label="RBAC Permissions matrix">
              <thead className="border-b border-border bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th
                    scope="col"
                    className="sticky left-0 z-10 bg-muted/95 px-4 py-3 text-left font-semibold backdrop-blur"
                  >
                    Role
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Storefront Access
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Catalog &amp; Inventory Management
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    Order Fulfillment
                  </th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold">
                    MFA Requirement
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                <tr className="hover:bg-muted/30">
                  <td className="sticky left-0 z-10 bg-card px-4 py-3 font-semibold text-foreground">
                    ADMIN
                  </td>
                  <td className="px-4 py-3 text-foreground">Yes (Full)</td>
                  <td className="px-4 py-3 text-foreground">Yes (Create, Edit, Adjust)</td>
                  <td className="px-4 py-3 text-foreground">Yes (Update Status, Dispatch)</td>
                  <td className="px-4 py-3">
                    <StatusBadge tone="warning" label="Mandatory Policy" />
                  </td>
                </tr>
                <tr className="hover:bg-muted/30">
                  <td className="sticky left-0 z-10 bg-card px-4 py-3 font-semibold text-foreground">
                    B2B
                  </td>
                  <td className="px-4 py-3 text-foreground">Yes (Tiered Pricing)</td>
                  <td className="px-4 py-3 text-muted-foreground">Read-Only (Public API)</td>
                  <td className="px-4 py-3 text-muted-foreground">Own Orders Only</td>
                  <td className="px-4 py-3 text-muted-foreground">Optional</td>
                </tr>
                <tr className="hover:bg-muted/30">
                  <td className="sticky left-0 z-10 bg-card px-4 py-3 font-semibold text-foreground">
                    CUSTOMER
                  </td>
                  <td className="px-4 py-3 text-foreground">Yes (Standard)</td>
                  <td className="px-4 py-3 text-muted-foreground">Read-Only (Public API)</td>
                  <td className="px-4 py-3 text-muted-foreground">Own Orders Only</td>
                  <td className="px-4 py-3 text-muted-foreground">Optional</td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
