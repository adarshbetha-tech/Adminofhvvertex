import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  AlertTriangle,
  Bell,
  Boxes,
  Check,
  CreditCard,
  FileText,
  MessageSquare,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  getAdminProducts,
  getAdminOrders,
  getAdminPayments,
  getAdminMessages,
  getAdminQuotes,
  getLowStockThreshold,
} from "../services/adminApi";

export interface AppNotification {
  id: string;
  category: "LOW_STOCK" | "OUT_OF_STOCK" | "NEW_ORDER" | "PENDING_PAYMENT" | "INQUIRY" | "QUOTE";
  categoryLabel: string;
  title: string;
  message: string;
  targetSection: string;
  timestamp: string;
  timeAgo: string;
  isRead: boolean;
}

const STORAGE_READ_KEY = "vtx_notifications_read_v1";
const STORAGE_CLEARED_KEY = "vtx_notifications_cleared_v1";

function getStoredIds(key: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveStoredIds(key: string, set: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

export interface NotificationCenterProps {
  onSelectSection: (section: string) => void;
}

export default function NotificationCenter({ onSelectSection }: NotificationCenterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [activeTab, setActiveTab] = useState<"all" | "unread">("all");
  const [readIds, setReadIds] = useState<Set<string>>(() => getStoredIds(STORAGE_READ_KEY));
  const [clearedIds, setClearedIds] = useState<Set<string>>(() =>
    getStoredIds(STORAGE_CLEARED_KEY),
  );

  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const items: AppNotification[] = [];
      const threshold = getLowStockThreshold();

      const productsRes = await getAdminProducts({ limit: 50, scope: "official" }).catch(
        () => null,
      );
      if (productsRes?.products) {
        productsRes.products.forEach((p: any) => {
          const totalStock =
            p.variants && p.variants.length > 0
              ? p.variants.reduce((sum: number, v: any) => sum + (Number(v.stockQuantity) || 0), 0)
              : Number(p.stockQuantity) || 0;

          if (totalStock <= 0) {
            items.push({
              id: `oos-${p.id}`,
              category: "OUT_OF_STOCK",
              categoryLabel: "Out of Stock",
              title: "Product Depleted",
              message: `${p.name} has 0 units in stock. Immediate replenishment required.`,
              targetSection: "inventory",
              timestamp: p.updatedAt || new Date().toISOString(),
              timeAgo: "Attention needed",
              isRead: false,
            });
          } else if (totalStock <= threshold) {
            items.push({
              id: `low-${p.id}`,
              category: "LOW_STOCK",
              categoryLabel: "Low Stock",
              title: "Low Inventory Warning",
              message: `${p.name} has reached low threshold (${totalStock} units remaining).`,
              targetSection: "inventory",
              timestamp: p.updatedAt || new Date().toISOString(),
              timeAgo: "Stock Alert",
              isRead: false,
            });
          }
        });
      }

      const ordersRes = await getAdminOrders({ limit: 10 }).catch(() => null);
      if (ordersRes?.orders) {
        ordersRes.orders.forEach((o: any) => {
          if (o.orderStatus === "PENDING" || o.orderStatus === "PROCESSING") {
            items.push({
              id: `ord-${o.id}`,
              category: "NEW_ORDER",
              categoryLabel: "Order Fulfillment",
              title: `Order #${o.orderNumber} (${o.orderStatus})`,
              message: `${o.customerName} placed an order worth ₹${Number(o.totalAmount || 0).toLocaleString("en-IN")}.`,
              targetSection: "orders",
              timestamp: o.createdAt || new Date().toISOString(),
              timeAgo: o.createdAt ? new Date(o.createdAt).toLocaleDateString("en-IN") : "Recent",
              isRead: false,
            });
          }
        });
      }

      const payRes = await getAdminPayments({ status: "PENDING" }).catch(() => null);
      if (payRes?.payments) {
        payRes.payments.slice(0, 5).forEach((pay: any) => {
          items.push({
            id: `pay-${pay.id}`,
            category: "PENDING_PAYMENT",
            categoryLabel: "Pending Payment",
            title: `Verification Needed: #${pay.orderNumber || pay.id}`,
            message: `₹${Number(pay.amount || 0).toLocaleString("en-IN")} awaiting clearance via ${pay.paymentMethod || "Online"}.`,
            targetSection: "payments",
            timestamp: pay.createdAt || new Date().toISOString(),
            timeAgo: "Awaiting Clearance",
            isRead: false,
          });
        });
      }

      const msgRes = await getAdminMessages({ status: "UNREAD" }).catch(() => null);
      if (msgRes?.messages) {
        msgRes.messages.slice(0, 5).forEach((m: any) => {
          items.push({
            id: `msg-${m.id}`,
            category: "INQUIRY",
            categoryLabel: "Inquiry",
            title: `New Inquiry: ${m.subject || "Customer Support"}`,
            message: `From ${m.name} (${m.email})`,
            targetSection: "messages",
            timestamp: m.createdAt || new Date().toISOString(),
            timeAgo: m.createdAt ? new Date(m.createdAt).toLocaleDateString("en-IN") : "Unread",
            isRead: false,
          });
        });
      }

      const quotesRes = await getAdminQuotes({ status: "NEW" }).catch(() => null);
      if (quotesRes?.quotes) {
        quotesRes.quotes.slice(0, 5).forEach((q: any) => {
          items.push({
            id: `qot-${q.id}`,
            category: "QUOTE",
            categoryLabel: "Commercial RFQ",
            title: `RFQ from ${q.company || q.customerName}`,
            message: `${q.productDetails ? q.productDetails.slice(0, 50) + "..." : "Bulk quotation requested"}`,
            targetSection: "quotes",
            timestamp: q.createdAt || new Date().toISOString(),
            timeAgo: "Pending Quote",
            isRead: false,
          });
        });
      }

      items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      setNotifications(items);
    } catch {
      // Ignored safely
    }
  }, []);

  useEffect(() => {
    loadNotifications();
    const interval = setInterval(loadNotifications, 60000);
    return () => clearInterval(interval);
  }, [loadNotifications]);

  const visibleNotifications = notifications
    .filter((n) => !clearedIds.has(n.id))
    .map((n) => ({
      ...n,
      isRead: readIds.has(n.id),
    }));

  const unreadCount = visibleNotifications.filter((n) => !n.isRead).length;
  const filteredNotifications =
    activeTab === "unread" ? visibleNotifications.filter((n) => !n.isRead) : visibleNotifications;

  const handleMarkAsRead = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const next = new Set(readIds);
    next.add(id);
    setReadIds(next);
    saveStoredIds(STORAGE_READ_KEY, next);
  };

  const handleMarkAllAsRead = () => {
    const next = new Set(readIds);
    visibleNotifications.forEach((n) => next.add(n.id));
    setReadIds(next);
    saveStoredIds(STORAGE_READ_KEY, next);
  };

  const handleClearAll = () => {
    const next = new Set(clearedIds);
    visibleNotifications.forEach((n) => next.add(n.id));
    setClearedIds(next);
    saveStoredIds(STORAGE_CLEARED_KEY, next);
  };

  const handleItemClick = (noti: AppNotification) => {
    handleMarkAsRead(noti.id);
    setIsOpen(false);
    onSelectSection(noti.targetSection);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (
        isOpen &&
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener("keydown", handleKeyDown);
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const getCategoryIcon = (category: AppNotification["category"]) => {
    switch (category) {
      case "OUT_OF_STOCK":
        return <AlertTriangle className="h-4 w-4 text-destructive" />;
      case "LOW_STOCK":
        return <Boxes className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
      case "NEW_ORDER":
        return <ShoppingBag className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />;
      case "PENDING_PAYMENT":
        return <CreditCard className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
      case "INQUIRY":
        return <MessageSquare className="h-4 w-4 text-foreground" />;
      case "QUOTE":
        return <FileText className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />;
      default:
        return <Bell className="h-4 w-4 text-muted-foreground" />;
    }
  };

  return (
    <div className="relative">
      <Button
        ref={triggerRef}
        type="button"
        variant="outline"
        size="icon"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={isOpen}
        aria-haspopup="true"
        title="Notifications"
        className={cn("relative h-9 w-9", isOpen && "bg-accent text-accent-foreground")}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground"
            aria-hidden="true"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </Button>

      {isOpen && (
        <div
          ref={dropdownRef}
          className="absolute right-0 top-11 z-50 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
          role="dialog"
          aria-label="Notification Center"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="font-display text-sm font-bold text-foreground">Notifications</span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-foreground">
                  {unreadCount} unread
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleMarkAllAsRead}
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                  title="Mark all notifications as read"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Mark read</span>
                </Button>
              )}
              {visibleNotifications.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleClearAll}
                  className="h-7 gap-1 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                  title="Clear all notifications"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setIsOpen(false)}
                aria-label="Close notification panel"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="flex border-b border-border bg-muted/40 px-2 pt-1.5" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "all"}
              className={cn(
                "border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors",
                activeTab === "all"
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setActiveTab("all")}
            >
              All ({visibleNotifications.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "unread"}
              className={cn(
                "border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors",
                activeTab === "unread"
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setActiveTab("unread")}
            >
              Unread ({unreadCount})
            </button>
          </div>

          <div
            className="max-h-80 divide-y divide-border overflow-y-auto"
            role="region"
            aria-label="Notification list"
          >
            {filteredNotifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
                <div
                  className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground"
                  aria-hidden="true"
                >
                  <Check className="h-5 w-5" />
                </div>
                <div className="text-sm font-semibold text-foreground">All caught up</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {activeTab === "unread"
                    ? "You have zero unread notifications."
                    : "No active notifications right now."}
                </div>
              </div>
            ) : (
              filteredNotifications.map((noti) => (
                <div
                  key={noti.id}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/60",
                    !noti.isRead && "bg-accent/30",
                  )}
                  onClick={() => handleItemClick(noti)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleItemClick(noti);
                    }
                  }}
                  title={`Navigate to ${noti.targetSection}`}
                >
                  <div className="mt-0.5 shrink-0" aria-hidden="true">
                    {getCategoryIcon(noti.category)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {noti.categoryLabel}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{noti.timeAgo}</span>
                    </div>
                    <div className="mt-1 text-xs font-semibold text-foreground">{noti.title}</div>
                    <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {noti.message}
                    </div>
                  </div>
                  {!noti.isRead && (
                    <button
                      type="button"
                      className="mt-1.5 shrink-0 rounded p-1 hover:bg-muted"
                      onClick={(e) => handleMarkAsRead(noti.id, e)}
                      title="Mark as read"
                      aria-label="Mark notification as read"
                    >
                      <span className="block h-2 w-2 rounded-full bg-primary" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
            Click a notification to open its section.
          </div>
        </div>
      )}
    </div>
  );
}
