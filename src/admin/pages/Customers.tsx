import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  IdCard,
  Lock,
  MapPin,
  Package,
  RefreshCw,
  ShieldCheck,
  User,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import {
  DataTable,
  ErrorState,
  FilterBar,
  PageHeader,
  StatCard,
  StatusBadge,
  type AdminColumnDef,
} from "../components/ui";
import { useToast } from "../context/ToastContext";
import {
  getAdminCustomers,
  getAdminCustomerDetails,
} from "../services/adminApi";

interface AdminCustomersProps {
  currentAdminUser?: any;
}

export default function AdminCustomers({
  currentAdminUser,
}: AdminCustomersProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customersResponse, setCustomersResponse] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [inspectingCustomer, setInspectingCustomer] = useState<any>(null);
  const requestIdRef = useRef(0);

  const handleInspectCustomer = useCallback(async (c: any) => {
    setInspectingCustomer(c);
    if (c && c.id) {
      try {
        const res = await getAdminCustomerDetails(c.id);
        if (res && res.customer) {
          setInspectingCustomer((prev: any) =>
            prev && (prev.id === c.id || prev.email === c.email)
              ? { ...prev, ...res.customer }
              : prev,
          );
        }
      } catch {
        // Keep existing customer summary without breaking sheet
      }
    }
  }, []);

  const loadCustomers = useCallback(
    async (isRefresh = false) => {
      const currentRequestId = ++requestIdRef.current;
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);
        const res = await getAdminCustomers({
          page,
          limit: pageSize,
          search: searchQuery.trim() || undefined,
          role: roleFilter !== "all" ? roleFilter : undefined,
        });
        if (currentRequestId === requestIdRef.current) {
          setCustomersResponse(res);
          if (isRefresh) {
            toast.success("Customer directory refreshed from database.");
          }
        }
      } catch (err: any) {
        if (currentRequestId === requestIdRef.current) {
          setError(
            (err as any)?.message ||
            "Failed to query customer directory from server.",
          );
          if (isRefresh) {
            toast.error(
              (err as any)?.message ||
              "Failed to query customer directory from server.",
            );
          }
          setCustomersResponse({
            isImplemented: false,
            message: (err as any)?.message,
            customers: [],
          });
        }
      } finally {
        if (currentRequestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [toast, page, pageSize, searchQuery, roleFilter],
  );

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  const customers = customersResponse?.customers || [];
  const isImplemented = customersResponse?.isImplemented !== false;

  const filteredCustomers = useMemo(() => {
    return customers.filter((c: any) => {
      const term = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !term ||
        (c.fullName && c.fullName.toLowerCase().includes(term)) ||
        (c.email && c.email.toLowerCase().includes(term)) ||
        (c.companyName && c.companyName.toLowerCase().includes(term)) ||
        (c.gstin && c.gstin.toLowerCase().includes(term)) ||
        (c.phone && c.phone.toLowerCase().includes(term)) ||
        (c.id && c.id.toLowerCase().includes(term));

      const matchesRole = roleFilter === "all" || c.role === roleFilter;
      return matchesSearch && matchesRole;
    });
  }, [customers, searchQuery, roleFilter]);

  const hasActiveFilters = Boolean(searchQuery.trim()) || roleFilter !== "all";

  const isServerPaginated = Boolean(
    customersResponse?.isLive && customersResponse?.pagination,
  );
  const paginatedCustomers = useMemo(
    () =>
      isServerPaginated
        ? filteredCustomers
        : filteredCustomers.slice((page - 1) * pageSize, page * pageSize),
    [isServerPaginated, filteredCustomers, page, pageSize],
  );

  // Summary Metrics
  const totalCustomers = isServerPaginated
    ? Number(
      customersResponse?.summary?.totalCustomers ??
      customersResponse?.pagination?.totalItems ??
      customers.length,
    )
    : customers.length;
  const individualCount = isServerPaginated
    ? Number(customersResponse?.summary?.individualCount ?? 0)
    : customers.filter((c: any) => c.role === "CUSTOMER").length;
  const b2bCount = isServerPaginated
    ? Number(customersResponse?.summary?.b2bCount ?? 0)
    : customers.filter((c: any) => c.role === "B2B").length;
  const verifiedBusinessCount = isServerPaginated
    ? Number(customersResponse?.summary?.verifiedBusinessCount ?? 0)
    : customers.filter((c: any) => Boolean(c.gstin || c.company)).length;
  const paginationTotalItems = isServerPaginated
    ? Number(
      customersResponse.pagination.totalItems ?? filteredCustomers.length,
    )
    : filteredCustomers.length;
  const paginationTotalPages = isServerPaginated
    ? Math.max(1, Number(customersResponse.pagination.totalPages ?? 1))
    : Math.max(1, Math.ceil(filteredCustomers.length / pageSize));

  const handleClearFilters = () => {
    setSearchQuery("");
    setRoleFilter("all");
    setPage(1);
  };

  const getInitials = (name: any) => {
    if (!name) return "C";
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  };

  const customerColumns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "name",
        header: "Customer / Account",
        accessorFn: (row) => row.fullName || "",
        cell: (ctx) => {
          const c = ctx.row.original;
          const isB2B = c.role === "B2B";
          return (
            <div className="flex items-center gap-3">
              <div
                aria-hidden="true"
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-bold",
                  isB2B
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-primary/40 bg-primary/10 text-primary",
                )}
              >
                {getInitials(c.fullName)}
              </div>
              <div className="min-w-0">
                <div className="font-medium text-foreground">{c.fullName}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {c.email}
                </div>
                {c.ordersCount !== undefined && (
                  <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    {c.ordersCount} {c.ordersCount === 1 ? "order" : "orders"} •{" "}
                    ₹
                    {Number(c.totalSpent || 0).toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        },
      },
      {
        id: "role",
        header: "Role",
        accessorFn: (row) => row.role || "CUSTOMER",
        cell: (ctx) => {
          const isB2B = ctx.row.original.role === "B2B";
          return (
            <StatusBadge
              tone={isB2B ? "warning" : "info"}
              label={isB2B ? "B2B Wholesale" : "CUSTOMER"}
            />
          );
        },
      },
      {
        id: "phone",
        header: "Contact Phone",
        accessorFn: (row) => row.phone || "",
        cell: (ctx) =>
          ctx.row.original.phone ? (
            <span className="tabular-nums text-foreground">
              {ctx.row.original.phone}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "company",
        header: "Company / Organization",
        accessorFn: (row) => row.companyName || "",
        cell: (ctx) => {
          const c = ctx.row.original;
          return c.companyName ? (
            <div>
              <div className="font-medium text-foreground">{c.companyName}</div>
              {c.gstin && (
                <code className="font-mono text-xs text-muted-foreground">
                  Ref: {c.gstin}
                </code>
              )}
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        id: "status",
        header: "Account Status",
        accessorFn: (row) =>
          row.isActive !== false ? "Active" : "Suspended",
        cell: (ctx) => {
          const c = ctx.row.original;
          const active = c.isActive !== false;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge
                tone={active ? "success" : "danger"}
                label={active ? "Active" : "Suspended"}
              />
              {c.mfaEnabled && (
                <Badge
                  variant="outline"
                  className="text-[11px] font-medium"
                  title="Two-factor authentication active"
                >
                  MFA
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        id: "joined",
        header: "Joined Date",
        accessorFn: (row) => row.lastOrderDate || row.createdAt || "",
        sortingFn: "datetime",
        cell: (ctx) => {
          const c = ctx.row.original;
          const dateVal = c.lastOrderDate || c.createdAt;
          return (
            <div className="whitespace-nowrap">
              <div className="text-sm text-foreground">
                {dateVal
                  ? new Date(dateVal).toLocaleDateString("en-IN", {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  })
                  : "Active"}
              </div>
              {c.lastOrderDate && (c.ordersCount || 0) > 1 && (
                <div className="text-xs text-muted-foreground">
                  Latest Order
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: (ctx) => {
          const c = ctx.row.original;
          return (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleInspectCustomer(c)}
              data-testid={`inspect-customer-${c.id || c.email}`}
            >
              Inspect Profile
            </Button>
          );
        },
      },
    ],
    [handleInspectCustomer],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer & B2B Directory"
        description="View customer accounts, institutional profiles, and B2B wholesale buyers."
        actions={
          <Button
            type="button"
            variant="outline"
            onClick={() => loadCustomers(true)}
            disabled={loading || refreshing}
            data-testid="refresh-customers-btn"
            title="Refresh customer directory"
          >
            <RefreshCw
              className={cn("h-4 w-4", refreshing && "animate-spin")}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        }
      />

      {/* Privacy Shield Notice */}
      <div
        role="status"
        className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4 text-sm"
      >
        <ShieldCheck
          className="mt-0.5 h-5 w-5 shrink-0 text-primary"
          aria-hidden="true"
        />
        <div className="text-xs leading-relaxed text-muted-foreground">
          <strong className="font-semibold text-foreground">
            Privacy &amp; Data Safeguards:
          </strong>{" "}
          Customer passwords, bcrypt hashes, session tokens, MFA secrets, and
          recovery codes are protected and never exposed through administrative
          queries.
        </div>
      </div>

      {error && (
        <ErrorState
          compact
          title="Could not load customers."
          message={error}
          onRetry={() => loadCustomers(false)}
          retryTestId="retry-customers-btn"
        />
      )}

      {/* Summary KPI Grid */}
      {isImplemented && customers.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Total Accounts"
            value={totalCustomers.toLocaleString()}
            icon={Users}
          />
          <StatCard
            label="Individual Retail"
            value={individualCount.toLocaleString()}
            icon={User}
          />
          <StatCard
            label="B2B Wholesale"
            value={b2bCount.toLocaleString()}
            icon={Building2}
          />
          <StatCard
            label="Verified Business Accounts"
            value={verifiedBusinessCount.toLocaleString()}
            icon={ClipboardCheck}
          />
        </div>
      )}

      {/* Search & Filter Bar */}
      <FilterBar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setPage(1);
        }}
        searchPlaceholder="Search by customer name, email, or company..."
        searchLabel="Search customers"
        hasActiveFilters={hasActiveFilters}
        onClearFilters={handleClearFilters}
        filters={
          <select
            className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            disabled={
              !isImplemented || (customers.length === 0 && !hasActiveFilters)
            }
            aria-label="Filter by customer role"
          >
            <option value="all">All Account Types ({customers.length})</option>
            <option value="CUSTOMER">
              Individual Customers ({individualCount})
            </option>
            <option value="B2B">B2B Wholesale Accounts ({b2bCount})</option>
          </select>
        }
      />

      {/* Main Content */}
      {!loading && !isImplemented ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-border pb-4">
            <CardTitle className="text-base font-semibold">
              Customer Schema &amp; Role Definitions
            </CardTitle>
            <StatusBadge tone="info" label="User Model Definition" />
          </CardHeader>
          <CardContent className="space-y-5 p-4 sm:p-5">
            <p className="text-sm text-muted-foreground">
              Customer accounts are partitioned into distinct roles with
              database constraints:
            </p>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-4">
                <div className="flex items-center gap-2">
                  <StatusBadge tone="info" label="CUSTOMER" />
                  <strong className="text-sm text-foreground">
                    Individual Retail
                  </strong>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Individual engineers, students, hobbyists, and makers.
                  Standard catalog pricing and direct checkout.
                </p>
              </div>

              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-4">
                <div className="flex items-center gap-2">
                  <StatusBadge tone="warning" label="B2B" />
                  <strong className="text-sm text-foreground">
                    Wholesale &amp; Institutional
                  </strong>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Corporate institutions, educational labs, and manufacturing
                  companies with commercial business verification.
                </p>
              </div>
            </div>

            {currentAdminUser && (
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Currently Authenticated Administrator
                </div>
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead className="border-b border-border bg-muted/60 text-xs uppercase text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-4 py-2.5 font-semibold">
                          Administrator Name
                        </th>
                        <th scope="col" className="px-4 py-2.5 font-semibold">Email</th>
                        <th scope="col" className="px-4 py-2.5 font-semibold">Role</th>
                        <th scope="col" className="px-4 py-2.5 font-semibold">Status</th>
                        <th scope="col" className="px-4 py-2.5 font-semibold">MFA Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-card">
                      <tr>
                        <td className="px-4 py-3 font-semibold text-foreground">
                          {currentAdminUser.fullName || "Administrator"}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {currentAdminUser.email}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge
                            tone="success"
                            label={currentAdminUser.role}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge tone="success" label="Active" />
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge
                            tone="info"
                            label={
                              currentAdminUser.mfaEnabled
                                ? "TOTP Enrolled"
                                : "Pending Setup"
                            }
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <DataTable
          columns={customerColumns}
          data={paginatedCustomers}
          loading={loading}
          skeletonRows={6}
          error={error}
          onRetry={() => loadCustomers(false)}
          stickyHeader
          ariaLabel="Customer accounts directory"
          emptyTitle={
            customers.length === 0
              ? "No Customer Accounts Found"
              : "No Matching Customers Found"
          }
          emptyDescription={
            customers.length === 0
              ? "No customer accounts have registered yet. When visitors sign up or complete checkout, their profiles will appear here."
              : `No customer accounts matched the search query "${searchQuery}"${roleFilter !== "all" ? ` under the ${roleFilter} role filter` : ""}.`
          }
          onClearFilters={hasActiveFilters ? handleClearFilters : undefined}
          pagination={{
            page,
            limit: pageSize,
            totalItems: paginationTotalItems,
            totalPages: paginationTotalPages,
          }}
          pageSizeOptions={[10, 25, 50, 100, 200]}
          onPageChange={setPage}
          onPageSizeChange={(s) => {
            setPageSize(s);
            setPage(1);
          }}
          getRowId={(row) => String(row.id || row.email)}
        />
      )}

      {/* Customer Profile Inspection Right-Side Sheet */}
      <Sheet
        open={Boolean(inspectingCustomer)}
        onOpenChange={(open) => {
          if (!open) setInspectingCustomer(null);
        }}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
          aria-labelledby="customer-details-title"
        >
          {inspectingCustomer && (
            <>
              <SheetHeader className="border-b border-border px-6 py-4 pr-12 text-left">
                <SheetTitle id="customer-details-title" className="text-lg">
                  Customer Profile
                </SheetTitle>
                <SheetDescription className="text-xs">
                  Account identification, delivery addresses, security status,
                  and lifetime order activity
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {/* Profile Hero */}
                <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-muted/40 p-4">
                  <div
                    aria-hidden="true"
                    className={cn(
                      "flex h-12 w-12 shrink-0 items-center justify-center rounded-full border text-sm font-bold",
                      inspectingCustomer.role === "B2B"
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        : "border-primary/40 bg-primary/10 text-primary",
                    )}
                  >
                    {getInitials(inspectingCustomer.fullName)}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="text-base font-semibold text-foreground">
                      {inspectingCustomer.fullName}
                    </h3>
                    <div className="truncate text-sm text-muted-foreground">
                      {inspectingCustomer.email}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <StatusBadge
                        tone={
                          inspectingCustomer.role === "B2B" ? "warning" : "info"
                        }
                        label={
                          inspectingCustomer.role === "B2B"
                            ? "B2B Wholesale Account"
                            : "Individual Customer"
                        }
                      />
                      <StatusBadge
                        tone={
                          inspectingCustomer.isActive !== false
                            ? "success"
                            : "danger"
                        }
                        label={
                          inspectingCustomer.isActive !== false
                            ? "Active Status"
                            : "Suspended"
                        }
                      />
                    </div>
                  </div>
                </div>

                {/* Section 1: Account Identification */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <IdCard
                      className="h-4 w-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Account Identification</span>
                  </h4>
                  <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Customer ID (UUID)
                      </div>
                      <code className="mt-1 block break-all font-mono text-xs font-medium text-foreground">
                        {inspectingCustomer.id || "N/A"}
                      </code>
                    </div>
                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Primary Email
                      </div>
                      <div className="mt-1 break-all font-medium text-foreground">
                        {inspectingCustomer.email}
                      </div>
                    </div>
                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Contact Phone
                      </div>
                      <div className="mt-1 font-medium text-foreground">
                        {inspectingCustomer.phone || "Not provided"}
                      </div>
                    </div>
                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Pricing Tier Policy
                      </div>
                      <div className="mt-1 font-medium text-foreground">
                        {inspectingCustomer.role === "B2B"
                          ? "Volume Wholesale (TieredPrice)"
                          : "Standard Retail Catalog"}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Section 2: Corporate & Business Credentials */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Building2
                      className="h-4 w-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Corporate &amp; Business Credentials</span>
                  </h4>
                  <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Registered Company
                      </div>
                      <div className="mt-1 font-medium text-foreground">
                        {inspectingCustomer.companyName ||
                          "Individual Consumer (Not Registered)"}
                      </div>
                    </div>
                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Business / Tax Reference
                      </div>
                      <div className="mt-1 font-medium text-foreground">
                        {inspectingCustomer.gstin ? (
                          <code className="font-mono text-xs">
                            {inspectingCustomer.gstin}
                          </code>
                        ) : (
                          "Not Specified / Consumer Account"
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Section 2b: Delivery Addresses */}
                {inspectingCustomer.addresses &&
                  inspectingCustomer.addresses.length > 0 && (
                    <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                      <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <MapPin
                          className="h-4 w-4 text-primary"
                          aria-hidden="true"
                        />
                        <span>
                          Saved Delivery Addresses (
                          {inspectingCustomer.addresses.length})
                        </span>
                      </h4>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {inspectingCustomer.addresses.map((addr: any) => (
                          <div
                            key={addr.id}
                            className="space-y-1 rounded-md border border-border bg-muted/30 p-3 text-sm"
                          >
                            <div className="flex items-center justify-between gap-2 font-semibold text-foreground">
                              <span>{addr.recipientName}</span>
                              {addr.isDefault && (
                                <StatusBadge tone="success" label="Default" />
                              )}
                            </div>
                            <div className="text-xs leading-relaxed text-muted-foreground">
                              {addr.line1}
                              {addr.line2 ? `, ${addr.line2}` : ""}
                              <br />
                              {addr.city}, {addr.state} - {addr.postalCode}
                              <br />
                              {addr.country || "India"} • Phone: {addr.phone}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                {/* Section 3: Security & Session Info */}
                <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                  <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <Lock
                      className="h-4 w-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Security &amp; Session Status</span>
                  </h4>
                  <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Two-Factor Authentication (2FA)
                      </div>
                      <div className="mt-1 font-medium">
                        {inspectingCustomer.mfaEnabled ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>TOTP RFC 6238 Enrolled</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">
                            Standard Password Authentication
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Last Recorded Login
                      </div>
                      <div className="mt-1 font-medium text-foreground">
                        {inspectingCustomer.lastLoginAt
                          ? new Date(
                            inspectingCustomer.lastLoginAt,
                          ).toLocaleString("en-IN")
                          : "No recorded session"}
                      </div>
                    </div>

                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Registration Date
                      </div>
                      <div className="mt-1 font-medium text-foreground">
                        {inspectingCustomer.createdAt
                          ? new Date(
                            inspectingCustomer.createdAt,
                          ).toLocaleString("en-IN")
                          : "Active Account"}
                      </div>
                    </div>

                    <div className="rounded-md border border-border bg-muted/30 p-3">
                      <div className="text-xs text-muted-foreground">
                        Email Verification
                      </div>
                      <div className="mt-1 font-medium text-foreground">
                        {inspectingCustomer.emailVerified
                          ? "Verified"
                          : "Self-Registered"}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Section 4: Order Summary */}
                {(inspectingCustomer.ordersCount !== undefined ||
                  inspectingCustomer.totalSpent !== undefined) && (
                    <section className="space-y-3 rounded-lg border border-border bg-card p-4">
                      <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <Package
                          className="h-4 w-4 text-primary"
                          aria-hidden="true"
                        />
                        <span>Order &amp; Quote Summary</span>
                      </h4>
                      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                        <div className="rounded-md border border-border bg-muted/30 p-3">
                          <div className="text-xs text-muted-foreground">
                            Lifetime Orders Placed
                          </div>
                          <div className="mt-1 font-semibold tabular-nums text-foreground">
                            {inspectingCustomer.ordersCount || 0} order
                            {inspectingCustomer.ordersCount !== 1 ? "s" : ""}
                          </div>
                        </div>

                        <div className="rounded-md border border-border bg-muted/30 p-3">
                          <div className="text-xs text-muted-foreground">
                            Total Spend (Settled)
                          </div>
                          <div className="mt-1 font-semibold tabular-nums text-primary">
                            ₹
                            {Number(
                              inspectingCustomer.totalSpent || 0,
                            ).toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </div>
                        </div>

                        <div className="rounded-md border border-border bg-muted/30 p-3">
                          <div className="text-xs text-muted-foreground">
                            Most Recent Order
                          </div>
                          <div className="mt-1 font-medium text-foreground">
                            {inspectingCustomer.lastOrderNumber ? (
                              <code className="font-mono text-xs">
                                {inspectingCustomer.lastOrderNumber}
                              </code>
                            ) : (
                              "No orders recorded"
                            )}
                          </div>
                        </div>

                        <div className="rounded-md border border-border bg-muted/30 p-3">
                          <div className="text-xs text-muted-foreground">
                            Wholesale Quotes
                          </div>
                          <div className="mt-1 font-medium tabular-nums text-foreground">
                            {inspectingCustomer.quotesCount || 0} quote request
                            {inspectingCustomer.quotesCount !== 1 ? "s" : ""}
                          </div>
                        </div>
                      </div>
                    </section>
                  )}

                <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 p-3.5 text-xs text-muted-foreground">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <div>
                    <strong className="font-semibold text-foreground">
                      Cryptographic Protection:
                    </strong>{" "}
                    Customer passwords (bcrypt hashes), session tokens, and MFA
                    TOTP secrets are encrypted and never transmitted over admin
                    APIs.
                  </div>
                </div>
              </div>

              <SheetFooter className="border-t border-border px-6 py-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setInspectingCustomer(null)}
                >
                  Close Profile
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
