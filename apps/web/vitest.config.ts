import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// The shell had no tests. It now holds the auth gate — the one place that
// decides whether a request reaches a feature at all — so it needs somewhere
// to prove that gate behaves.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
    // `npx vitest run --coverage` writes coverage/coverage-final.json for
    // scripts/changed-coverage.mjs. The exclude list replaces the defaults,
    // which also leave out *.config.* files: config is code a change can
    // break too.
    coverage: {
      provider: "v8",
      reporter: ["json", "text-summary"],
      include: ["src/**", "vitest.config.ts"],
      exclude: ["test/**", "**/*.test.*", "coverage/**", "dist/**", "node_modules/**"],
    },
  },
});
