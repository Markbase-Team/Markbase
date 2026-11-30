import { defineConfig } from "vitest/config";

// The components' tests run in jsdom (each test file says so).
export default defineConfig({
  test: {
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
