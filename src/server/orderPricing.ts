export {
  PRICING_CONSTANTS,
  calculateOrderTotals,
  roundCurrency,
  type OrderPricingInput,
  type OrderPricingResult,
} from "../lib/pricingTotals";

export function isSandboxPaymentOption(paymentMethod?: string | null): boolean {
  const normalized = String(paymentMethod || "")
    .trim()
    .toLowerCase();
  if (!normalized) return false;
  return (
    normalized === "sandbox" ||
    normalized === "sandbox_test" ||
    normalized.includes("sandbox (₹1") ||
    normalized.includes("sandbox_1_rupee")
  );
}
