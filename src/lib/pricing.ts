/**
 * Authoritative pricing resolution logic for HV VERTEX eCommerce.
 *
 * Category-specific ₹1 pricing:
 * Strictly applies to three categories only:
 * 1. Nuts
 * 2. Washers
 * 3. Brass Inserts
 *
 * All products, variants, listings, details, cart, and checkout in these 3 categories cost ₹1 per piece (1 PCS).
 * All screws and other product categories strictly retain their original catalog prices and enquiry behaviors.
 */

export function isOneRupeeCategory(
  _item?:
    | string
    | {
        category?: string;
        slug?: string;
        name?: string;
        subcategory?: { slug?: string; name?: string; id?: string };
        id?: string;
        categorySlug?: string;
      }
    | null,
): boolean {
  return false;
}

export function isSandboxPricingActive(): boolean {
  return false;
}

export function resolveEffectivePrice(
  originalPrice: number | null | undefined,
  _categoryOrProduct?:
    | string
    | {
        category?: string;
        slug?: string;
        name?: string;
        subcategory?: { slug?: string; name?: string; id?: string };
        id?: string;
        categorySlug?: string;
      }
    | null,
): number | null {
  return originalPrice !== undefined && originalPrice !== null ? originalPrice : null;
}

export function resolveEffectiveMrp(
  originalMrp: number | null | undefined,
  _categoryOrProduct?:
    | string
    | {
        category?: string;
        slug?: string;
        name?: string;
        subcategory?: { slug?: string; name?: string; id?: string };
        id?: string;
        categorySlug?: string;
      }
    | null,
): number | null {
  return originalMrp !== undefined && originalMrp !== null ? originalMrp : null;
}

/**
 * Determines whether a product or variant is "Price on Enquiry".
 * When CASHFREE_ENV=sandbox: always false (all products & variants are purchasable at ₹1).
 * When CASHFREE_ENV=production: strictly preserves the original enquiry logic.
 */
export function isPriceOnEnquiry(
  price?: number | null,
  quoteOnly?: boolean,
  isAuthoritativePrice?: boolean,
  _categoryOrProduct?:
    | string
    | {
        category?: string;
        slug?: string;
        name?: string;
        subcategory?: { slug?: string; name?: string; id?: string };
        id?: string;
        categorySlug?: string;
      }
    | null,
): boolean {
  if (isSandboxPricingActive()) {
    return false;
  }
  if (quoteOnly) return true;
  if (price === null || price === undefined) return true;
  if (isAuthoritativePrice !== undefined && !isAuthoritativePrice) return true;
  return false;
}

function normalizedAssetKey(url?: string): string {
  if (!url) return "";
  if (url.startsWith("data:")) return `data:${url.slice(0, 64)}:${url.length}`;
  const clean = url.split("?")[0]?.split("#")[0] ?? "";
  const file = clean.split("/").pop() ?? clean;
  return file.replace(/-[a-zA-Z0-9_-]{6,}(\.[a-z0-9]+)$/i, "$1").toLowerCase();
}

export function hasCustomImageOverride(
  candidateImg: string | undefined,
  canonicalDefaults: Array<string | undefined>,
): boolean {
  const trimmed = candidateImg?.trim() ?? "";
  if (!trimmed) return false;
  const candidateKey = normalizedAssetKey(trimmed);
  if (!candidateKey) return false;
  return canonicalDefaults.every((def) => {
    const defKey = normalizedAssetKey(def);
    return !defKey || candidateKey !== defKey;
  });
}
