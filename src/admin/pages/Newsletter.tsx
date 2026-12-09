import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Download, Mail, RefreshCw, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAdminNewsletterSubscriptions } from "../services/adminApi";
import { useToast } from "../context/ToastContext";
import {
  DataTable,
  FilterBar,
  PageHeader,
  StatCard,
  StatusBadge,
  type AdminColumnDef,
} from "../components/ui";

interface NewsletterSubscription {
  id: string;
  email: string;
  isActive?: boolean;
  createdAt?: string;
}

export default function AdminNewsletter() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subscriptions, setSubscriptions] = useState<NewsletterSubscription[]>([]);
  const [pagination, setPagination] = useState({
    totalItems: 0,
    page: 1,
    limit: 20,
    totalPages: 1,
  });
  const [searchQuery, setSearchQuery] = useState("");

  const loadSubscribers = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);

        const res = await getAdminNewsletterSubscriptions({
          search: searchQuery.trim(),
          page: pagination.page,
          limit: pagination.limit,
        });

        if (res && res.subscriptions) {
          setSubscriptions(res.subscriptions);
          if (res.pagination) {
            setPagination(res.pagination);
          }
        }
        if (isRefresh) {
          toast.success("Subscriber directory refreshed");
        }
      } catch (err: any) {
        const errMsg = (err as any)?.message || "Failed to load newsletter subscribers.";
        setError(errMsg);
        setSubscriptions([]);
        toast.error(errMsg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [searchQuery, pagination.page, pagination.limit, toast],
  );

  useEffect(() => {
    loadSubscribers();
  }, [loadSubscribers]);

  const handleExportCsv = () => {
    if (!subscriptions || subscriptions.length === 0) return;
    const headers = ["Email", "Status", "Subscribed At"];
    const rows = subscriptions.map((s) => [
      `"${s.email.replace(/"/g, '""')}"`,
      `"${s.isActive !== false ? "ACTIVE" : "UNSUBSCRIBED"}"`,
      `"${s.createdAt ? new Date(s.createdAt).toISOString() : ""}"`,
    ]);
    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `newsletter_subscribers_${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success("Newsletter subscribers exported to CSV successfully");
  };

  const totalCount = pagination.totalItems || subscriptions.length;
  const activeCount = subscriptions.filter((s) => s.isActive !== false).length;

  const columns = useMemo<AdminColumnDef<NewsletterSubscription>[]>(
    () => [
      {
        accessorKey: "email",
        header: "Subscriber Email",
        cell: (ctx) => (
          <span className="font-semibold text-foreground">{ctx.row.original.email}</span>
        ),
      },
      {
        id: "status",
        accessorFn: (row) => (row.isActive !== false ? "ACTIVE" : "UNSUBSCRIBED"),
        header: "Status",
        cell: (ctx) => (
          <StatusBadge status={ctx.row.original.isActive !== false ? "ACTIVE" : "UNSUBSCRIBED"} />
        ),
      },
      {
        accessorKey: "createdAt",
        header: "Subscribed At",
        cell: (ctx) => (
          <span className="text-muted-foreground">
            {ctx.row.original.createdAt
              ? new Date(ctx.row.original.createdAt).toLocaleString("en-IN")
              : "—"}
          </span>
        ),
      },
    ],
    [],
  );

  const handleClearSearch = () => {
    setSearchQuery("");
    setPagination((p) => ({ ...p, page: 1 }));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Newsletter Subscribers"
        description="Manage marketing subscriptions, restock alerts, and guide opt-ins."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportCsv}
              disabled={loading || subscriptions.length === 0}
              title="Export subscriber list as CSV"
              className="gap-1.5"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => loadSubscribers(true)}
              disabled={loading || refreshing}
              className="gap-1.5"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard
          label="Total Subscribers"
          value={totalCount}
          hint="All registered email addresses"
          icon={Users}
          loading={loading}
        />
        <StatCard
          label="Active Opt-ins"
          value={activeCount}
          hint="Active marketing recipients"
          icon={Mail}
          loading={loading}
        />
      </div>

      <FilterBar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setPagination((p) => ({ ...p, page: 1 }));
        }}
        searchPlaceholder="Search by subscriber email address..."
        searchLabel="Search newsletter subscribers"
        hasActiveFilters={Boolean(searchQuery)}
        onClearFilters={handleClearSearch}
      />

      <DataTable
        columns={columns}
        data={subscriptions}
        loading={loading}
        skeletonRows={5}
        error={error}
        onRetry={() => loadSubscribers(true)}
        emptyTitle="No Subscribers Found"
        emptyDescription={
          searchQuery
            ? "No subscribers match your search term."
            : "No email subscribers have opted in yet."
        }
        onClearFilters={searchQuery ? handleClearSearch : undefined}
        pagination={pagination}
        onPageChange={(page) => setPagination((prev) => ({ ...prev, page }))}
        onPageSizeChange={(limit) => setPagination((prev) => ({ ...prev, limit, page: 1 }))}
        ariaLabel="Newsletter Subscribers Table"
        testId="newsletter-data-table"
      />
    </div>
  );
}
