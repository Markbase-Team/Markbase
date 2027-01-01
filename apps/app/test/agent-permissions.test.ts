import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AgentPermissions, type KeptPermissions } from "../src/agent-permissions";

const apps = mkdtempSync(join(tmpdir(), "agents-"));
afterEach(() => rmSync(join(apps, "Claude in Markbase.app"), { recursive: true, force: true }));

function make(platform: NodeJS.Platform = "darwin") {
  let kept: KeptPermissions | undefined;
  const log = vi.fn();
  const permissions = new AgentPermissions({
    load: () => kept,
    save: (k) => (kept = k),
    vaults: () => ["/Users/ada/Markbase/Notes"],
    settingsPath: () => "/Users/ada/Library/Application Support/Markbase/settings.json",
    home: () => "/Users/ada",
    apps: () => apps,
    log,
    platform,
  });
  return { permissions, log, kept: () => kept };
}

it("has everything off until it is turned on, for that agent alone", () => {
  const { permissions, kept } = make();
  expect([...permissions.of("claude")]).toEqual([]);
  expect(permissions.set("claude", "desktop", true)).toBe(true);
  expect(permissions.set("claude", "desktop", true)).toBe(false);
  expect(kept()).toEqual({ claude: ["desktop"] });
  expect([...permissions.of("codex")]).toEqual([]);
  permissions.set("claude", "desktop", false);
  expect(kept()).toEqual({ claude: [] });
  expect(() => permissions.set("claude", "everything", true)).toThrow();
});

it("starts an agent through its own app, held to its permissions, with the vaults open and Markbase's settings closed", () => {
  const own = join(apps, "Claude in Markbase.app/Contents/MacOS");
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, "agent"), "");
  const { command, args } = make().permissions.fence("claude", "/Users/ada/Repo/app")!("/bin/claude", ["-p", "hi"]);
  expect(command).toBe(join(own, "agent"));
  expect(args.slice(0, 2)).toEqual(["/usr/bin/sandbox-exec", "-p"]);
  expect(args.slice(3)).toEqual(["/bin/claude", "-p", "hi"]);
  expect(args[2]).toContain('(allow file-read-data file-write* (subpath "/Users/ada/Markbase/Notes") (subpath "/Users/ada/Repo/app"))');
  expect(args[2]).toContain('(deny file-read-data file-write* (subpath "/Users/ada/Library/Application Support/Markbase"))');
});

it("still holds an agent whose app is missing, and says so", () => {
  const { permissions, log } = make();
  expect(permissions.fence("claude", "/v")!("/bin/claude", []).command).toBe("/usr/bin/sandbox-exec");
  expect(log).toHaveBeenCalledWith(expect.stringContaining("missing"));
});

it("holds nothing where there is no macOS to do it", () => expect(make("linux").permissions.fence("claude", "/v")).toBeUndefined());
