import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS, reachNote, readPermissions, refusedIn, type Permission } from "../src/core/permissions";
import { fenceFor, fenceRules } from "../src/runtime/fence";

const HOME = "/Users/ada";
const set = (...on: Permission[]) => new Set(on);

describe("what a step was refused", () => {
  it.each([
    ["find: /Users/ada/Desktop: Operation not permitted", ["desktop"]],
    ["ls: /Users/ada/Documents/Taxes 2026: Operation not permitted", ["documents"]],
    ["EPERM: operation not permitted, open '/Users/ada/Repo/app/main.ts'", ["home"]],
    ["PermissionError: [Errno 1] Operation not permitted: '/Users/ada/Library/Mail'", ["appData"]],
    ["cat: /Users/ada/.ssh/id_ed25519: Operation not permitted", ["secrets"]],
    ["cat: /Users/ada/.npmrc: Operation not permitted", ["secrets"]],
    ["ls: /Volumes/Team: Operation not permitted", ["drives"]],
    ["execution error: Not authorized to send Apple events to Finder. (-1743)", ["control"]],
    ["33:37: execution error: Finder got an error: Application isn't running. (-600)", ["control"]],
    ["_LSOpenURLsWithCompletionHandler() failed with error -54 for the file /v.", ["control"]],
    ["/bin/sh: /bin/launchctl: Operation not permitted", ["control"]],
    // A folder whose name only begins the same.
    ["ls: /Users/ada/Desktop-old: Operation not permitted", ["home"]],
    ["ls: /etc/sudoers: Operation not permitted", []],
    ["ls: /Users/ada/Desktop: No such file or directory", []],
  ])("%s", (said, found) => expect(refusedIn(said, set(), HOME)).toEqual(found));

  it("is changing a file, where it may look", () => {
    const said = "touch: /Users/ada/Desktop/a: Operation not permitted";
    expect(refusedIn(said, set("desktop"), HOME)).toEqual(["edit"]);
    expect(refusedIn(said, set("desktop", "edit"), HOME)).toEqual([]);
  });
});

it("keeps only the permissions it knows, and none when nothing was kept", () => {
  expect([...readPermissions(["desktop", "everything", 4])]).toEqual(["desktop"]);
  expect([...readPermissions(undefined)]).toEqual([]);
});

it("tells an agent what is off, and nothing when all is on", () => {
  expect(reachNote(set("desktop"))).toContain("Documents");
  expect(reachNote(set("desktop"))).not.toContain("this Mac: Desktop");
  expect(reachNote(new Set(PERMISSIONS))).toBe("");
});

it("does not take the home folder, or one it is in, as a place to work", () => {
  const rules = fenceRules(set(), { home: HOME, workspaces: [HOME, "/Users", "/", `${HOME}/Markbase/Notes`] });
  expect(rules).toContain(`(allow file-read-data file-write* (subpath "${HOME}/Markbase/Notes"))`);
});

it("keeps a quote in a folder's name inside the name", () => {
  expect(fenceRules(set(), { home: HOME, workspaces: ['/v/a") (subpath "/'] })).toContain(String.raw`(subpath "/v/a\") (subpath \"/")`);
});

// The fence itself, which only a Mac has.
describe.runIf(process.platform === "darwin")("on a Mac", () => {
  let home = "";
  const TOKENS = [".npmrc", ".cargo/credentials.toml", ".config/gh/hosts.yml", ".cache/huggingface/token"];
  const at = (path: string) => join(home, path);
  const run = (on: ReadonlySet<Permission>, script: string) => {
    const { command, args } = fenceFor(on, { home, workspaces: [at("Documents/Vault")], never: [at("Library/App")] })("/bin/sh", ["-c", script]);
    const { status, stdout, stderr } = spawnSync(command, args, { encoding: "utf8", cwd: at("Documents/Vault") });
    return { ok: status === 0, said: stdout + stderr };
  };

  beforeAll(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), "fence-")));
    for (const dir of ["Desktop", "Documents/Vault", "Repo", ".ssh", ".claude", ".cargo", ".config/gh", ".cache/huggingface", "Library/App", "Library/Mail"]) {
      mkdirSync(at(dir), { recursive: true });
      writeFileSync(at(`${dir}/a.txt`), dir);
    }
    for (const file of TOKENS) writeFileSync(at(file), "token");
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it("opens the vault, though the folder it is in is off", () => {
    expect(run(set(), `cat a.txt && echo new > b.txt && cat b.txt`)).toEqual({ ok: true, said: "Documents/Vaultnew\n" });
  });

  it.each([["Desktop", "desktop"], ["Documents", "documents"], ["Repo", "home"], [".ssh", "secrets"], ["Library/Mail", "appData"]] as const)("%s is as its switch is", (dir, permission) => {
    const file = at(dir === "Documents" ? "Documents" : `${dir}/a.txt`);
    const look = dir === "Documents" ? `ls "${file}"` : `cat "${file}"`;
    const off = run(set(), look);
    expect(off.ok).toBe(false);
    expect(refusedIn(off.said, set(), home)).toEqual([permission]);
    expect(run(set(permission), look).ok).toBe(true);
  });

  it("keeps the tokens among a tool's settings closed, and the settings open", () => {
    for (const file of TOKENS) {
      for (const on of [set(), set("home")]) {
        const { ok, said } = run(on, `cat "${at(file)}"`);
        expect([file, ok, refusedIn(said, on, home)]).toEqual([file, false, ["secrets"]]);
      }
      expect(run(set("secrets"), `cat "${at(file)}"`).ok).toBe(true);
    }
    expect(run(set(), `cat "${at(".cargo/a.txt")}" && echo x > "${at(".cache/huggingface/model")}"`).ok).toBe(true);
  });

  it("lets a tool that stops at a file it cannot read go on without it", () => {
    // Asked as Yarn does, through access(); a shell's test -e asks another way.
    const there = (on: ReadonlySet<Permission>) => {
      const { command, args } = fenceFor(on, { home, workspaces: [at("Documents/Vault")] })(process.execPath, ["-p", `require("fs").existsSync(${JSON.stringify(at(".npmrc"))})`]);
      return spawnSync(command, args, { encoding: "utf8", cwd: at("Documents/Vault") }).stdout.trim();
    };
    expect(there(set())).toBe("false");
    expect(there(set("secrets"))).toBe("true");
  });

  it("changes files elsewhere only with both switches on", () => {
    const write = `echo changed > "${at("Desktop/a.txt")}"`;
    expect(run(set("desktop"), write).ok).toBe(false);
    expect(run(set("edit"), write).ok).toBe(false);
    expect(readFileSync(at("Desktop/a.txt"), "utf8")).toBe("Desktop");
    expect(run(set("desktop", "edit"), write).ok).toBe(true);
  });

  it("never opens Markbase's own settings, or changes what runs outside the fence", () => {
    const all = new Set(PERMISSIONS);
    expect(run(all, `cat "${at("Library/App/a.txt")}"`).ok).toBe(false);
    expect(run(all, `echo x > "${at(".claude/settings.json")}"`).ok).toBe(false);
  });

  it("holds the commands a command starts, and a copy of a program", () => {
    expect(run(set(), `/bin/sh -c '/bin/cat "${at("Desktop/a.txt")}"'`).ok).toBe(false);
    expect(run(set(), `ln -s "${at("Desktop")}" way-round; cat way-round/a.txt`).ok).toBe(false);
    expect(run(set(), `launchctl submit -l x -- /bin/ls`).ok).toBe(false);
  });
});
