export const PRICING_CONSTANTS = {
  shippingFeeInr: 49,
  freeShippingThresholdInr: 849,
  gstRate: 0,
  gstInclusive: true,
} as const;

export interface OrderPricingInput {
  subtotal: number;
  discountAmount?: number | undefined;
  freeShippingCoupon?: boolean | undefined;
  taxRate?: number | undefined;
}

export interface OrderPricingResult {
  subtotal: number;
  shippingFee: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
}

export function roundCurrency(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

/**
 * Single authoritative order total calculator shared by cart, checkout, and server.
 * Production & sandbox use the exact same shipping and GST rules:
 * - Free shipping at subtotal >= 799 (or subtotal === 0, or free-shipping coupon)
 * - Flat ₹49 shipping otherwise
 * - Catalog prices are GST-inclusive (0% added on top unless explicit taxRate > 0)
 */
export function calculateOrderTotals(input: OrderPricingInput): OrderPricingResult {
  const subtotal = Math.max(0, roundCurrency(Number(input.subtotal) || 0));
  const rawDiscount = Math.max(0, roundCurrency(Number(input.discountAmount) || 0));
  const discountAmount = Math.min(rawDiscount, subtotal);

  const shippingFee = input.freeShippingCoupon
    ? 0
    : subtotal >= PRICING_CONSTANTS.freeShippingThresholdInr || subtotal === 0
      ? 0
      : PRICING_CONSTANTS.shippingFeeInr;

  const taxableAmount = Math.max(0, roundCurrency(subtotal - discountAmount));
  const taxRate =
    typeof input.taxRate === "number" && input.taxRate > 0
      ? input.taxRate
      : PRICING_CONSTANTS.gstRate;
  const taxAmount = taxRate > 0 ? roundCurrency(taxableAmount * taxRate) : 0;

  const totalAmount = Math.max(0, roundCurrency(taxableAmount + taxAmount + shippingFee));

  return {
    subtotal,
    shippingFee,
    discountAmount,
    taxAmount,
    totalAmount,
  };
}
