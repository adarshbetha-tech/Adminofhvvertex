import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  ScrollText,
  RefreshCw,
  Download,
  ShieldCheck,
} from "lucide-react";
import { getAdminAuditLogs } from "../services/adminApi";
import { useToast } from "../context/ToastContext";
import {
  PageHeader,
  FilterBar,
  DataTable,
  StatusBadge,
  ErrorState,
  EmptyState,
  type AdminColumnDef,
} from "../components/ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

function getActionTone(action: string): "success" | "warning" | "danger" | "info" | "neutral" {
  if (!action) return "info";
  if (action.includes("STOCK") || action.includes("INVENTORY")) return "warning";
  if (action.includes("ORDER") || action.includes("CONFIRM")) return "success";
  if (action.includes("PASSWORD") || action.includes("SECURITY")) return "danger";
  if (action.includes("AUTH") || action.includes("LOGIN") || action.includes("SESSION")) return "info";
  return "info";
}

export default function AdminAuditLogs() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logsResponse, setLogsResponse] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [actionFilter, setActionFilter] = useState("all");
  const [entityFilter, setEntityFilter] = useState("all");
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [inspectingLog, setInspectingLog] = useState<any>(null);
  const requestIdRef = useRef(0);

  const loadLogs = useCallback(
    async (isRefresh = false) => {
      const currentRequestId = ++requestIdRef.current;
      try {
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setError(null);
        const res = await getAdminAuditLogs({ limit: 100 });
        if (currentRequestId === requestIdRef.current) {
          setLogsResponse(res);
          if (isRefresh) {
            toast.success("Audit trail refreshed");
          }
        }
      } catch (err: any) {
        if (currentRequestId === requestIdRef.current) {
          const errMsg = (err as any)?.message || "Failed to query security audit logs from server.";
          setError(errMsg);
          toast.error(errMsg);
          setLogsResponse({
            isImplemented: false,
            message: errMsg,
            logs: [],
          });
        }
      } finally {
        if (currentRequestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [toast]
  );

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const logs = useMemo(() => logsResponse?.logs || [], [logsResponse]);

  const filteredLogs = useMemo(() => {
    return logs.filter((log: any) => {
      const term = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !term ||
        (log.action && log.action.toLowerCase().includes(term)) ||
        (log.entityType && log.entityType.toLowerCase().includes(term)) ||
        (log.entityId && log.entityId.toLowerCase().includes(term)) ||
        (log.actor?.email && log.actor.email.toLowerCase().includes(term)) ||
        (log.actor?.fullName && log.actor.fullName.toLowerCase().includes(term)) ||
        (log.userEmail && log.userEmail.toLowerCase().includes(term)) ||
        (log.userName && log.userName.toLowerCase().includes(term)) ||
        (log.actorId && log.actorId.toLowerCase().includes(term));

      const matchesAction = actionFilter === "all" || log.action === actionFilter;
      const matchesEntity = entityFilter === "all" || log.entityType === entityFilter;

      return matchesSearch && matchesAction && matchesEntity;
    });
  }, [logs, searchQuery, actionFilter, entityFilter]);

  const totalPages = Math.ceil(filteredLogs.length / pageSize) || 1;
  const paginatedLogs = useMemo(
    () => filteredLogs.slice((page - 1) * pageSize, page * pageSize),
    [filteredLogs, page]
  );

  const hasActiveFilters =
    Boolean(searchQuery.trim()) || actionFilter !== "all" || entityFilter !== "all";

  const handleClearFilters = () => {
    setSearchQuery("");
    setActionFilter("all");
    setEntityFilter("all");
    setPage(1);
  };

  const handleExportCsv = () => {
    if (!logs || logs.length === 0) return;
    const headers = ["ID", "Timestamp", "Action", "Entity Type", "Entity ID", "Actor", "Role"];
    const rows = logs.map((l: any) => [
      `"${l.id || ""}"`,
      `"${new Date(l.createdAt || l.timestamp).toISOString()}"`,
      `"${(l.action || "").replace(/"/g, '""')}"`,
      `"${(l.entityType || "").replace(/"/g, '""')}"`,
      `"${(l.entityId || "").replace(/"/g, '""')}"`,
      `"${(l.actor?.email || l.userEmail || l.actorId || "System").replace(/"/g, '""')}"`,
      `"${(l.actor?.role || (l.userEmail ? "ADMIN" : "SYSTEM")).replace(/"/g, '""')}"`,
    ]);
    const csvContent = [headers.join(","), ...rows.map((r: any) => r.join(","))].join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `audit_trail_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success("Audit trail exported to CSV successfully");
  };

  const availableActions = useMemo(
    () => Array.from(new Set(logs.map((l: any) => l.action).filter(Boolean))),
    [logs]
  );
  const availableEntities = useMemo(
    () => Array.from(new Set(logs.map((l: any) => l.entityType).filter(Boolean))),
    [logs]
  );

  const columns = useMemo<AdminColumnDef<any>[]>(
    () => [
      {
        id: "timestamp",
        header: "Timestamp",
        cell: ({ row }) => {
          const log = row.original;
          return (
            <span className="whitespace-nowrap text-xs text-muted-foreground">
              {log.createdAt || log.timestamp
                ? new Date(log.createdAt || log.timestamp).toLocaleString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })
                : "Recent"}
            </span>
          );
        },
      },
      {
        id: "action",
        header: "Action",
        cell: ({ row }) => (
          <StatusBadge
            tone={getActionTone(row.original.action)}
            label={row.original.action}
          />
        ),
      },
      {
        id: "entityType",
        header: "Entity Type",
        cell: ({ row }) => (
          <span className="font-medium text-foreground">{row.original.entityType}</span>
        ),
      },
      {
        id: "entityId",
        header: "Entity ID",
        cell: ({ row }) => (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
            {row.original.entityId}
          </code>
        ),
      },
      {
        id: "actor",
        header: "Actor",
        cell: ({ row }) => {
          const log = row.original;
          if (log.actor?.email || log.userEmail) {
            return (
              <div className="space-y-0.5">
                <div className="text-foreground">{log.actor?.email || log.userEmail}</div>
                {(log.actor?.fullName || log.userName) && (
                  <div className="text-xs text-muted-foreground">
                    {log.actor?.fullName || log.userName}
                  </div>
                )}
              </div>
            );
          }
          return (
            <span className="text-xs text-muted-foreground">{log.actorId || "System"}</span>
          );
        },
      },
      {
        id: "details",
        header: () => <div className="text-right">Details</div>,
        cell: ({ row }) => {
          const log = row.original;
          return (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setInspectingLog(log)}
                data-testid={`inspect-audit-log-${log.id}`}
              >
                Inspect
              </Button>
            </div>
          );
        },
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security & Audit Log"
        description="Inspect security events, administrative logins, catalog updates, and stock adjustments."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportCsv}
              disabled={loading || logs.length === 0}
              title="Export audit logs to CSV"
              aria-label="Export audit logs to CSV"
            >
              <Download className="mr-2 h-4 w-4" aria-hidden="true" />
              Export CSV
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => loadLogs(true)}
              disabled={loading || refreshing}
              data-testid="refresh-audit-logs-btn"
              title="Refresh audit trail"
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {refreshing ? "Syncing..." : "Refresh Audit Trail"}
            </Button>
          </div>
        }
      />

      {/* Integration Notice */}
      <div
        role="status"
        className="flex items-start gap-3 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3.5 text-sm text-foreground"
      >
        <ShieldCheck
          className="mt-0.5 h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400"
          aria-hidden="true"
        />
        <div className="leading-relaxed">
          <strong className="font-semibold">Security Audit Trail:</strong> Administrative and
          catalog events (product creation, price updates, stock adjustments, order transitions) are
          tracked with user attribution and timestamps.
        </div>
      </div>

      {error && (
        <ErrorState
          title="Audit Log Notice"
          message={error}
          onRetry={() => loadLogs(false)}
          retryTestId="retry-audit-logs-btn"
        />
      )}

      {/* Filter and Search Bar */}
      {(logs.length > 0 || hasActiveFilters) && (
        <FilterBar
          searchValue={searchQuery}
          onSearchChange={(val) => {
            setSearchQuery(val);
            setPage(1);
          }}
          searchPlaceholder="Search by action, entity type, ID, or operator email..."
          searchLabel="Search audit logs"
          hasActiveFilters={hasActiveFilters}
          onClearFilters={handleClearFilters}
          filters={
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                value={actionFilter}
                onChange={(e) => {
                  setActionFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by audit action"
              >
                <option value="all">All Actions ({logs.length})</option>
                {availableActions.map((act: any) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </select>

              <select
                className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
                value={entityFilter}
                onChange={(e) => {
                  setEntityFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by entity type"
              >
                <option value="all">All Entity Types</option>
                {availableEntities.map((ent: any) => (
                  <option key={ent} value={ent}>
                    {ent}
                  </option>
                ))}
              </select>
            </div>
          }
        />
      )}

      {loading ? (
        <Card>
          <CardContent className="space-y-3 p-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <Skeleton key={idx} className="h-10 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : logs.length === 0 ? (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
            <CardTitle className="text-base">Audited Event Types</CardTitle>
            <StatusBadge tone="info" label="Security Monitoring" />
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              The audit log tracks the following key administrative and security events:
            </p>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-border bg-muted/40 p-3.5">
                <StatusBadge tone="success" label="AUTH_LOGIN" className="mb-2" />
                <div className="text-sm font-semibold text-foreground">Session Creation</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Tracks IP address, user agent, and timestamp of successful logins.
                </p>
              </div>

              <div className="rounded-lg border border-border bg-muted/40 p-3.5">
                <StatusBadge tone="warning" label="MFA_ENROLL" className="mb-2" />
                <div className="text-sm font-semibold text-foreground">2FA Status Changes</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Logs TOTP confirmation, recovery code generation, and 2FA disable events.
                </p>
              </div>

              <div className="rounded-lg border border-border bg-muted/40 p-3.5">
                <StatusBadge tone="info" label="STOCK_ADJUSTMENT" className="mb-2" />
                <div className="text-sm font-semibold text-foreground">Inventory Adjustments</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Records manual stock updates, reasons, and variant SKU quantity changes.
                </p>
              </div>

              <div className="rounded-lg border border-border bg-muted/40 p-3.5">
                <StatusBadge tone="neutral" label="PASSWORD_CHANGE" className="mb-2" />
                <div className="text-sm font-semibold text-foreground">Credential Rotation</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Tracks password updates and invalidation of competing sessions.
                </p>
              </div>
            </div>

            <EmptyState
              icon={<ScrollText className="h-5 w-5" aria-hidden="true" />}
              title="Audit Trail Ready"
              description="Security and operational log events will appear here as administrative actions and order state changes occur."
            />
          </CardContent>
        </Card>
      ) : (
        <DataTable
          columns={columns}
          data={paginatedLogs}
          loading={loading}
          skeletonRows={8}
          ariaLabel="Audit log entries table"
          emptyTitle="No Matching Audit Logs Found"
          emptyDescription="No audit log entries matched the search criteria."
          onClearFilters={handleClearFilters}
          getRowId={(row) => String(row.id)}
          pagination={
            filteredLogs.length > 0
              ? {
                  page,
                  limit: pageSize,
                  totalItems: filteredLogs.length,
                  totalPages,
                }
              : undefined
          }
          pageSizeOptions={[15]}
          onPageChange={setPage}
        />
      )}

      {/* Audit Log Entry Inspection Sheet */}
      <Sheet
        open={Boolean(inspectingLog)}
        onOpenChange={(open) => !open && setInspectingLog(null)}
      >
        <SheetContent
          side="right"
          className="w-full overflow-y-auto sm:max-w-2xl"
          aria-labelledby="audit-log-modal-title"
        >
          {inspectingLog && (
            <>
              <SheetHeader className="border-b border-border pb-4">
                <div className="flex flex-wrap items-center gap-2 pr-6">
                  <SheetTitle id="audit-log-modal-title">Audit Record Details</SheetTitle>
                  <StatusBadge
                    tone={getActionTone(inspectingLog.action)}
                    label={inspectingLog.action}
                  />
                </div>
                <SheetDescription>
                  Complete event metadata and actor attribution for this audit log record.
                </SheetDescription>
              </SheetHeader>

              <div className="space-y-4 py-4">
                <div className="rounded-lg border border-border bg-muted/40 p-4">
                  <h3 className="mb-3 text-sm font-semibold text-foreground">Event Information</h3>
                  <div className="grid gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <span className="text-xs text-muted-foreground">Audit Log ID</span>
                      <div className="mt-0.5 break-all font-mono text-xs text-foreground">
                        {inspectingLog.id}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Event Timestamp</span>
                      <div className="mt-0.5 text-foreground">
                        {new Date(
                          inspectingLog.createdAt || inspectingLog.timestamp
                        ).toLocaleString("en-IN")}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Target Entity Type</span>
                      <div className="mt-0.5 font-semibold text-foreground">
                        {inspectingLog.entityType}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Target Entity ID</span>
                      <div className="mt-0.5 break-all font-mono text-xs text-foreground">
                        {inspectingLog.entityId}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Operator / Actor</span>
                      <div className="mt-0.5 text-foreground">
                        {inspectingLog.actor?.email ||
                          inspectingLog.userEmail ||
                          inspectingLog.actorId ||
                          "System Engine"}
                      </div>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Actor Role</span>
                      <div className="mt-0.5">
                        <Badge variant="outline" className="text-xs">
                          {inspectingLog.actor?.role ||
                            (inspectingLog.userEmail ? "ADMIN" : "SYSTEM")}
                        </Badge>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-border bg-card p-4">
                  <h3 className="mb-2 text-sm font-semibold text-foreground">
                    Event Metadata &amp; Parameters
                  </h3>
                  {(inspectingLog.details || inspectingLog.metadata) &&
                  Object.keys(inspectingLog.details || inspectingLog.metadata).length > 0 ? (
                    <pre className="overflow-x-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-xs text-foreground">
                      {JSON.stringify(inspectingLog.details || inspectingLog.metadata, null, 2)}
                    </pre>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No additional metadata attached to this audit event.
                    </p>
                  )}
                </div>
              </div>

              <SheetFooter className="border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setInspectingLog(null)}
                >
                  Close Record
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
