import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as otpRepo from "../server/db/repositories/otpRepository";
import * as db from "../server/db/index";
import {
  checkAndConsumeRateLimitAsync,
  resetEndpointRateLimits,
} from "../server/middleware/rateLimit";

describe("Prompt 5 — Admin H-05 Distributed Rate Limiting Tests", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    resetEndpointRateLimits();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("enforces atomic sliding-window limits across concurrent calls", async () => {
    let hits = 0;
    let lockChain = Promise.resolve();
    vi.spyOn(db, "withTransaction").mockImplementation(async (cb: any) => {
      const prev = lockChain;
      let release!: () => void;
      lockChain = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        const client = {
          query: vi.fn(async (sql: string) => {
            const lower = sql.toLowerCase();
            if (lower.includes("count(")) {
              return { rows: [{ cnt: String(hits), retry_after_sec: 45 }] };
            }
            if (lower.includes("insert into auth_rate_limit_events")) {
              hits++;
              return { rows: [], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
          }),
        };
        return await cb(client);
      } finally {
        release();
      }
    });

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        otpRepo.checkAndConsumeSlidingWindowRateLimits([
          {
            scope: "admin_auth_login_ip",
            bucketKey: "203.0.113.10",
            windowMs: 60_000,
            maxAllowed: 2,
          },
        ]),
      ),
    );
    const allowedCount = results.filter((r) => r.allowed).length;
    expect(allowedCount).toBe(2);
    expect(results.some((r) => !r.allowed && r.retryAfterSeconds === 45)).toBe(true);
  });

  it("fails closed in NODE_ENV=production when PostgreSQL rate-limit store is unavailable", async () => {
    process.env["NODE_ENV"] = "production";
    delete process.env["ALLOW_IN_MEMORY_RATE_LIMIT_FALLBACK"];
    vi.spyOn(otpRepo, "checkAndConsumeSlidingWindowRateLimits").mockRejectedValueOnce(
      new Error("DB timeout"),
    );

    const res = await checkAndConsumeRateLimitAsync(
      "admin_login_step1",
      new Request("https://admin.hvvertex.in/api/auth/login-step1"),
      "admin@example.com",
    );
    expect(res.allowed).toBe(false);
    expect(res.retryAfterSeconds).toBe(30);
  });

  it("cleanupExpiredRateLimitEvents runs targeted DELETE", async () => {
    const qSpy = vi.spyOn(db, "query").mockResolvedValueOnce({ rowCount: 7, rows: [] } as any);
    const removed = await otpRepo.cleanupExpiredRateLimitEvents();
    expect(removed).toBe(7);
    expect(qSpy.mock.calls[0]?.[0]).toContain("DELETE FROM auth_rate_limit_events");
  });
});
