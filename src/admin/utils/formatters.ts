/**
 * HV VERTEX Admin Portal - Consolidated Formatting and Utility Functions
 * Consolidates duplicated currency formatters, date formatters, and badge helpers.
 */

/**
 * Formats a numeric value as Indian Rupees (INR) with standard comma grouping.
 * Handles numbers, string representations, zero, and nullish inputs gracefully.
 */
export function formatINR(val: number | string | null | undefined): string {
  if (val === null || val === undefined || val === "") return "₹0";
  const num = typeof val === "number" ? val : parseFloat(String(val).replace(/,/g, ""));
  if (isNaN(num)) return "₹0";
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Formats an ISO date string into localized Indian date/time string.
 */
export function formatDate(isoString: string | undefined | null): string {
  if (!isoString) return "—";
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-IN", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

/**
 * Authoritative Inventory Classification Rules:
 * - Out of Stock: quantity <= 0
 * - In Stock: quantity > 0
 * - Low Stock: quantity > 0 && quantity <= threshold
 *
 * IMPORTANT: In Stock and Low Stock are overlapping classifications.
 * Any item with quantity > 0 is In Stock (including when quantity <= threshold).
 */
export function isOutOfStock(stock: number): boolean {
  return (Number(stock) || 0) <= 0;
}

export function isInStock(stock: number): boolean {
  return (Number(stock) || 0) > 0;
}

export function isLowStock(stock: number, lowStockThreshold: number = 50): boolean {
  const q = Number(stock) || 0;
  const th = Math.max(0, Number(lowStockThreshold) || 50);
  return q > 0 && q <= th;
}

export interface StockBadgeItem {
  label: string;
  className: string;
  type: "out_of_stock" | "in_stock" | "low_stock";
}

export interface StockBadgeResult {
  label: string;
  className: string;
  isInStock: boolean;
  isLowStock: boolean;
  isOutOfStock: boolean;
  badges: StockBadgeItem[];
}

/**
 * Returns consistent stock health badge label, CSS class name, and badge array based on dynamic low-stock threshold.
 */
export function getStockBadge(
  totalStock: number,
  lowStockThreshold: number = 50,
): StockBadgeResult {
  const stock = Number(totalStock) || 0;
  const threshold = Math.max(0, Number(lowStockThreshold) || 50);

  const outOfStock = isOutOfStock(stock);
  const inStock = isInStock(stock);
  const lowStock = isLowStock(stock, threshold);

  if (outOfStock) {
    return {
      label: "Out of Stock (0)",
      className: "adm-badge-danger",
      isInStock: false,
      isLowStock: false,
      isOutOfStock: true,
      badges: [{ label: "Out of Stock (0)", className: "adm-badge-danger", type: "out_of_stock" }],
    };
  }

  if (lowStock) {
    return {
      label: `In Stock (${stock}) · Low Stock`,
      className: "adm-badge-warning",
      isInStock: true,
      isLowStock: true,
      isOutOfStock: false,
      badges: [
        { label: `In Stock (${stock})`, className: "adm-badge-success", type: "in_stock" },
        { label: `Low Stock (≤ ${threshold})`, className: "adm-badge-warning", type: "low_stock" },
      ],
    };
  }

  return {
    label: `In Stock (${stock})`,
    className: "adm-badge-success",
    isInStock: true,
    isLowStock: false,
    isOutOfStock: false,
    badges: [{ label: `In Stock (${stock})`, className: "adm-badge-success", type: "in_stock" }],
  };
}

/**
 * Truncates long strings with ellipsis.
 */
export function truncate(text: string = "", maxLen: number = 50): string {
  if (!text) return "";
  return text.length > maxLen ? `${text.slice(0, maxLen)}...` : text;
}

/**
 * Normalizes and validates an Indian mobile phone number.
 * Removes formatting (spaces, dashes, parens, dots).
 * Strips supported country-code prefixes (+91, 91 for 12 digits, 0 for 11 digits).
 * Validates exactly 10 digits starting with valid mobile prefix (6, 7, 8, 9).
 */
export function validateIndianPhone(rawPhone: string | null | undefined): {
  isValid: boolean;
  cleanPhone: string;
  error?: string;
} {
  if (!rawPhone || !String(rawPhone).trim()) {
    return { isValid: false, cleanPhone: "", error: "Phone number is missing." };
  }

  let cleaned = String(rawPhone)
    .trim()
    .replace(/[\s\-().]/g, "");

  // Strip supported country code prefixes
  if (cleaned.startsWith("+91")) {
    cleaned = cleaned.slice(3);
  } else if (cleaned.startsWith("91") && cleaned.length === 12) {
    cleaned = cleaned.slice(2);
  } else if (cleaned.startsWith("0") && cleaned.length === 11) {
    cleaned = cleaned.slice(1);
  }

  // Remove any remaining non-digit characters
  const digits = cleaned.replace(/\D/g, "");

  if (digits.length !== 10) {
    return {
      isValid: false,
      cleanPhone: digits,
      error: `Phone number must be exactly 10 digits (got ${digits.length}).`,
    };
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    return {
      isValid: false,
      cleanPhone: digits,
      error: "Phone number must start with a valid mobile prefix (6, 7, 8, or 9).",
    };
  }

  return { isValid: true, cleanPhone: digits };
}
