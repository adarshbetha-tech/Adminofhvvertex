export type SocialPlatform = "linkedin" | "instagram";

export interface SocialLinks {
  linkedinUrl: string;
  instagramUrl: string;
}

const PLATFORM_RULES: Record<
  SocialPlatform,
  { label: string; hosts: readonly string[]; example: string }
> = {
  linkedin: {
    label: "LinkedIn URL",
    hosts: ["linkedin.com", "www.linkedin.com"],
    example: "https://www.linkedin.com/company/your-company",
  },
  instagram: {
    label: "Instagram URL",
    hosts: ["instagram.com", "www.instagram.com"],
    example: "https://www.instagram.com/yourhandle",
  },
};

export type SocialValidationResult =
  | { valid: true; value: string }
  | { valid: false; error: string };

/**
 * Validates and normalizes an optional LinkedIn or Instagram URL.
 * Allows empty values or strict https:// URLs on linkedin.com/www.linkedin.com
 * or instagram.com/www.instagram.com.
 */
export function validateSocialUrl(
  rawValue: unknown,
  platform: SocialPlatform,
): SocialValidationResult {
  const rule = PLATFORM_RULES[platform];

  if (rawValue === undefined || rawValue === null) {
    return { valid: true, value: "" };
  }
  if (typeof rawValue !== "string") {
    return {
      valid: false,
      error: `${rule.label} must be a valid https:// URL (for example, ${rule.example}).`,
    };
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { valid: true, value: "" };
  }

  if (!trimmed.toLowerCase().startsWith("https://")) {
    return {
      valid: false,
      error: `${rule.label} must use https:// (for example, ${rule.example}).`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: `${rule.label} must be a valid https:// URL (for example, ${rule.example}).`,
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      error: `${rule.label} must use https:// (for example, ${rule.example}).`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      error: `${rule.label} must not contain embedded credentials.`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!rule.hosts.includes(host)) {
    return {
      valid: false,
      error: `${rule.label} must be on ${rule.hosts.join(" or ")}.`,
    };
  }

  return { valid: true, value: trimmed };
}

/**
 * Returns the validated URL or "" if empty or invalid (defense-in-depth for rendering).
 */
export function sanitizeSocialUrl(rawValue: unknown, platform: SocialPlatform): string {
  const res = validateSocialUrl(rawValue, platform);
  return res.valid ? res.value : "";
}
