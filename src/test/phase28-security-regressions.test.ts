import { describe, it, expect, vi, afterEach } from "vitest";
import * as rateLimit from "../server/middleware/rateLimit";
import { handleFetchApi } from "../server/ordersApi";

describe("Phase 28 Admin Security Regression Tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("F-21: outer Fetch auth rate-limiter outage returns HTTP 503 instead of 429 across all 5 auth routes", async () => {
    vi.spyOn(rateLimit, "checkAndConsumeRateLimitAsync").mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 30,
      unavailable: true,
    });
    const routes = [
      "/api/auth/login-step1",
      "/api/auth/verify-2fa",
      "/api/auth/resend-2fa",
      "/api/auth/forgot-password",
      "/api/auth/reset-password",
    ];
    for (const r of routes) {
      const res = await handleFetchApi(
        new Request(`http://localhost:3001${r}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }),
      );
      expect(res, r).not.toBeNull();
      expect(res!.status, r).toBe(503);
    }
  });
});
