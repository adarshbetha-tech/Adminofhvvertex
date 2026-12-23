# HV VERTEX — Standalone Admin Portal

Standalone administrative portal for HV VERTEX E-Commerce (`/` Dashboard, `/:section` management sections, `/login` administrator sign-in) running on port `3001` in development and `https://admin.hvvertex.in` in production. Both **Store** and **Admin** connect to the same shared PostgreSQL database.

> **Schema Ownership**: The **Store** project owns all database migrations and schema changes (`Hv vertex ecom/src/server/db/migrations/*`). This Admin repository intentionally contains **no** migration runner and must never apply schema changes or reset scripts in production.

---

## 1. Folder Layout

```text
Admin/
├── .env.example                 # Required env variable names only (copy to .env manually)
├── public/images/               # Copied brand logos & /images/products/* seed assets
├── scripts/                     # Admin utilities (update-admin.mjs, test-db-connection.mjs)
├── src/
│   ├── admin/                   # Admin portal React UI, theme, services, mock fallbacks, CSS & assets
│   ├── assets/products/         # Product photography bundled for offline/admin preview parity
│   ├── components/              # Shared Logo, minimal PageShell (pageHead), and Radix/UI primitives
│   ├── lib/                     # Pure helpers (admin sections, socialLinks, pricingTotals, pricing, utils)
│   ├── routes/                  # Root-mounted TanStack Router pages:
│   │   ├── __root.tsx
│   │   ├── index.tsx            # / (Admin Dashboard)
│   │   ├── $section.tsx         # /:section (Orders, Products, Inventory, Settings, etc.)
│   │   └── login.tsx            # /login (Admin 2FA Sign-In)
│   ├── server/
│   │   ├── db/                  # Shared DB config, pool, dnsResolver & startupCheck.ts (NO migrate.ts)
│   │   ├── db/repositories/     # PostgreSQL repositories shared conceptually with Store
│   │   ├── email/               # Shared SMTP / Resend OTP & notification sender
│   │   ├── middleware/          # Auth middleware pinned to vertex_admin_session_token + security headers
│   │   ├── payments/cashfreeClient.ts  # Scoped strictly to createCashfreeRefund
│   │   └── *Api.ts              # Admin HTTP route handlers & SSR API dispatcher (ordersApi.ts)
│   └── test/                    # Admin-only Vitest suites (UI, MFA, telemetry pagination, hardening)
├── package.json                 # Standalone app "hv-vertex-admin" (Vite on port 3001)
└── vite.config.ts               # Dev middleware & SSR config
```

---

## 2. Environment Variable Names (Names Only)

Create `Admin/.env` locally (never commit `.env`) with values for these variable names:

| Group                       | Variable Names                                                                                                                                                                                                                                                             |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **App & Origin**            | `SITE_URL`, `VITE_STORE_URL`, `ALLOWED_ORIGINS`, `TRUST_PROXY`                                                                                                                                                                                                             |
| **Shared PostgreSQL**       | `DATABASE_PROVIDER`, `SUPABASE_DATABASE_URL`, `LOCAL_DATABASE_URL`, `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, `DATABASE_URL`                                                                                                                               |
| **Email / 2FA OTP**         | `EMAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FORCE_IPV4`, `SMTP_PREFER_IPV6`, `SMTP_CONNECTION_TIMEOUT_MS`, `SMTP_GREETING_TIMEOUT_MS`, `SMTP_SOCKET_TIMEOUT_MS`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `RESEND_API_KEY`, `RESEND_FROM`, `EMAIL_FROM` |
| **Cashfree (Refunds Only)** | `CASHFREE_ENV`, `CASHFREE_SANDBOX_CLIENT_ID`, `CASHFREE_SANDBOX_CLIENT_SECRET`, `CASHFREE_PROD_CLIENT_ID`, `CASHFREE_PROD_CLIENT_SECRET`, `CASHFREE_API_VERSION`                                                                                                           |
| **Admin Provisioning**      | `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_PHONE`                                                                                                                                                                                                                             |

Note: Admin intentionally omits `CASHFREE_WEBHOOK_SECRET` / checkout webhook variables because checkout and webhooks run exclusively in the Store app.

---

## 3. Running Locally Together with Store (`3000` & `3001`)

1. Ensure the **Store** has already migrated the shared database (`cd "..\Hv vertex ecom"` -> `npm run db:migrate:supabase` or `npm run db:migrate:local`).
2. Install Admin dependencies (`npm install`) and populate `Admin/.env` from `.env.example`.
3. Verify read-only connectivity and schema presence (`SELECT 1` + `public.schema_migrations`):
   ```powershell
   npm run db:check
   ```
4. Start both apps in two terminals:
   - **Store (`http://localhost:3000`)**:
     ```powershell
     Set-Location "C:\Users\Adarshkumarbetha\OneDrive\Desktop\Hv vertex ecom"
     npm run dev
     ```
   - **Admin (`http://localhost:3001`)**:
     ```powershell
     Set-Location "C:\Users\Adarshkumarbetha\OneDrive\Desktop\Admin"
     npm run dev
     ```
5. Quality checks:
   ```powershell
   npx tsc --noEmit
   npm test
   npm run build
   ```

---

## 4. Production Deployment (`admin.hvvertex.in` & `hvvertex.in`)

Deploy Store and Admin as **two independent hosting projects**:

- **Store project (`https://hvvertex.in`)**: deploys from the Store root, runs schema migrations during release, handles customer traffic, Cashfree order creation/verification, and Cashfree webhooks (`/api/webhooks/cashfree`). Optionally set `ADMIN_URL=https://admin.hvvertex.in` if a footer link to Admin is desired.
- **Admin project (`https://admin.hvvertex.in`)**: deploys from the standalone `Admin` root, points `SUPABASE_DATABASE_URL` to the same production Supabase instance, sets `SITE_URL=https://admin.hvvertex.in`, `VITE_STORE_URL=https://hvvertex.in`, `ALLOWED_ORIGINS=https://admin.hvvertex.in`, and `TRUST_PROXY=true` when behind a CDN/reverse proxy.

---

## 5. Security Boundaries, Cookies & Product Images

- **Session Cookie Isolation**:
  - **Store** uses `vertex_session_token` (+ `vertex_store_session_user`).
  - **Admin** uses `vertex_admin_session_token` (+ `vertex_admin_user_session`).
  - Admin middleware rejects Storefront `vertex_session_token` cookies and enforces `(user.role || "").toUpperCase() === "ADMIN"` across `/api/auth/login`, `/api/auth/login-step1`, `/api/auth/verify-2fa`, `/api/auth/forgot-password`, and `/api/auth/me`.
- **What Admin Must Never Contain**:
  - Cashfree checkout/verification/QR/webhook routes (`/api/payments/create-order`, `/api/payments/create-upi-qr`, `/api/payments/order-qr`, `/api/payments/verify`, `/api/payments/check-status`, `/api/webhooks/cashfree`). Only `createCashfreeRefund` exists for admin-approved cancellation/damage-claim refunds.
  - Public registration (`/api/auth/register`), `ensure-session`, or storefront cart/checkout UI.
  - PostgreSQL migration runners (`src/server/db/migrate.ts`, `migrations/`).
- **What Store Must Never Contain**:
  - `src/admin`, `/admin*` routes, `/api/admin/*`, `/api/customers*`, `/api/inventory*`, `/api/audit-logs*`, catalog write endpoints, or admin order status/ledger updates (`404` enforced on Store).
- **Product Images**: Uploaded product images created/edited in Admin are saved directly in PostgreSQL (`products.image_url` and `products.image_gallery` as base64 `data:image/...;base64,...` data URLs or static `/images/products/...` paths). Seeded `/images/products/...` assets exist in both `Store/public/images/products/` and `Admin/public/images/products/`.

---

## 6. Shared Server Sync Checklist

Because Store and Admin run from two separate directories without a shared npm workspace package yet, whenever you update shared backend logic, sync changes across **both** repositories and verify both:

- [ ] **Database layer (`src/server/db/`)**: `config.ts`, `index.ts`, `diagnostics.ts`, `dnsResolver.ts`, and all 17 repository modules under `src/server/db/repositories/` (keep schema queries, column mappings, and pricing/stock calculations aligned; keep `startupCheck.ts` read-only in Admin and keep `migrate.ts`/`migrations/` in Store only).
- [ ] **Crypto & Types**: `src/server/crypto.ts`, `src/server/types.ts`.
- [ ] **Auth & Security Middleware**: `src/server/middleware/authMiddleware.ts` and `src/server/middleware/securityHeaders.ts` (keep `vertex_session_token` in Store and `vertex_admin_session_token` + `ADMIN`-only checks in Admin!).
- [ ] **Email & OTP**: `src/server/email.ts`, `src/server/email/emailService.ts`.
- [ ] **Pricing & Validation**: `src/lib/pricingTotals.ts`, `src/lib/pricing.ts`, `src/server/orderPricing.ts`, `src/lib/socialLinks.ts`.
- [ ] **Verification**: after syncing, run `npx tsc --noEmit`, `npx vitest run`, and `npm run build` in **both** `Hv vertex ecom` and `Admin`.
