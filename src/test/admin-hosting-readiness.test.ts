import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as db from "@/server/db/index";
import { registerGracefulShutdownHooks } from "@/server";

describe("Admin hosting, start scripts, and graceful shutdown readiness", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("package.json defines production Nitro start script and Node.js engines >=22.12.0", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf-8"),
    ) as { scripts?: Record<string, string>; engines?: Record<string, string> };

    expect(pkg.scripts?.["build"]).toBe("vite build");
    expect(pkg.scripts?.["start"]).toBe("node .output/server/index.mjs");
    expect(pkg.engines?.["node"]).toBe(">=22.12.0");
  });

  it(".env.example enforces IPv4 SMTP recommendation without real secrets", () => {
    const envExample = fs.readFileSync(path.resolve(process.cwd(), ".env.example"), "utf-8");
    expect(envExample).toContain("SMTP_FORCE_IPV4=true");
    expect(envExample).not.toMatch(/cfsk_ma_(prod|test)_/);
  });

  it("registerGracefulShutdownHooks closes Admin PostgreSQL pool cleanly on SIGTERM", async () => {
    const closeSpy = vi.spyOn(db, "closePool").mockResolvedValue();
    const onceSpy = vi.spyOn(process, "once");

    const bound = registerGracefulShutdownHooks({ force: true });
    expect(bound).toBe(true);

    const sigtermEntry = onceSpy.mock.calls.find((call) => call[0] === "SIGTERM");
    expect(sigtermEntry).toBeDefined();
    const handler = sigtermEntry![1] as () => void;
    handler();
    await new Promise((r) => setTimeout(r, 15));

    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
