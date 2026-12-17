import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appCliShim, appCliShimPath, appCliShimTarget, ensureAppCliShim, isEphemeralAppPath } from "../src/app-cli";

// The shim is what every hook the app installs calls. These pin that it runs
// the app's CLI while the app is there, does nothing (exit 0, no output) once
// it is gone, and follows the app when it moves, but not to a DMG or a
// translocated copy that is about to go away.

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-cli-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A stand-in for the app's launcher: prints its arguments. */
function fakeLauncher(path: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, '#!/bin/sh\necho "ran $*"\n');
  chmodSync(path, 0o755);
  return path;
}

describe("appCliShimPath", () => {
  it("is bin/markbase in Markbase's folder", () => {
    expect(appCliShimPath("/home/me/.markbaseConfig")).toBe("/home/me/.markbaseConfig/bin/markbase");
  });

  it("defaults to MARKBASE_HOME", () => {
    const before = process.env.MARKBASE_HOME;
    process.env.MARKBASE_HOME = dir;
    try {
      expect(appCliShimPath()).toBe(join(dir, "bin", "markbase"));
    } finally {
      if (before === undefined) delete process.env.MARKBASE_HOME;
      else process.env.MARKBASE_HOME = before;
    }
  });
});

describe("the shim", () => {
  it("runs the launcher with every argument", () => {
    const launcher = fakeLauncher(join(dir, "My App's", "markbase"));
    const shim = join(dir, "shim");
    writeFileSync(shim, appCliShim(launcher));
    chmodSync(shim, 0o755);
    const run = spawnSync(shim, ["write-audit", "--agent", "claude"], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("ran write-audit --agent claude\n");
  });

  it("exits 0 and prints nothing when the app is gone", () => {
    const shim = join(dir, "shim");
    writeFileSync(shim, appCliShim(join(dir, "gone", "markbase")));
    chmodSync(shim, 0o755);
    const run = spawnSync(shim, ["write-audit", "--agent", "claude"], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });
});

describe("appCliShimTarget", () => {
  it("reads back the launcher, quotes and all", () => {
    const shim = join(dir, "shim");
    writeFileSync(shim, appCliShim("/Applications/It's Markbase.app/Contents/Resources/cli/markbase"));
    expect(appCliShimTarget(shim)).toBe("/Applications/It's Markbase.app/Contents/Resources/cli/markbase");
  });

  it("is null for a file that is not a shim, and for no file", () => {
    const other = join(dir, "other");
    writeFileSync(other, "#!/bin/sh\necho hi\n");
    expect(appCliShimTarget(other)).toBeNull();
    expect(appCliShimTarget(join(dir, "missing"))).toBeNull();
  });
});

describe("isEphemeralAppPath", () => {
  it("is a DMG mount or a translocated copy", () => {
    expect(isEphemeralAppPath("/Volumes/Markbase/Markbase.app/Contents/Resources/cli/markbase")).toBe(true);
    expect(isEphemeralAppPath("/private/var/folders/x/T/AppTranslocation/ABC/d/Markbase.app/Contents/Resources/cli/markbase")).toBe(true);
    expect(isEphemeralAppPath("/Applications/Markbase.app/Contents/Resources/cli/markbase")).toBe(false);
  });
});

describe("ensureAppCliShim", () => {
  const installed = () => fakeLauncher(join(dir, "Applications", "Markbase.app", "cli", "markbase"));

  it("writes an executable shim the first time, and nothing the second", () => {
    const launcher = installed();
    const shim = join(dir, "home", "bin", "markbase");
    expect(ensureAppCliShim(launcher, shim)).toEqual({ path: shim, target: launcher, changed: true });
    expect(statSync(shim).mode & 0o111).not.toBe(0);
    expect(ensureAppCliShim(launcher, shim)).toEqual({ path: shim, target: launcher, changed: false });
  });

  it("follows the app to where it was moved", () => {
    const shim = join(dir, "shim");
    ensureAppCliShim(installed(), shim);
    const moved = fakeLauncher(join(dir, "Elsewhere", "Markbase.app", "cli", "markbase"));
    expect(ensureAppCliShim(moved, shim).changed).toBe(true);
    expect(appCliShimTarget(shim)).toBe(moved);
  });

  it("keeps an installed app's shim while a DMG copy runs", () => {
    const shim = join(dir, "shim");
    const launcher = installed();
    ensureAppCliShim(launcher, shim);
    const before = readFileSync(shim, "utf8");
    const fromDmg = "/Volumes/Markbase/Markbase.app/Contents/Resources/cli/markbase";
    expect(ensureAppCliShim(fromDmg, shim)).toEqual({ path: shim, target: launcher, changed: false });
    expect(readFileSync(shim, "utf8")).toBe(before);
  });

  it("points at a DMG copy when there is nothing better", () => {
    const shim = join(dir, "shim");
    const fromDmg = "/Volumes/Markbase/Markbase.app/Contents/Resources/cli/markbase";
    expect(ensureAppCliShim(fromDmg, shim).changed).toBe(true);
    ensureAppCliShim(join(dir, "deleted", "markbase"), shim);
    // The app the shim named was deleted: the DMG copy is better than nothing.
    expect(ensureAppCliShim(fromDmg, shim)).toEqual({ path: shim, target: fromDmg, changed: true });
    // And one translocated copy does not keep another's shim.
    const translocated = "/private/var/folders/x/AppTranslocation/1/d/Markbase.app/Contents/Resources/cli/markbase";
    expect(ensureAppCliShim(translocated, shim).target).toBe(translocated);
  });
});

describe("the package's entry", () => {
  it("exports the shim helpers beside the hook installer", async () => {
    const local = await import("../src/index");
    expect(local.ensureAppCliShim).toBe(ensureAppCliShim);
    expect(typeof local.installAuditHooks).toBe("function");
  });
});
