import { join } from "node:path";
import type { MountedVault } from "@markbase/local/vault";
import {
  dismissOffer,
  firstMoved,
  organizeOffer,
  waitingOffer,
  type OrganizeResult,
} from "./organize-popup";

// The organize window's place in the app (organize-popup.ts does the work):
// it looks for an offer an agent's stop hook left, shows it as a small toast
// at the top center of the screen, just under the menu bar, without taking
// focus, and
// answers the window's buttons. Electron and the app's own helpers come in as
// `OrganizeWindowDeps`, so this is tested without either; main.ts passes the
// real ones.

/** The part of a BrowserWindow this uses. */
export interface OrganizeWindowLike {
  once(event: "ready-to-show", listener: () => void): void;
  on(event: "closed", listener: () => void): void;
  showInactive(): void;
  close(): void;
  isDestroyed(): boolean;
  loadFile(path: string): Promise<void>;
}

/** What the organize window needs from Electron and from the app. */
export interface OrganizeWindowDeps {
  /** A frameless window of this size at this place, loading the organize page's preload. */
  createWindow(bounds: { x: number; y: number; width: number; height: number }): OrganizeWindowLike;
  /** The primary display's work area: the toast goes at its top center. */
  workArea(): { x: number; y: number; width: number; height: number };
  /** The organize page, written where the window can load it. */
  pagePath(): string;
  handle(channel: string, listener: () => unknown): void;
  every(ms: number, fn: () => void): void;
  signedIn(): boolean;
  showMainWindow(): void;
  /** Open a markdown file in the app, as a document when its vault knows it. */
  openFile(path: string): void;
  /** Create a vault through the API with the app's key. */
  createVault(name: string): Promise<{ id: string; name: string } | { error: string }>;
  /** Mount a vault at a folder that is already there, adopting its markdown. */
  mountAt(vaultId: string, name: string, dir: string): Promise<{ ok: boolean; error?: string }>;
  mountedVaults(): MountedVault[];
  isMine(v: MountedVault): boolean;
  log(message: string): void;
  home?: string;
}

/** How big the toast is, and how far below the menu bar. */
export const ORGANIZE_WINDOW = { width: 340, height: 60, top: 12 };
/** How often the app looks for an offer. */
export const OFFER_POLL_MS = 3_000;

export function registerOrganize(deps: OrganizeWindowDeps): { openWindow(): void; isOpen(): boolean } {
  let win: OrganizeWindowLike | null = null;
  // What the last Move did, so Open can show the note it moved.
  let last: OrganizeResult | null = null;
  const open = () => win !== null && !win.isDestroyed();

  function openWindow(): void {
    if (open()) return;
    const area = deps.workArea();
    const w = deps.createWindow({
      width: ORGANIZE_WINDOW.width,
      height: ORGANIZE_WINDOW.height,
      x: Math.round(area.x + (area.width - ORGANIZE_WINDOW.width) / 2),
      y: area.y + ORGANIZE_WINDOW.top,
    });
    w.once("ready-to-show", () => w.showInactive());
    w.on("closed", () => {
      win = null;
    });
    win = w;
    void w.loadFile(deps.pagePath());
  }

  function closeWindow(): void {
    if (win && !win.isDestroyed()) win.close();
  }

  async function folderToVault(dir: string, name: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const made = await deps.createVault(name);
    if ("error" in made) return { ok: false, error: made.error };
    const mounted = await deps.mountAt(made.id, made.name, dir);
    return mounted.ok ? { ok: true } : { ok: false, error: mounted.error ?? "couldn't sync the folder" };
  }

  function inboxDir(): string | null {
    const mine = deps.mountedVaults().find((v) => deps.isMine(v));
    return mine ? join(mine.dir, "Inbox") : null;
  }

  deps.handle("organize:offer", () => waitingOffer(deps.home));
  deps.handle("organize:run", async (): Promise<OrganizeResult> => {
    const offer = waitingOffer(deps.home);
    if (!offer) return (last = { files: [], errors: ["Nothing to organize any more."] });
    last = await organizeOffer(offer, { folderToVault, inboxDir, log: deps.log, home: deps.home });
    return last;
  });
  deps.handle("organize:dismiss", () => {
    const offer = waitingOffer(deps.home);
    if (offer) dismissOffer(offer, deps.home);
    closeWindow();
  });
  deps.handle("organize:open-app", () => {
    const moved = last && firstMoved(last);
    if (moved) deps.openFile(moved);
    else deps.showMainWindow();
    closeWindow();
  });
  deps.handle("organize:close", () => closeWindow());

  // An offer left by an agent's stop hook, shown once the app is signed in.
  deps.every(OFFER_POLL_MS, () => {
    if (!open() && deps.signedIn() && waitingOffer(deps.home)) openWindow();
  });

  return { openWindow, isOpen: open };
}
