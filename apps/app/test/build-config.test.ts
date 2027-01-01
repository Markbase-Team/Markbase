import { describe, expect, it, vi } from "vitest";

// What the builds are set up to do, for the parts the desktop's releases and
// pages depend on.

describe("tsup.config.ts", () => {
  it("leaves electron-updater to load at runtime beside its app-update.yml", async () => {
    const { default: config } = await import("../tsup.config");
    const options = Array.isArray(config) ? config[0] : config;
    expect(options).toMatchObject({ external: expect.arrayContaining(["electron", "electron-updater"]) });
  });
});

describe("tsup.config.ts source maps", () => {
  it("are on only for the coverage build", async () => {
    vi.resetModules();
    process.env.MARKBASE_COVERAGE = "1";
    const on = (await import("../tsup.config")).default;
    vi.resetModules();
    delete process.env.MARKBASE_COVERAGE;
    const off = (await import("../tsup.config")).default;
    expect(on).toMatchObject({ sourcemap: true });
    expect(off).toMatchObject({ sourcemap: false });
  });
});

describe("tsup.cli.config.ts", () => {
  it("builds the CLI the app ships from apps/markbase, with every dependency inside the one file", async () => {
    const { default: config } = await import("../tsup.cli.config");
    const options = Array.isArray(config) ? config[0] : config;
    expect(options).toMatchObject({ entry: { cli: "../markbase/src/cli.ts" }, outDir: "build/cli", format: ["esm"] });
    // Nothing is left for npm to install beside it: there is no npm in the app.
    const inlined = (options as { noExternal: RegExp[] }).noExternal;
    expect(inlined.some((r) => r.test("@supabase/supabase-js"))).toBe(true);
    expect((options as { external?: string[] }).external).toBeUndefined();
  });

  it("inlines the agent skill's markdown as text, as the npm build does", async () => {
    const { default: config } = await import("../tsup.cli.config");
    const options = Array.isArray(config) ? config[0] : config;
    const esbuild: { loader?: Record<string, string> } = { loader: { ".png": "file" } };
    (options as { esbuildOptions: (o: typeof esbuild) => void }).esbuildOptions(esbuild);
    expect(esbuild.loader).toEqual({ ".png": "file", ".md": "text" });
  });
});

describe("vite.config.mts", () => {
  it("copies the agents' logos into the renderer build", async () => {
    const { default: config } = await import("../vite.config.mjs");
    const plugins = (config.plugins ?? []).flat();
    const names = plugins.map((p) => (p && typeof p === "object" && "name" in p ? p.name : null));
    expect(names).toContain("markbase-agent-logos");
  });
});

describe("package.json build", () => {
  it("tells macOS why the app reads files another app saved, so a refused read can be allowed", async () => {
    const { default: pkg } = await import("../package.json");
    const info = pkg.build.mac.extendInfo;
    expect(typeof info.NSAppDataUsageDescription).toBe("string");
    expect(info.NSAppDataUsageDescription.length).toBeGreaterThan(20);
  });
});

describe("package.json build: the bundled CLI", () => {
  it("builds it with the app and packs it, launcher and all, into Contents/Resources/cli", async () => {
    const { default: pkg } = await import("../package.json");
    expect(pkg.scripts.build).toContain("npm run build:cli");
    expect(pkg.scripts["build:cli"]).toBe("tsup --config tsup.cli.config.ts && cp cli/markbase build/cli/markbase");
    expect(pkg.build.extraResources).toContainEqual({ from: "build/cli", to: "cli" });
  });

  it("has a launcher that runs the CLI on the app's own binary as Node, and says it is the app's copy", async () => {
    const { readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const launcher = join(__dirname, "..", "cli", "markbase");
    expect(statSync(launcher).mode & 0o111).not.toBe(0);
    expect(readFileSync(launcher, "utf8")).toContain('MARKBASE_BUNDLED_CLI=1 ELECTRON_RUN_AS_NODE=1 exec "$dir/../../MacOS/Markbase" "$dir/cli.mjs" "$@"');
  });
});

describe("package.json build: the agents' apps", () => {
  it("are built with the app, for every agent, and packed where the app looks for them", async () => {
    const { default: pkg } = await import("../package.json");
    expect(pkg.scripts.build).toContain("npm run build:agents");
    expect(pkg.build.extraResources).toContainEqual({ from: "build/agents", to: "agents" });
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { CHAT_AGENTS, CHAT_AGENT_NAMES } = await import("@markbase/agent/core/agents");
    const script = readFileSync(join(__dirname, "..", "scripts", "make-agents.mjs"), "utf8");
    for (const agent of CHAT_AGENTS) expect(script).toContain(`${agent}: "${CHAT_AGENT_NAMES[agent]}"`);
  });
});

describe("vitest.config.ts", () => {
  it("measures the build configs along with the source", async () => {
    const { default: config } = await import("../vitest.config");
    expect(config.test?.coverage).toMatchObject({
      include: ["src/**", "tsup.config.ts", "tsup.cli.config.ts", "vite.config.mts", "vitest.config.ts"],
    });
  });
});
