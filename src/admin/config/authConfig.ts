/**
 * HV VERTEX Admin Portal - Local Development Frontend Credentials Configuration
 *
 * TEMPORARY FRONTEND-ONLY AUTHENTICATION FOR LOCAL DEVELOPMENT
 */

import { AdminUser } from "../types";

declare global {
  interface Window {
    __STORE_LOGIN_URL__?: string;
  }
}

export interface DevAdminCredentials {
  username: string;
  email: string;
  password: string;
  user: AdminUser & { accountType?: string; phone?: string; avatar?: string };
}

export const DEV_ADMIN_CREDENTIALS: DevAdminCredentials = {
  username: "admin",
  email: "",
  password: "",
  user: {
    id: "admin-01",
    fullName: "Administrator",
    email: "",
    role: "ADMIN",
    status: "ACTIVE",
    accountType: "ADMIN",
    phone: "+91 98765 43210",
    avatar: "A",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
};

export const STORE_LOGIN_URL: string =
  (typeof window !== "undefined" && window.__STORE_LOGIN_URL__) ||
  (typeof import.meta !== "undefined" && import.meta.env?.["VITE_STORE_LOGIN_URL"]) ||
  "/login";
