import { defineConfig } from "vitest/config";

// The scripts' tests: `npm run test:scripts` at the root, or
// `npx vitest run --root scripts --coverage` for the coverage report. vitest
// comes from the workspaces' node_modules, hoisted to the root.
export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      reporter: ["json", "text"],
      include: ["*.mjs"],
      exclude: ["*.test.mjs", "vitest.config.mjs", "coverage/**"],
    },
  },
});
