import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HookCall } from "../../src/vault/agent-hook";
import {
  NOTE_MIN_CHARS,
  QUIET_AFTER_DISMISSALS,
  QUIET_MS,
  SYSTEM_GIT,
  afterDismissal,
  afterOrganize,
  clearOffer,
  folderOf,
  forgetLooseNotes,
  hideVaultFilesFromGit,
  isLooseNotePath,
  moveAndLink,
  offerLooseNotes,
  organizeDir,
  planOrganize,
  readLooseNotes,
  readOffer,
  readOrganizeState,
  recordLooseNotes,
  repairLinks,
  targetVaultOf,
  writeOffer,
  writeOrganizeState,
  type GitInfo,
  type OrganizeState,
} from "../../src/vault/organize";
import type { MountedVault } from "../../src/vault/vault-registry";

// Organizing what agents write: which writes are loose notes, what is kept on
// record (never the text), when a write makes or extends the offer, how closing
// the toast quiets a folder, what "Organize" does to a file, and how a link a
// tool replaced is put back.

let root: string;
let home: string;
let vaultDir: string;
let vaults: MountedVault[];
const NOTE = "# Plan\n\n" + "x".repeat(NOTE_MIN_CHARS);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "markbase-organize-")));
  home = join(root, "mbhome");
  vaultDir = join(root, "vault");
  mkdirSync(vaultDir, { recursive: true });
  vaults = [{ vaultId: "v1", name: "First Vault", dir: vaultDir } as MountedVault];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, text = NOTE): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
}

function call(files: string[], over: Partial<HookCall> = {}): HookCall {
  return {
    agent: "claude",
    session: "s1",
    event: "PostToolUse",
    phase: "after",
    tool: "Write",
    reads: [],
    writes: files.map((file) => ({ file, edits: null })),
    shell: null,
    cwd: root,
    ...over,
  };
}

const fresh = (): OrganizeState => readOrganizeState(home);

describe("the vault package", () => {
  it("offers organizing from its index", async () => {
    const vault = await import("../../src/vault/index");
    expect(vault.planOrganize).toBe(planOrganize);
  });
});

describe("isLooseNotePath", () => {
  it("is a markdown file outside every vault", () => {
    expect(isLooseNotePath(join(root, "repo", "PLAN.md"), vaults)).toBe(true);
    expect(isLooseNotePath(join(root, "notes", "a.markdown"), vaults)).toBe(true);
  });

  it("is not a file in a vault, another kind of file, a README-style or agent instructions file", () => {
    expect(isLooseNotePath(join(vaultDir, "a.md"), vaults)).toBe(false);
    expect(isLooseNotePath(join(root, "a.ts"), vaults)).toBe(false);
    for (const name of ["README.md", "CHANGELOG.md", "CLAUDE.md", "AGENTS.md"]) {
      expect(isLooseNotePath(join(root, "repo", name), vaults)).toBe(false);
    }
  });

  it("is not in a hidden, dependency or build folder", () => {
    expect(isLooseNotePath(join(root, ".cache", "a.md"), vaults)).toBe(false);
    expect(isLooseNotePath(join(root, "node_modules", "x", "a.md"), vaults)).toBe(false);
    expect(isLooseNotePath(join(root, "dist", "a.md"), vaults)).toBe(false);
  });

  it("is not a link organizing left, which leads into a vault", () => {
    const target = write(join(vaultDir, "PLAN.md"));
    symlinkSync(target, join(root, "PLAN.md"));
    expect(isLooseNotePath(join(root, "PLAN.md"), vaults)).toBe(false);
  });
});

describe("recordLooseNotes", () => {
  it("notes the path, size, agent and session of a loose note, never its text", () => {
    const plan = write(join(root, "repo", "PLAN.md"));
    const noted = recordLooseNotes(call([plan]), { vaults, home, now: new Date("2026-12-03T10:00:00Z") });
    expect(noted).toEqual([{ path: plan, size: NOTE.length, agent: "claude", session: "s1", at: "2026-12-03T10:00:00.000Z" }]);
    expect(readFileSync(join(organizeDir(home), "notes.jsonl"), "utf8")).not.toContain("xxxx");
    expect(readLooseNotes(home)).toEqual(noted);
  });

  it("notes nothing before a write, for a short or missing file, or for a vault file", () => {
    const plan = write(join(root, "PLAN.md"));
    expect(recordLooseNotes(call([plan], { phase: "before" }), { vaults, home })).toEqual([]);
    const short = write(join(root, "short.md"), "# Hi");
    const inVault = write(join(vaultDir, "a.md"));
    const folder = join(root, "folder.md");
    mkdirSync(folder);
    expect(recordLooseNotes(call([short, inVault, join(root, "gone.md"), folder]), { vaults, home })).toEqual([]);
    expect(existsSync(join(organizeDir(home), "notes.jsonl"))).toBe(false);
  });

  it("uses the machine's vaults, home and clock when not told", () => {
    // Nothing on record: the call writes no loose note, so nothing is touched.
    expect(recordLooseNotes(call([]))).toEqual([]);
  });
});

describe("readLooseNotes and forgetLooseNotes", () => {
  it("skips a torn line, and reads nothing when there is no record", () => {
    expect(readLooseNotes(home)).toEqual([]);
    mkdirSync(organizeDir(home), { recursive: true });
    writeFileSync(
      join(organizeDir(home), "notes.jsonl"),
      `${JSON.stringify({ path: "/a.md", size: 1, agent: "codex", session: null, at: "t" })}\n{"path":\n${JSON.stringify({ size: 2 })}\n\n`
    );
    expect(readLooseNotes(home).map((n) => n.path)).toEqual(["/a.md"]);
  });

  it("forgets the notes of the files it is given", () => {
    const a = write(join(root, "a.md"));
    const b = write(join(root, "b.md"));
    recordLooseNotes(call([a, b]), { vaults, home });
    forgetLooseNotes([a], home);
    expect(readLooseNotes(home).map((n) => n.path)).toEqual([b]);
  });
});

describe("organize state", () => {
  it("is empty at first, and reads back what was written, ignoring what is malformed", () => {
    expect(fresh()).toEqual({ dismissedFolders: {}, quietFolders: {}, links: [], off: false, targetVault: null });
    writeOrganizeState({ ...fresh(), off: true, dismissedFolders: { "/x": 1 }, quietFolders: { "/y": "2026-12-04T12:00:00.000Z" }, targetVault: "v2" }, home);
    expect(fresh()).toEqual({ dismissedFolders: { "/x": 1 }, quietFolders: { "/y": "2026-12-04T12:00:00.000Z" }, links: [], off: true, targetVault: "v2" });
    writeFileSync(join(organizeDir(home), "state.json"), JSON.stringify({ links: 3, dismissedFolders: ["x"], quietFolders: "no", targetVault: 7 }));
    expect(fresh()).toEqual({ dismissedFolders: {}, quietFolders: {}, links: [], off: false, targetVault: null });
    // A value of the wrong kind in a folder map is left out; the rest is kept.
    writeFileSync(join(organizeDir(home), "state.json"), JSON.stringify({ dismissedFolders: { "/x": "two", "/y": 2 }, quietFolders: { "/z": 5 } }));
    expect(fresh()).toMatchObject({ dismissedFolders: { "/y": 2 }, quietFolders: {} });
  });

  it("drops what an earlier build kept: sessions offered, the last offer's time, folders muted for good", () => {
    mkdirSync(organizeDir(home), { recursive: true });
    writeFileSync(
      join(organizeDir(home), "state.json"),
      JSON.stringify({ offeredSessions: ["claude:s1"], lastOfferAt: "2026-12-03T12:00:00.000Z", mutedFolders: ["/x"], dismissedFolders: { "/x": 2 }, links: [], off: false })
    );
    expect(fresh()).toEqual({ dismissedFolders: { "/x": 2 }, quietFolders: {}, links: [], off: false, targetVault: null });
  });
});

describe("targetVaultOf", () => {
  const v = (id: string): MountedVault => ({ vaultId: id, name: id, dir: join(root, id) } as MountedVault);

  it("is the vault the person picked while it is still mounted here, else the first, else none", () => {
    expect(targetVaultOf([v("v1"), v("v2")], { ...fresh(), targetVault: "v2" })).toEqual(v("v2"));
    expect(targetVaultOf([v("v1"), v("v2")], fresh())).toEqual(v("v1"));
    // The pick is kept but not found: a vault unmounted since, or another account's.
    expect(targetVaultOf([v("v1")], { ...fresh(), targetVault: "v2" })).toEqual(v("v1"));
    expect(targetVaultOf([], { ...fresh(), targetVault: "v2" })).toBeNull();
  });
});

describe("offerLooseNotes", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const later = new Date(now.getTime() + 2_000);

  it("offers the loose notes on record that are still there and still loose, once each, right after the write", () => {
    const a = write(join(root, "repo", "a.md"));
    const b = write(join(root, "repo", "b.md"));
    const inVault = join(vaultDir, "c.md");
    recordLooseNotes(call([a, a, b]), { vaults, home });
    recordLooseNotes(call([write(join(root, "other.md"))], { agent: "codex", session: null }), { vaults, home });
    unlinkSync(b);
    // A note that has since been moved into a vault (a link left behind) is no longer loose.
    recordLooseNotes(call([write(inVault)]), { vaults: [], home });
    const offer = offerLooseNotes({ vaults, home, now });
    expect(offer).toEqual({ agent: "codex", files: [a, join(root, "other.md")], at: now.toISOString() });
    expect(readOffer(home)).toEqual(offer);
  });

  it("folds a later write into the offer still waiting, and leaves it alone when nothing new was written", () => {
    const a = write(join(root, "repo", "a.md"));
    recordLooseNotes(call([a]), { vaults, home });
    const first = offerLooseNotes({ vaults, home, now });
    // The same file written again: the offer, and its time, stay.
    recordLooseNotes(call([a]), { vaults, home, now: later });
    expect(offerLooseNotes({ vaults, home, now: later })).toEqual(first);
    const b = write(join(root, "notes", "b.md"));
    recordLooseNotes(call([b], { agent: "cursor" }), { vaults, home, now: later });
    expect(offerLooseNotes({ vaults, home, now: later })).toEqual({ agent: "cursor", files: [a, b], at: later.toISOString() });
  });

  it("offers nothing with no notes, when the person turned the offers off, or for a folder that is quiet", () => {
    expect(offerLooseNotes({ vaults, home, now })).toBeNull();
    const a = write(join(root, "repo", "a.md"));
    recordLooseNotes(call([a]), { vaults, home });
    writeOrganizeState({ ...fresh(), off: true }, home);
    expect(offerLooseNotes({ vaults, home, now })).toBeNull();
    const until = new Date(now.getTime() + 60_000).toISOString();
    writeOrganizeState({ ...fresh(), off: false, quietFolders: { [join(root, "repo")]: until } }, home);
    expect(offerLooseNotes({ vaults, home, now })).toBeNull();
    expect(readOffer(home)).toBeNull();
    // Once the quiet time has passed, or for a folder that only shares a prefix, the offer comes.
    expect(offerLooseNotes({ vaults, home, now: new Date(now.getTime() + 60_000) })?.files).toEqual([a]);
    clearOffer(home);
    writeOrganizeState({ ...fresh(), quietFolders: { [join(root, "rep")]: until } }, home);
    expect(offerLooseNotes({ vaults, home, now })?.files).toEqual([a]);
  });

  it("uses the machine's vaults, home and clock when not told", () => {
    // Nothing on record there for this test: no offer, nothing written.
    expect(offerLooseNotes()).toBeNull();
  });
});

describe("afterDismissal and afterOrganize", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const repo = () => join(root, "repo");

  it("counts a close per folder, and the second in a row quiets the folder for a day", () => {
    expect(QUIET_AFTER_DISMISSALS).toBe(2);
    expect(QUIET_MS).toBe(24 * 60 * 60 * 1000);
    expect(folderOf(join(root, "repo", "a.md"))).toBe(repo());
    const once = afterDismissal(fresh(), [repo(), join(root, "notes")], now);
    expect(once).toEqual({ ...fresh(), dismissedFolders: { [repo()]: 1, [join(root, "notes")]: 1 } });
    const twice = afterDismissal(once, [repo()], now);
    expect(twice.dismissedFolders).toEqual({ [join(root, "notes")]: 1 });
    expect(twice.quietFolders).toEqual({ [repo()]: new Date(now.getTime() + QUIET_MS).toISOString() });
  });

  it("drops a quiet time that has passed, and organizing starts the count over", () => {
    const passed = new Date(now.getTime() - 1).toISOString();
    const ahead = new Date(now.getTime() + 1).toISOString();
    const state: OrganizeState = { ...fresh(), dismissedFolders: { [repo()]: 1, "/other": 1 }, quietFolders: { "/old": passed, "/new": ahead } };
    expect(afterDismissal(state, [], now).quietFolders).toEqual({ "/new": ahead });
    expect(afterOrganize(state, [repo()])).toEqual({ ...state, dismissedFolders: { "/other": 1 } });
  });
});

describe("the offer file", () => {
  it("is written, read and cleared; a missing or malformed one is no offer", () => {
    expect(readOffer(home)).toBeNull();
    writeOffer({ agent: "codex", files: ["/a.md"], at: "t" }, home);
    expect(readOffer(home)).toEqual({ agent: "codex", files: ["/a.md"], at: "t" });
    clearOffer(home);
    expect(readOffer(home)).toBeNull();
    clearOffer(home);
    writeFileSync(join(organizeDir(home), "offer.json"), JSON.stringify({ files: "no" }));
    expect(readOffer(home)).toBeNull();
  });
});

describe("planOrganize", () => {
  const git = (tracked: string[], root: string | null): GitInfo => ({
    root: () => root,
    tracked: (f) => tracked.includes(f),
    excludeFile: () => null,
  });

  it("makes vaults of tracked folders, leaves tracked repo-root files, and moves the rest", () => {
    const repo = join(root, "repo");
    const spec = join(repo, "docs", "spec.md");
    const adr = join(repo, "docs", "adr.md");
    const plan = join(repo, "PLAN.md");
    const scratch = join(repo, "scratch.md");
    const steps = planOrganize([spec, plan, scratch, adr], git([spec, adr, plan], repo));
    expect(steps).toEqual([
      { kind: "folder", dir: join(repo, "docs"), files: [spec, adr] },
      { kind: "skip", file: plan, why: "tracked-in-repo-root" },
      { kind: "move", file: scratch },
    ]);
  });

  it("moves files outside any repo", () => {
    expect(planOrganize([join(root, "a.md")], git([], null))).toEqual([{ kind: "move", file: join(root, "a.md") }]);
  });

  it("asks real git by default", () => {
    const repo = join(root, "real");
    mkdirSync(join(repo, "docs"), { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: repo });
    const tracked = write(join(repo, "docs", "spec.md"));
    const loose = write(join(repo, "PLAN.md"));
    spawnSync("git", ["add", "docs/spec.md"], { cwd: repo });
    expect(SYSTEM_GIT.root(tracked)).toBe(repo);
    expect(SYSTEM_GIT.tracked(tracked)).toBe(true);
    expect(SYSTEM_GIT.tracked(loose)).toBe(false);
    expect(SYSTEM_GIT.root(join(root, "a.md"))).toBeNull();
    expect(planOrganize([tracked, loose]).map((s) => s.kind)).toEqual(["folder", "move"]);
  });

  it("sees a repo reached through a symlink (macOS's /tmp, /var) as git does", () => {
    const repo = join(root, "real");
    mkdirSync(join(repo, "docs"), { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: repo });
    write(join(repo, "docs", "spec.md"));
    write(join(repo, "README.md"));
    spawnSync("git", ["add", "."], { cwd: repo });
    const via = join(root, "via");
    symlinkSync(repo, via);
    expect(planOrganize([join(via, "README.md"), join(via, "docs", "spec.md")])).toEqual([
      { kind: "folder", dir: join(repo, "docs"), files: [join(repo, "docs", "spec.md")] },
      { kind: "skip", file: join(repo, "README.md"), why: "tracked-in-repo-root" },
    ]);
    expect(hideVaultFilesFromGit(join(via, "docs"))).toEqual(["/docs/.markbase/", "/docs/.markbaseignore"]);
  });
});

describe("hideVaultFilesFromGit", () => {
  it("adds the vault's own files to the repo's local ignores, once, so git shows no change", () => {
    const repo = join(root, "repo");
    mkdirSync(join(repo, "docs"), { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: repo });
    writeFileSync(join(repo, ".git", "info", "exclude"), "# mine\n*.log");
    expect(hideVaultFilesFromGit(join(repo, "docs"))).toEqual(["/docs/.markbase/", "/docs/.markbaseignore"]);
    expect(hideVaultFilesFromGit(join(repo, "docs"))).toEqual([]);
    expect(readFileSync(join(repo, ".git", "info", "exclude"), "utf8")).toBe(
      "# mine\n*.log\n# Markbase vault files\n/docs/.markbase/\n/docs/.markbaseignore\n"
    );
    mkdirSync(join(repo, "docs", ".markbase"));
    writeFileSync(join(repo, "docs", ".markbase", "index.json"), "{}");
    writeFileSync(join(repo, "docs", ".markbaseignore"), "");
    expect(spawnSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }).stdout).toBe("");
  });

  it("writes a fresh exclude file, names a vault at the repo's top by its files alone, and skips a folder outside git", () => {
    const exclude = join(root, "ex", "exclude");
    const fake: GitInfo = { root: () => root, tracked: () => true, excludeFile: () => exclude };
    expect(hideVaultFilesFromGit(root, fake)).toEqual(["/.markbase/", "/.markbaseignore"]);
    expect(readFileSync(exclude, "utf8")).toBe("# Markbase vault files\n/.markbase/\n/.markbaseignore\n");
    expect(hideVaultFilesFromGit(join(root, "plain"), { ...fake, root: () => null })).toEqual([]);
    expect(hideVaultFilesFromGit(root, { ...fake, excludeFile: () => null })).toEqual([]);
    expect(SYSTEM_GIT.excludeFile(join(root, "not-a-repo"))).toBeNull();
  });
});

describe("moveAndLink", () => {
  it("moves the file into the vault and leaves a link at its path that leads there", () => {
    const plan = write(join(root, "repo", "PLAN.md"));
    const { link, target } = moveAndLink(plan, vaultDir);
    expect(link).toBe(plan);
    expect(target).toBe(join(vaultDir, "PLAN.md"));
    expect(lstatSync(plan).isSymbolicLink()).toBe(true);
    expect(readFileSync(plan, "utf8")).toBe(NOTE);
    // A write at the old path lands in the vault file.
    writeFileSync(plan, "# Plan v2");
    expect(readFileSync(target, "utf8")).toBe("# Plan v2");
  });

  it("takes a free name when the vault has one already", () => {
    write(join(vaultDir, "PLAN.md"), "older");
    write(join(vaultDir, "PLAN 2.md"), "older");
    const { target } = moveAndLink(write(join(root, "PLAN.md")), vaultDir);
    expect(target).toBe(join(vaultDir, "PLAN 3.md"));
  });

  it("copies and removes when the move crosses volumes", () => {
    const plan = write(join(root, "PLAN.md"));
    const { target } = moveAndLink(plan, vaultDir, () => {
      throw new Error("EXDEV");
    });
    expect(readFileSync(target, "utf8")).toBe(NOTE);
    expect(readlinkSync(plan)).toBe(target);
  });
});

describe("repairLinks", () => {
  function linked(name: string) {
    return moveAndLink(write(join(root, name)), vaultDir);
  }

  it("keeps a link that still leads to its file", () => {
    const l = linked("a.md");
    expect(repairLinks([l])).toEqual({ kept: [l], repaired: [], dropped: [] });
  });

  it("puts back a link a tool replaced with a newer plain file, keeping the newer text", () => {
    const l = linked("a.md");
    unlinkSync(l.link);
    writeFileSync(l.link, "# Saved by an editor that renames");
    const later = new Date(Date.now() + 60_000);
    utimesSync(l.link, later, later);
    expect(repairLinks([l])).toEqual({ kept: [l], repaired: [l], dropped: [] });
    expect(lstatSync(l.link).isSymbolicLink()).toBe(true);
    expect(readFileSync(l.target, "utf8")).toBe("# Saved by an editor that renames");
  });

  it("keeps the vault's text when it changed after the plain file", () => {
    const l = linked("a.md");
    unlinkSync(l.link);
    writeFileSync(l.link, "# Older");
    const earlier = new Date(Date.now() - 60_000);
    utimesSync(l.link, earlier, earlier);
    writeFileSync(l.target, "# Newer, from the cloud");
    repairLinks([l]);
    expect(readFileSync(l.link, "utf8")).toBe("# Newer, from the cloud");
  });

  it("drops a link that was deleted, points somewhere else, or whose file is gone", () => {
    const deleted = linked("a.md");
    unlinkSync(deleted.link);
    const elsewhere = linked("b.md");
    unlinkSync(elsewhere.link);
    symlinkSync(write(join(root, "other.md")), elsewhere.link);
    const orphan = linked("c.md");
    unlinkSync(orphan.link);
    writeFileSync(orphan.link, "plain");
    unlinkSync(orphan.target);
    expect(repairLinks([deleted, elsewhere, orphan])).toEqual({ kept: [], repaired: [], dropped: [deleted, elsewhere, orphan] });
  });
});
