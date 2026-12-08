import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NOTE_MIN_CHARS,
  QUIET_MS,
  readLooseNotes,
  readOffer,
  readOrganizeState,
  recordLooseNotes,
  writeOffer,
  writeOrganizeState,
  type GitInfo,
  type OrganizeOffer,
} from "@markbase/local/vault";
import {
  dismissOffer,
  firstMoved,
  foldersOf,
  needsVault,
  organizeOffer,
  repairOrganizedLinks,
  vaultNameFor,
  waitingOffer,
  type OrganizeHost,
} from "../src/organize-popup";

// What the organize window's buttons do: Organize (a repo folder becomes a
// vault where it is, a loose note moves into the vault with a link left
// behind, a tracked repo-root file is left alone), Not now (twice in a row
// quiets the folder for a day); and the link repair the app runs on its
// reconcile pass.

let root: string;
let home: string;
let vault: string;
const NOTE = "# Note\n\n" + "x".repeat(NOTE_MIN_CHARS);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "markbase-organize-app-")));
  home = join(root, "mbhome");
  vault = join(root, "vault");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function file(path: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, NOTE);
  return path;
}

function offerOf(files: string[]): OrganizeOffer {
  for (const f of files) {
    recordLooseNotes(
      { agent: "claude", session: "s1", event: "PostToolUse", phase: "after", tool: "Write", reads: [], writes: [{ file: f, edits: null }], shell: null, cwd: root },
      { vaults: [], home }
    );
  }
  const offer = { agent: "claude", files, at: "2026-12-03T12:00:00.000Z" };
  writeOffer(offer, home);
  return offer;
}

function host(over: Partial<OrganizeHost> = {}, git?: GitInfo): OrganizeHost & { made: string[]; logs: string[] } {
  const made: string[] = [];
  const logs: string[] = [];
  return {
    made,
    logs,
    folderToVault: async (dir, name) => {
      made.push(`${name} @ ${dir}`);
      return { ok: true };
    },
    vaultDir: () => vault,
    log: (m) => logs.push(m),
    home,
    git: git ?? { root: () => null, tracked: () => false, excludeFile: () => null },
    ...over,
  };
}

describe("organizeOffer", () => {
  it("makes a vault of a tracked repo folder, moves and links a loose note, and leaves a tracked repo-root file", async () => {
    const repo = join(root, "repo");
    const spec = file(join(repo, "docs", "spec.md"));
    const plan = file(join(repo, "PLAN.md"));
    const scratch = file(join(root, "scratch", "ideas.md"));
    const git: GitInfo = { root: (f) => (f.startsWith(repo) ? repo : null), tracked: (f) => f === spec || f === plan, excludeFile: () => join(repo, "exclude") };
    const h = host({}, git);
    const result = await organizeOffer(offerOf([spec, plan, scratch]), h);

    expect(h.made).toEqual([`repo docs @ ${join(repo, "docs")}`]);
    // The vault's own files are kept out of the repo's git status.
    expect(readFileSync(join(repo, "exclude"), "utf8")).toContain("/docs/.markbase/");
    expect(result.errors).toEqual([]);
    expect(result.files).toEqual([
      { file: spec, kind: "vault", detail: "repo docs" },
      { file: plan, kind: "kept", detail: "Tracked by git in the repo's top folder, so left where it is." },
      { file: scratch, kind: "moved", detail: join(vault, "ideas.md") },
    ]);
    expect(lstatSync(scratch).isSymbolicLink()).toBe(true);
    expect(readOrganizeState(home).links).toEqual([{ link: scratch, target: join(vault, "ideas.md") }]);
    // The offer and its notes are done with.
    expect(readOffer(home)).toBeNull();
    expect(readLooseNotes(home)).toEqual([]);
    expect(h.logs).toEqual(["organize: 3 file(s) organized"]);
  });

  it("says what could not be done: a vault refused, no vault on this Mac, a move that failed", async () => {
    const repo = join(root, "repo");
    const spec = file(join(repo, "docs", "spec.md"));
    const loose = file(join(root, "loose.md"));
    const git: GitInfo = { root: (f) => (f === spec ? repo : null), tracked: (f) => f === spec, excludeFile: () => null };
    const refused = host({ folderToVault: async () => ({ ok: false, error: "no network" }), vaultDir: () => null }, git);
    const result = await organizeOffer(offerOf([spec, loose]), refused);
    expect(result.files).toEqual([]);
    expect(result.errors).toEqual([`${join(repo, "docs")}: no network`, `${loose}: no vault on this Mac to put it in`]);
    expect(refused.logs).toEqual(["organize: 0 file(s) organized, 2 not"]);

    // A vault folder that is a file cannot take a move.
    const other = file(join(root, "other.md"));
    writeFileSync(join(root, "not-a-folder"), "x");
    const broken = await organizeOffer(offerOf([other]), host({ vaultDir: () => join(root, "not-a-folder", "vault") }));
    expect(broken.errors[0]).toMatch(new RegExp(`^${other}: `));
  });
});

describe("needsVault", () => {
  it("is whether any file of the offer moves into a vault, rather than its folder becoming one", () => {
    const repo = join(root, "repo");
    const spec = file(join(repo, "docs", "spec.md"));
    const loose = file(join(root, "loose.md"));
    const git: GitInfo = { root: (f) => (f.startsWith(repo) ? repo : null), tracked: (f) => f === spec, excludeFile: () => null };
    expect(needsVault({ agent: "claude", files: [spec], at: "t" }, git)).toBe(false);
    expect(needsVault({ agent: "claude", files: [spec, loose], at: "t" }, git)).toBe(true);
    expect(needsVault({ agent: "claude", files: [], at: "t" }, git)).toBe(false);
  });

  it("asks real git by default", () => {
    expect(needsVault({ agent: "claude", files: [file(join(root, "plain.md"))], at: "t" })).toBe(true);
  });
});

describe("vaultNameFor", () => {
  it("names a repo folder after the repo and the folder, else after the folder", () => {
    expect(vaultNameFor("/r/markbase-team/docs/adr", { root: () => "/r/markbase-team", tracked: () => true, excludeFile: () => null })).toBe("markbase-team docs adr");
    expect(vaultNameFor("/r/notes", { root: () => null, tracked: () => false, excludeFile: () => null })).toBe("notes");
  });

  it("asks real git by default", () => {
    expect(vaultNameFor(join(root, "plain"))).toBe("plain");
  });
});

describe("closing the toast", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const notes = () => join(root, "notes");

  it("drops the offer, and a folder closed twice in a row is quiet for a day", () => {
    const a = file(join(notes(), "a.md"));
    const b = file(join(notes(), "b.md"));
    expect(foldersOf({ agent: "claude", files: [a, b], at: "t" })).toEqual([notes()]);

    dismissOffer(offerOf([a, b]), home, now);
    expect(waitingOffer(home)).toBeNull();
    expect(readOrganizeState(home)).toMatchObject({ quietFolders: {}, dismissedFolders: { [notes()]: 1 } });
    expect(readLooseNotes(home)).toEqual([]);

    dismissOffer(offerOf([a]), home, now);
    expect(readOrganizeState(home)).toMatchObject({ quietFolders: { [notes()]: new Date(now.getTime() + QUIET_MS).toISOString() }, dismissedFolders: {} });
  });

  it("starts the count over when an offer for the folder is organized", async () => {
    const a = file(join(notes(), "a.md"));
    dismissOffer(offerOf([a]), home, now);
    await organizeOffer(offerOf([file(join(notes(), "b.md"))]), host());
    expect(readOrganizeState(home).dismissedFolders).toEqual({});
    dismissOffer(offerOf([a]), home, now);
    expect(readOrganizeState(home)).toMatchObject({ quietFolders: {}, dismissedFolders: { [notes()]: 1 } });
  });

  it("keeps the links and the off switch across a close", () => {
    writeOrganizeState({ dismissedFolders: {}, quietFolders: {}, links: [{ link: "/l", target: "/t" }], off: false, targetVault: null }, home);
    dismissOffer(offerOf([file(join(notes(), "a.md"))]), home);
    expect(readOrganizeState(home)).toMatchObject({ links: [{ link: "/l", target: "/t" }], off: false, dismissedFolders: { [notes()]: 1 } });
  });

  it("works with the machine's own home when not told", () => {
    // Read only: nothing is written there.
    expect(waitingOffer()).toBeDefined();
  });
});

describe("repairOrganizedLinks", () => {
  it("does nothing with no links, or when every link is fine", async () => {
    const logs: string[] = [];
    expect(repairOrganizedLinks((m) => logs.push(m), home)).toBe(0);
    await organizeOffer(offerOf([file(join(root, "a.md"))]), host());
    expect(repairOrganizedLinks((m) => logs.push(m), home)).toBe(0);
    expect(logs).toEqual([]);
  });

  it("puts back a link a tool replaced, says so, and drops one that was deleted", async () => {
    const a = file(join(root, "a.md"));
    const b = file(join(root, "b.md"));
    await organizeOffer(offerOf([a, b]), host());
    unlinkSync(a);
    writeFileSync(a, "# Saved by renaming over the link");
    const later = new Date(Date.now() + 60_000);
    utimesSync(a, later, later);
    unlinkSync(b);
    const logs: string[] = [];
    expect(repairOrganizedLinks((m) => logs.push(m), home)).toBe(1);
    expect(lstatSync(a).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(vault, "a.md"), "utf8")).toBe("# Saved by renaming over the link");
    expect(readOrganizeState(home).links.map((l) => l.link)).toEqual([a]);
    expect(logs).toEqual([`organize: ${a} had become a plain file; its newer text is kept and the link is back`]);
  });
});

describe("firstMoved", () => {
  it("is the vault copy of a moved note, the note itself in a new vault, and nothing when all were kept", () => {
    expect(firstMoved({ files: [{ file: "/r/a.md", kind: "kept", detail: "tracked" }, { file: "/x/b.md", kind: "moved", detail: "/v/b.md" }], errors: [] })).toBe("/v/b.md");
    expect(firstMoved({ files: [{ file: "/r/docs/c.md", kind: "vault", detail: "r docs" }], errors: [] })).toBe("/r/docs/c.md");
    expect(firstMoved({ files: [{ file: "/r/a.md", kind: "kept", detail: "tracked" }], errors: [] })).toBeNull();
  });
});
