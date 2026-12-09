import type { Product } from "../../types";

export type WidgetStatus = "loading" | "ready" | "error";

export interface WidgetState<T> {
  status: WidgetStatus;
  data: T;
  error: string | null;
  timedOut: boolean;
}

export interface ChartBucket {
  key: string;
  label: string;
  date: Date;
  revenue: number;
  orderCount: number;
}

export interface ProductSalesRow {
  product: Product;
  unitsSold: number;
  grossRevenue: number;
  totalStock: number;
}

export interface RestockingVariantRow {
  id: string;
  productName: string;
  name?: string;
  dimensions?: string;
  packSize?: string;
  sku: string;
  categoryName: string;
  stockQuantity: number;
}

export interface RecentTransactionRow {
  id: string;
  paymentId?: string;
  bankReference?: string;
  orderNumber?: string;
  orderId?: string;
  customerName?: string;
  customerEmail?: string;
  amount: number;
  paymentMethod?: string;
  status: string;
  createdAt: string;
}

export interface RecentCustomerRow {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: string;
  status: string;
  createdAt: string;
}

export interface CategoryStatRow {
  name: string;
  count: number;
  units: number;
  revenue: number;
}
