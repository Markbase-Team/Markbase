import { readOrganizeState, targetVaultOf, writeOrganizeState, type MountedVault, type OrganizeOffer } from "@markbase/local/vault";
import {
  dismissOffer,
  firstMoved,
  needsVault,
  organizeOffer,
  waitingOffer,
  type OrganizeResult,
} from "./organize-popup";

// The organize window's place in the app (organize-popup.ts does the work):
// it looks for an offer an agent's write hook left, shows it as a small toast
// at the top center of the screen, just under the menu bar, without taking
// focus, once the agent's run of writes has settled, and answers the window's
// buttons. Electron and the app's own helpers come in as `OrganizeWindowDeps`,
// so this is tested without either; main.ts passes the real ones.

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
  /**
   * A native menu of these choices at the pointer, the checked one marked:
   * the id picked, or null when the menu was closed without one. Native
   * because the toast is a frameless window shown without focus, where a
   * page's own <select> cannot open its list.
   */
  pickFromMenu(choices: VaultChoice[]): Promise<string | null>;
  log(message: string): void;
  home?: string;
  /** The clock, for the settle wait; Date.now when omitted. */
  now?(): number;
}

/** One vault in the picker's menu. */
export interface VaultChoice {
  id: string;
  label: string;
  checked: boolean;
}

/** Where Move puts loose notes, as the toast's picker shows it. */
export interface OrganizeTarget {
  /** This account's vaults on this Mac, to pick from. */
  vaults: { id: string; name: string }[];
  /** The one Move will use: the person's last pick, else the first; null with no vaults. */
  selected: string | null;
  /** False when the offer moves nothing into a vault (a repo folder becomes one where it is), so there is nothing to pick. */
  needed: boolean;
}

/** How big the toast is, and how far below the menu bar. */
export const ORGANIZE_WINDOW = { width: 380, height: 68, top: 12 };
/** How often the app looks for an offer. */
export const OFFER_POLL_MS = 3_000;
/**
 * How long an offer's last addition must be in the past before it is shown:
 * an agent writing several files one after another lands them in one toast
 * (write-audit folds each into the waiting offer and moves its `at`).
 */
export const OFFER_SETTLE_MS = 3_000;

/** Whether the offer's last addition is old enough to show; a time that does not parse is shown at once. */
function settled(offer: OrganizeOffer, now: number): boolean {
  return !(now - Date.parse(offer.at) < OFFER_SETTLE_MS);
}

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

  const myVaults = (): MountedVault[] => deps.mountedVaults().filter((v) => deps.isMine(v));

  /** The folder loose notes move into: the vault the person picked last, else the first of theirs. */
  function vaultDir(): string | null {
    return targetVaultOf(myVaults(), readOrganizeState(deps.home))?.dir ?? null;
  }

  function target(): OrganizeTarget {
    const mine = myVaults();
    const offer = waitingOffer(deps.home);
    return {
      vaults: mine.map((v) => ({ id: v.vaultId, name: v.name })),
      selected: targetVaultOf(mine, readOrganizeState(deps.home))?.vaultId ?? null,
      needed: offer !== null && needsVault(offer),
    };
  }

  deps.handle("organize:offer", () => waitingOffer(deps.home));
  deps.handle("organize:target", target);
  // The picker: a menu of this account's vaults here. A pick is kept as soon
  // as it is made, so it holds for the next offer whether or not this one is
  // moved; closing the menu without one changes nothing.
  deps.handle("organize:pick-vault", async (): Promise<OrganizeTarget> => {
    const { vaults, selected } = target();
    const picked = await deps.pickFromMenu(vaults.map((v) => ({ id: v.id, label: v.name, checked: v.id === selected })));
    if (picked !== null) writeOrganizeState({ ...readOrganizeState(deps.home), targetVault: picked }, deps.home);
    return target();
  });
  deps.handle("organize:run", async (): Promise<OrganizeResult> => {
    const offer = waitingOffer(deps.home);
    if (!offer) return (last = { files: [], errors: ["Nothing to organize any more."] });
    last = await organizeOffer(offer, { folderToVault, vaultDir, log: deps.log, home: deps.home });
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

  // An offer left by an agent's write hook, shown once the app is signed in
  // and the writes have settled.
  const now = deps.now ?? Date.now;
  deps.every(OFFER_POLL_MS, () => {
    if (open() || !deps.signedIn()) return;
    const offer = waitingOffer(deps.home);
    if (offer && settled(offer, now())) openWindow();
  });

  return { openWindow, isOpen: open };
}
