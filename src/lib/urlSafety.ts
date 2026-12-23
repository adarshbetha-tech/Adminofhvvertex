/**
 * Safely decodes a percent-encoded URI component without throwing URIError.
 * Returns null when the input contains malformed percent sequences.
 */
export function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
