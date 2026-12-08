import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTE_MIN_CHARS, readOffer, readOrganizeState, writeOffer, type MountedVault } from "@markbase/local/vault";
import {
  OFFER_POLL_MS,
  OFFER_SETTLE_MS,
  ORGANIZE_WINDOW,
  registerOrganize,
  type OrganizeTarget,
  type OrganizeWindowDeps,
  type OrganizeWindowLike,
  type VaultChoice,
} from "../src/organize-window";

// The organize window in the app: it opens at the top center when an offer is
// waiting, its last write has settled and the app is signed in, never twice at
// once, without taking focus; and its buttons reach organize-popup.ts.
// Electron is faked.

let root: string;
let home: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "markbase-organize-win-")));
  home = join(root, "mbhome");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

class FakeWindow implements OrganizeWindowLike {
  shown = false;
  closed = false;
  loaded: string | null = null;
  private onReady: (() => void) | null = null;
  private onClosed: (() => void) | null = null;
  constructor(readonly bounds: { x: number; y: number; width: number; height: number }) {}
  once(_e: "ready-to-show", l: () => void) {
    this.onReady = l;
  }
  on(_e: "closed", l: () => void) {
    this.onClosed = l;
  }
  showInactive() {
    this.shown = true;
  }
  close() {
    this.closed = true;
    this.onClosed?.();
  }
  isDestroyed() {
    return this.closed;
  }
  async loadFile(path: string) {
    this.loaded = path;
    this.onReady?.();
  }
}

function setup(over: Partial<OrganizeWindowDeps> = {}) {
  const windows: FakeWindow[] = [];
  const handlers = new Map<string, () => unknown>();
  const ticks: (() => void)[] = [];
  let signedIn = true;
  const shownMain: number[] = [];
  const opened: string[] = [];
  const vaultDir = join(root, "vault");
  const deps: OrganizeWindowDeps = {
    createWindow: (b) => {
      const w = new FakeWindow(b);
      windows.push(w);
      return w;
    },
    workArea: () => ({ x: 0, y: 25, width: 1440, height: 875 }),
    pagePath: () => "/tmp/organize.html",
    handle: (c, l) => handlers.set(c, l),
    every: (ms, fn) => {
      expect(ms).toBe(OFFER_POLL_MS);
      ticks.push(fn);
    },
    signedIn: () => signedIn,
    showMainWindow: () => shownMain.push(1),
    openFile: (p) => opened.push(p),
    createVault: async (name) => ({ id: "v-new", name }),
    mountAt: async () => ({ ok: true }),
    mountedVaults: () => [{ vaultId: "v1", name: "First Vault", dir: vaultDir, ownerId: "me" } as MountedVault],
    isMine: (v) => v.ownerId === "me",
    pickFromMenu: async () => null,
    log: () => {},
    home,
    ...over,
  };
  const ui = registerOrganize(deps);
  const tick = () => ticks.forEach((t) => t());
  const call = (channel: string) => handlers.get(channel)!();
  return { ui, windows, tick, call, shownMain, opened, signOut: () => (signedIn = false), vaultDir };
}

function offer(files: string[] = [], at = "2026-12-03T12:00:00.000Z") {
  writeOffer({ agent: "claude", files, at }, home);
}

function note(path: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "# N\n\n" + "x".repeat(NOTE_MIN_CHARS));
  return path;
}

describe("the organize window", () => {
  it("opens at the top center when an offer is waiting and the app is signed in, without taking focus, once", () => {
    const { ui, windows, tick } = setup();
    tick();
    expect(windows).toHaveLength(0);
    offer();
    tick();
    tick();
    expect(windows).toHaveLength(1);
    expect(windows[0].bounds).toEqual({ x: (1440 - ORGANIZE_WINDOW.width) / 2, y: 25 + ORGANIZE_WINDOW.top, width: ORGANIZE_WINDOW.width, height: ORGANIZE_WINDOW.height });
    expect(windows[0].shown).toBe(true);
    expect(windows[0].loaded).toBe("/tmp/organize.html");
    expect(ui.isOpen()).toBe(true);
    ui.openWindow();
    expect(windows).toHaveLength(1);
  });

  it("waits while signed out", () => {
    const { windows, tick, signOut } = setup();
    offer();
    signOut();
    tick();
    expect(windows).toHaveLength(0);
  });

  it("waits for a run of writes to settle, so several files land in one toast", () => {
    let clock = Date.parse("2026-12-03T12:00:00.000Z");
    const { windows, tick } = setup({ now: () => clock });
    offer([join(root, "a.md")], new Date(clock).toISOString());
    tick();
    expect(windows).toHaveLength(0);
    clock += OFFER_SETTLE_MS - 1;
    tick();
    expect(windows).toHaveLength(0);
    clock += 1;
    tick();
    expect(windows).toHaveLength(1);
    // An offer whose time does not parse is shown at once rather than never.
    windows[0].close();
    offer([join(root, "a.md")], "not a time");
    tick();
    expect(windows).toHaveLength(2);
  });

  it("shows the waiting offer, and closes on Not now, Open and Done", async () => {
    const { windows, tick, call, shownMain } = setup();
    for (const channel of ["organize:dismiss", "organize:dismiss", "organize:open-app", "organize:close"]) {
      offer([join(root, "notes", "a.md")]);
      tick();
      const w = windows.at(-1)!;
      expect(call("organize:offer")).toMatchObject({ agent: "claude" });
      await call(channel);
      expect(w.closed).toBe(true);
    }
    expect(shownMain).toEqual([1]);
    // Not now drops the offer; the second time in a row for a folder quiets it for a day.
    expect(Date.parse(readOrganizeState(home).quietFolders[join(root, "notes")])).toBeGreaterThan(Date.now());
    // Closing a window that is already closed, or with no offer, is fine.
    await call("organize:close");
    await call("organize:dismiss");
  });

  it("organizes: a loose note goes to the top of this account's vault, a repo folder to a new vault", async () => {
    const made: string[] = [];
    const { call, vaultDir } = setup({
      mountAt: async (id, name, dir) => {
        made.push(`${id} ${name} ${dir}`);
        return { ok: true };
      },
    });
    const loose = note(join(root, "loose.md"));
    offer([loose]);
    const result = (await call("organize:run")) as { files: { kind: string; detail: string }[] };
    expect(result.files).toEqual([{ file: loose, kind: "moved", detail: join(vaultDir, "loose.md") }]);
    expect(lstatSync(loose).isSymbolicLink()).toBe(true);
    expect(readOffer(home)).toBeNull();
    expect(made).toEqual([]);
  });

  it("opens the note it moved on Open, and the app when nothing moved", async () => {
    const { call, opened, shownMain, vaultDir } = setup();
    const loose = note(join(root, "loose.md"));
    offer([loose]);
    await call("organize:run");
    await call("organize:open-app");
    expect(opened).toEqual([join(vaultDir, "loose.md")]);
    expect(shownMain).toEqual([]);
    expect(await call("organize:run")).toEqual({ files: [], errors: ["Nothing to organize any more."] });
    await call("organize:open-app");
    expect(opened).toHaveLength(1);
    expect(shownMain).toEqual([1]);
  });

  it("makes a repo folder a vault through the API and mounts it, and reports a refusal at either step", async () => {
    const repo = join(root, "repo");
    mkdirSync(join(repo, "docs"), { recursive: true });
    const { spawnSync } = await import("node:child_process");
    spawnSync("git", ["init", "-q"], { cwd: repo });
    const spec = note(join(repo, "docs", "spec.md"));
    spawnSync("git", ["add", "docs/spec.md"], { cwd: repo });

    const mounted: string[] = [];
    let s = setup({ mountAt: async (id, name, dir) => (mounted.push(`${id}|${name}|${dir}`), { ok: true }) });
    offer([spec]);
    expect(((await s.call("organize:run")) as { files: { kind: string }[] }).files.map((f) => f.kind)).toEqual(["vault"]);
    expect(mounted).toEqual([`v-new|repo docs|${join(repo, "docs")}`]);

    s = setup({ createVault: async () => ({ error: "Unauthorized" }) });
    offer([spec]);
    expect(((await s.call("organize:run")) as { errors: string[] }).errors).toEqual([`${join(repo, "docs")}: Unauthorized`]);

    s = setup({ mountAt: async () => ({ ok: false, error: "taken" }) });
    offer([spec]);
    expect(((await s.call("organize:run")) as { errors: string[] }).errors).toEqual([`${join(repo, "docs")}: taken`]);

    s = setup({ mountAt: async () => ({ ok: false }) });
    offer([spec]);
    expect(((await s.call("organize:run")) as { errors: string[] }).errors).toEqual([`${join(repo, "docs")}: couldn't sync the folder`]);
  });

  it("moves a note into the vault the person picked, kept until they pick another, and the first of theirs until then", async () => {
    const first = join(root, "vault");
    const second = join(root, "second");
    const vaults = [
      { vaultId: "v1", name: "First Vault", dir: first, ownerId: "me" },
      { vaultId: "v2", name: "Second Vault", dir: second, ownerId: "me" },
      { vaultId: "v3", name: "Theirs", dir: join(root, "theirs"), ownerId: "them" },
    ] as MountedVault[];
    let pick: string | null = null;
    const menus: VaultChoice[][] = [];
    let s = setup({ mountedVaults: () => vaults, pickFromMenu: async (choices) => (menus.push(choices), pick) });
    const loose = note(join(root, "loose.md"));
    offer([loose]);
    // The picker: this account's vaults, the first selected until a pick is made.
    const mine = [{ id: "v1", name: "First Vault" }, { id: "v2", name: "Second Vault" }];
    expect(s.call("organize:target")).toEqual({ vaults: mine, selected: "v1", needed: true });
    // The menu offers the same, the selected one marked; closed without a pick, nothing changes.
    expect(await s.call("organize:pick-vault")).toEqual({ vaults: mine, selected: "v1", needed: true });
    expect(menus).toEqual([[{ id: "v1", label: "First Vault", checked: true }, { id: "v2", label: "Second Vault", checked: false }]]);
    expect(readOrganizeState(home).targetVault).toBeNull();
    pick = "v2";
    expect(await s.call("organize:pick-vault")).toMatchObject({ selected: "v2" });
    expect(readOrganizeState(home).targetVault).toBe("v2");
    expect(menus[1].map((c) => c.checked)).toEqual([true, false]);
    expect(((await s.call("organize:run")) as { files: { detail: string }[] }).files[0].detail).toBe(join(second, "loose.md"));

    // The pick holds for the next offer, in a later run of the app; with no offer there is nothing to pick for.
    s = setup({ mountedVaults: () => vaults });
    expect(s.call("organize:target")).toEqual({ vaults: mine, selected: "v2", needed: false });
    // The picked vault unmounted since: the first of theirs again.
    s = setup({ mountedVaults: () => vaults.filter((v) => v.vaultId !== "v2") });
    const other = note(join(root, "other.md"));
    offer([other]);
    expect(s.call("organize:target")).toEqual({ vaults: [mine[0]], selected: "v1", needed: true });
    expect(((await s.call("organize:run")) as { files: { detail: string }[] }).files[0].detail).toBe(join(first, "other.md"));
  });

  it("offers no vault to pick when nothing in the offer moves into one, or when none here is this account's", async () => {
    const repo = join(root, "repo");
    mkdirSync(join(repo, "docs"), { recursive: true });
    const { spawnSync } = await import("node:child_process");
    spawnSync("git", ["init", "-q"], { cwd: repo });
    const spec = note(join(repo, "docs", "spec.md"));
    spawnSync("git", ["add", "docs/spec.md"], { cwd: repo });
    let s = setup();
    offer([spec]);
    expect((s.call("organize:target") as OrganizeTarget).needed).toBe(false);
    s = setup({ isMine: () => false });
    offer([note(join(root, "loose.md"))]);
    expect(s.call("organize:target")).toEqual({ vaults: [], selected: null, needed: true });
  });

  it("has nowhere to move a note when none of the vaults on this Mac is this account's", async () => {
    const { call } = setup({ isMine: () => false });
    const loose = note(join(root, "loose.md"));
    offer([loose]);
    expect(((await call("organize:run")) as { errors: string[] }).errors).toEqual([`${loose}: no vault on this Mac to put it in`]);
  });
});
