/**
 * HV VERTEX Admin Portal - Frontend Auth Configuration
 */

declare global {
  interface Window {
    __STORE_LOGIN_URL__?: string;
  }
}

export const STORE_LOGIN_URL: string =
  (typeof window !== "undefined" && window.__STORE_LOGIN_URL__) ||
  (typeof import.meta !== "undefined" && import.meta.env?.["VITE_STORE_LOGIN_URL"]) ||
  "/login";
