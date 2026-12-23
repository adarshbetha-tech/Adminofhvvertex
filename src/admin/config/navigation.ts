import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  ShoppingBag,
  TrendingUp,
  CreditCard,
  FileText,
  RotateCcw,
  Tag,
  Star,
  Package,
  FolderTree,
  Boxes,
  Users,
  MessageSquare,
  Mail,
  BarChart3,
  Shield,
  Settings,
  ScrollText,
} from "lucide-react";

export interface AdminNavItem {
  id: string;
  label: string;
  pageTitle: string;
  icon: LucideIcon;
  badge?: string | number;
}

export interface AdminNavGroup {
  groupTitle: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    groupTitle: "Operations",
    items: [
      { id: "dashboard", label: "Dashboard", pageTitle: "Dashboard", icon: LayoutDashboard },
      { id: "orders", label: "Orders", pageTitle: "Orders", icon: ShoppingBag },
      {
        id: "sales-analytics",
        label: "Sales Analytics",
        pageTitle: "Sales Analytics",
        icon: TrendingUp,
      },
      { id: "payments", label: "Payments", pageTitle: "Payments", icon: CreditCard },
      { id: "quotes", label: "Commercial RFQs", pageTitle: "Commercial RFQs", icon: FileText },
      { id: "replacements", label: "Replacements", pageTitle: "Replacements", icon: RotateCcw },
      { id: "discounts", label: "Discounts & Grants", pageTitle: "Discounts & Grants", icon: Tag },
      { id: "reviews", label: "Product Reviews", pageTitle: "Product Reviews", icon: Star },
    ],
  },
  {
    groupTitle: "Catalog",
    items: [
      { id: "products", label: "Products", pageTitle: "Products", icon: Package },
      { id: "categories", label: "Categories", pageTitle: "Categories", icon: FolderTree },
      { id: "inventory", label: "Inventory & Stock", pageTitle: "Inventory & Stock", icon: Boxes },
    ],
  },
  {
    groupTitle: "Management",
    items: [
      { id: "customers", label: "Customers", pageTitle: "Customers", icon: Users },
      {
        id: "messages",
        label: "Contact Inquiries",
        pageTitle: "Contact Inquiries",
        icon: MessageSquare,
      },
      { id: "newsletter", label: "Newsletter", pageTitle: "Newsletter", icon: Mail },
      { id: "reports", label: "Reports", pageTitle: "Reports", icon: BarChart3 },
      { id: "users", label: "Staff & Roles", pageTitle: "Staff & Roles", icon: Shield },
      { id: "settings", label: "Store Settings", pageTitle: "Store Settings", icon: Settings },
      { id: "audit-logs", label: "Audit Log", pageTitle: "Audit Log", icon: ScrollText },
    ],
  },
];

export const ADMIN_NAV_ITEMS: AdminNavItem[] = ADMIN_NAV_GROUPS.flatMap((g) => g.items);

export const ADMIN_SECTION_LABELS: Record<string, string> = Object.fromEntries(
  ADMIN_NAV_ITEMS.map((item) => [item.id, item.pageTitle]),
);
