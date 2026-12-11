import { defineConfig } from "vitest/config";

// vite.config.mts is the renderer's build (root: src/renderer); vitest would
// otherwise inherit that root and find no tests. The main-process tests live
// in test/ and need nothing from Vite.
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
      include: ["src/**", "tsup.config.ts", "tsup.cli.config.ts", "vite.config.mts", "vitest.config.ts"],
      exclude: ["test/**", "**/*.test.*", "coverage/**", "dist/**", "node_modules/**"],
    },
  },
});
