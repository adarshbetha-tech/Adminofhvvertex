import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export const LIVE_DB_INTEGRATION_TEST_FILES = ["**/*postgres*.test.{ts,tsx}"];

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    exclude: LIVE_DB_INTEGRATION_TEST_FILES,
    testTimeout: 120000,
    hookTimeout: 120000,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
