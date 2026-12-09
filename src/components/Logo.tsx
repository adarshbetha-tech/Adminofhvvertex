export interface LogoProps {
  size?: "sm" | "md" | "lg" | undefined;
  onDark?: boolean | undefined;
  className?: string | undefined;
}

const SIZE_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "h-8 max-w-[170px]",
  md: "h-9 sm:h-10 md:h-11 max-w-[170px] sm:max-w-[210px] md:max-w-[240px]",
  lg: "h-11 sm:h-12 md:h-14 max-w-[220px] sm:max-w-[260px]",
};

export const OFFICIAL_LOGO_SRC = "/images/hv-vertex-official-logo-transparent.png";

const ON_DARK_OUTLINE_FILTER =
  "drop-shadow(0 0 1px #fff) drop-shadow(0 0 1px #fff) drop-shadow(0 0 2px rgba(255, 255, 255, 0.6))";

/**
 * Shared HV Vertex brand logo component.
 * Renders the single transparent official logo file everywhere; when placed on dark
 * surfaces (such as the site footer), applies a thin light drop-shadow outline
 * without altering the logo's colors or wrapping it in a background box.
 */
export function Logo({ size = "md", onDark = false, className = "" }: LogoProps) {
  return (
    <img
      src={OFFICIAL_LOGO_SRC}
      alt="HV Vertex"
      width={220}
      height={48}
      style={onDark ? { filter: ON_DARK_OUTLINE_FILTER } : undefined}
      className={`w-auto shrink-0 object-contain ${SIZE_CLASSES[size]} ${className}`}
    />
  );
}
