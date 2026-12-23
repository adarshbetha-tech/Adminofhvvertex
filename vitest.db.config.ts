import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { LIVE_DB_INTEGRATION_TEST_FILES } from "./vitest.config";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts", "./src/test/setup.local-db-guard.ts"],
    include: LIVE_DB_INTEGRATION_TEST_FILES,
    env: {
      RUN_LIVE_DB_TESTS: "true",
      DATABASE_PROVIDER: "local",
    },
    testTimeout: 120000,
    hookTimeout: 120000,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
