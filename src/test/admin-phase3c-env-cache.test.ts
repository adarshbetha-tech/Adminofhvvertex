import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("Admin Phase 3C — CF-24 One-Time Cached .env Loading", () => {
  const originalEnv = { ...process.env };
  const origCwd = process.cwd();

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.chdir(origCwd);
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("reloadCashfreeEnv skips repeated disk reads once cached outside Vitest", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hv-cf24-admin-"));
    try {
      fs.writeFileSync(path.join(tmpDir, ".env"), "CF_P3C_ADM_CACHE_KEY=first_value\n", "utf8");
      process.chdir(tmpDir);
      delete process.env["VITEST"];
      process.env["NODE_ENV"] = "development";

      const mod = await import("@/server/payments/cashfreeClient");
      mod.reloadCashfreeEnv(true);
      expect(process.env["CF_P3C_ADM_CACHE_KEY"]).toBe("first_value");

      fs.writeFileSync(path.join(tmpDir, ".env"), "CF_P3C_ADM_CACHE_KEY=second_value\n", "utf8");
      mod.reloadCashfreeEnv();
      expect(process.env["CF_P3C_ADM_CACHE_KEY"]).toBe("first_value");
    } finally {
      process.chdir(origCwd);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
