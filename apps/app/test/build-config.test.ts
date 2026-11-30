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

describe("vitest.config.ts", () => {
  it("measures the build configs along with the source", async () => {
    const { default: config } = await import("../vitest.config");
    expect(config.test?.coverage).toMatchObject({
      include: ["src/**", "tsup.config.ts", "vite.config.mts", "vitest.config.ts"],
    });
  });
});
