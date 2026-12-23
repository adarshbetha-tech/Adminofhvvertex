export interface StoredUser {
  id: string;
  name: string;
  fullName?: string | undefined;
  email: string;
  phone: string;
  company?: string | undefined;
  companyName?: string | undefined;
  address?: string | undefined;
  gstin?: string | undefined;
  role: "CUSTOMER" | "B2B" | "STAFF" | "ADMIN" | "SUPER_ADMIN";
  status: "ACTIVE" | "SUSPENDED";
  isActive?: boolean | undefined;
  mfaEnabled?: boolean | undefined;
  emailVerified?: boolean | undefined;
  createdAt: string;
  updatedAt?: string | undefined;
  lastLoginAt?: string | undefined;
  passwordHash: string; // "pbkdf2:sha512:220000:<salt>:<hash>"
  failedLoginAttempts?: number | undefined;
  lockoutUntil?: string | undefined;
}

export interface SanitizedUser {
  id: string;
  name: string;
  fullName: string;
  email: string;
  phone: string;
  company?: string | undefined;
  companyName?: string | undefined;
  address?: string | undefined;
  gstin?: string | undefined;
  role: "CUSTOMER" | "B2B" | "STAFF" | "ADMIN" | "SUPER_ADMIN";
  status: "ACTIVE" | "SUSPENDED";
  isActive: boolean;
  mfaEnabled: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt?: string | undefined;
  lastLoginAt?: string | undefined;
}

export interface TwoFactorChallenge {
  challengeId: string;
  userId: string;
  email: string;
  role: string;
  codeHash: string; // SHA-256 hash of 6-digit code
  purpose?: string | undefined; // "LOGIN_2FA" | "REGISTRATION" | "PASSWORD_RESET" | "ADMIN_AUTH"
  expiresAt: number; // Unix timestamp in ms
  attemptsRemaining: number;
  lastSentAt: number;
  resendCooldownSeconds: number;
}

export interface CustomerDirectoryEntry extends SanitizedUser {
  ordersCount: number;
  totalSpent: number;
  lastOrderNumber?: string | undefined;
  lastOrderDate?: string | undefined;
  addresses?:
    | Array<{
        id: string;
        recipientName: string;
        line1: string;
        line2?: string | undefined;
        city: string;
        state: string;
        postalCode: string;
        phone?: string | undefined;
        country: string;
        isDefault?: boolean | undefined;
      }>
    | undefined;
  orders?: any[] | undefined;
}
