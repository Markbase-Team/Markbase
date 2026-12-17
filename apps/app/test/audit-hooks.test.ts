import { describe, it, expect, vi } from "vitest";
import type { AuditHookOptions, AuditHookResult } from "@markbase/local";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUDIT_HOOKS_ENV, auditHooksOff, bundledCliPath, ensureAuditHooks } from "../src/audit-hooks";

// The app adds the audit hooks at launch. These pin when it does not (the
// switch, a signed-out machine) and what reaches the vault log: one line per
// agent that gained hooks, one per agent whose file was left alone, nothing
// for an agent that already had them.

const result = (
  name: string,
  status: AuditHookResult["status"],
  detail = ""
): AuditHookResult => ({
  target: "claude-code",
  name,
  path: `/home/me/${name}`,
  status,
  added: status === "installed" ? 3 : 0,
  rewritten: 0,
  detail,
});

describe("auditHooksOff", () => {
  it("is off only when the variable says so", () => {
    expect(auditHooksOff({})).toBe(false);
    expect(auditHooksOff({ [AUDIT_HOOKS_ENV]: "on" })).toBe(false);
    expect(auditHooksOff({ [AUDIT_HOOKS_ENV]: "off" })).toBe(true);
  });
});

describe("ensureAuditHooks", () => {
  it("logs one line per agent that gained hooks or was left alone, none for an unchanged one", () => {
    const log = vi.fn();
    const install = vi.fn(() => [
      result("Claude Code", "installed"),
      result("Codex", "unchanged"),
      result("Cursor", "skipped", "/home/me/Cursor is read-only"),
    ]);
    ensureAuditHooks({ log, signedIn: true, env: {}, install });
    expect(install).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.map((c) => c[0])).toEqual([
      "audit hooks added for Claude Code (/home/me/Claude Code): its edits in a vault are now attributed to it",
      "audit hooks not added for Cursor: /home/me/Cursor is read-only",
    ]);
  });

  it("logs Codex's approval step when it adds Codex's hooks, not on every launch", () => {
    const codex = (status: AuditHookResult["status"]): AuditHookResult => ({ ...result("Codex", status), target: "codex" });
    const added = vi.fn();
    ensureAuditHooks({ log: added, signedIn: true, env: {}, install: () => [codex("installed")] });
    expect(added.mock.calls.map((c) => c[0])).toContainEqual(expect.stringContaining("Review hooks"));
    const again = vi.fn();
    ensureAuditHooks({ log: again, signedIn: true, env: {}, install: () => [codex("unchanged")] });
    expect(again).not.toHaveBeenCalled();
  });

  it("does nothing on a signed-out machine", () => {
    const log = vi.fn();
    const install = vi.fn(() => []);
    ensureAuditHooks({ log, signedIn: false, env: {}, install });
    expect(install).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("is switched off by the environment, and says so once", () => {
    const log = vi.fn();
    const install = vi.fn(() => []);
    ensureAuditHooks({ log, signedIn: true, env: { [AUDIT_HOOKS_ENV]: "off" }, install });
    expect(install).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain(`${AUDIT_HOOKS_ENV}=off`);
  });

  it("survives an installer that throws, with a line in the log", () => {
    const log = vi.fn();
    const install = vi.fn(() => {
      throw new Error("disk on fire");
    });
    expect(ensureAuditHooks({ log, signedIn: true, env: {}, install })).toEqual([]);
    expect(log.mock.calls[0][0]).toContain("disk on fire");
  });

  it("with a bundled CLI, points the shim at it and has the hooks call the shim, taking over every markbase hook", () => {
    const log = vi.fn();
    const install = vi.fn((): AuditHookResult[] => [{ ...result("Claude Code", "installed"), added: 0, rewritten: 4 }]);
    const shim = vi.fn((launcher: string) => ({ path: "/home/me/My Config/bin/markbase", target: launcher, changed: true }));
    const env = {};
    ensureAuditHooks({ log, signedIn: true, env, install, bundledCli: "/Applications/Markbase.app/Contents/Resources/cli/markbase", shim });
    expect(shim).toHaveBeenCalledWith("/Applications/Markbase.app/Contents/Resources/cli/markbase");
    expect(install).toHaveBeenCalledWith({ bin: "'/home/me/My Config/bin/markbase'", sessionContext: true, reclaim: "all", env });
    expect(log.mock.calls.map((c) => c[0])).toEqual([
      "markbase command for the agents' hooks: /home/me/My Config/bin/markbase runs /Applications/Markbase.app/Contents/Resources/cli/markbase",
      "audit hooks for Claude Code (/home/me/Claude Code) now run the markbase that comes with this app",
    ]);
  });

  it("without a bundled CLI, has the hooks call the markbase on the PATH, as before", () => {
    const install = vi.fn((_opts: AuditHookOptions): AuditHookResult[] => []);
    const env = { PATH: "/x" };
    ensureAuditHooks({ log: vi.fn(), signedIn: true, env, install, bundledCli: null, pathBin: () => "markbase" });
    expect(install).toHaveBeenCalledWith({ bin: "markbase", env });
    // The real lookup: a CLI on the PATH, else npx.
    ensureAuditHooks({ log: vi.fn(), signedIn: true, env: {}, install });
    expect(["markbase", "npx -y @markbase/cli"]).toContain(install.mock.calls[1][0].bin);
  });

  it("logs nothing for a shim already in place", () => {
    const log = vi.fn();
    const shim = vi.fn((launcher: string) => ({ path: "/s", target: launcher, changed: false }));
    ensureAuditHooks({ log, signedIn: true, env: {}, install: () => [], bundledCli: "/a/markbase", shim });
    expect(log).not.toHaveBeenCalled();
  });

  it("writes the real shim in Markbase's folder when not given one", () => {
    const home = mkdtempSync(join(tmpdir(), "app-shim-"));
    const before = process.env.MARKBASE_HOME;
    process.env.MARKBASE_HOME = home;
    try {
      const install = vi.fn((_opts: AuditHookOptions): AuditHookResult[] => []);
      ensureAuditHooks({ log: vi.fn(), signedIn: true, env: {}, install, bundledCli: "/a/markbase" });
      expect(readFileSync(join(home, "bin", "markbase"), "utf8")).toContain("cli='/a/markbase'");
      expect(install.mock.calls[0][0]).toMatchObject({ bin: join(home, "bin", "markbase") });
    } finally {
      if (before === undefined) delete process.env.MARKBASE_HOME;
      else process.env.MARKBASE_HOME = before;
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("bundledCliPath", () => {
  it("is the launcher in a packaged app's resources, when it is there", () => {
    expect(bundledCliPath("/A/Markbase.app/Contents/Resources", true, () => true)).toBe("/A/Markbase.app/Contents/Resources/cli/markbase");
    expect(bundledCliPath("/A/Markbase.app/Contents/Resources", true, () => false)).toBeNull();
    expect(bundledCliPath("/A/Markbase.app/Contents/Resources", false, () => true)).toBeNull();
    expect(bundledCliPath("/nowhere", true)).toBeNull();
  });
});
