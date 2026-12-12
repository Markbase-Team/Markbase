import { defineConfig } from "tsup";

// The markbase CLI the app ships in Contents/Resources/cli (see cli/markbase,
// the launcher that runs it on the app's Electron binary as Node). Built from
// apps/markbase in the same build as the app, so the two always match.
//
// Unlike the npm package (apps/markbase/tsup.config.ts), nothing is left for
// npm to install beside it: every dependency, @supabase/supabase-js too, is
// inlined into the one file. ESM like the npm build; the banner gives the
// bundled CommonJS dependencies the `require` an ES module does not have.
export default defineConfig({
  entry: { cli: "../markbase/src/cli.ts" },
  outDir: "build/cli",
  format: ["esm"],
  target: "node20",
  platform: "node",
  bundle: true,
  clean: true,
  noExternal: [/.*/],
  banner: { js: 'import { createRequire as __markbaseRequire } from "node:module"; const require = __markbaseRequire(import.meta.url);' },
  esbuildOptions(options) {
    options.loader = { ...options.loader, ".md": "text" };
  },
});
