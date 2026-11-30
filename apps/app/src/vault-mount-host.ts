// The desktop's half of mounting a vault, minus Electron.
//
// main.ts wires these to dialog, fs and IPC; here they take what they need as
// arguments, so every decision is covered by tests (test/vault-mount-host.test.ts).
// What they encode: the window asks every question (which vault, which folder,
// "sync all N files?") and the main process shows no message box of its own —
// the operating system's folder picker is the only native window left.

import type { Operator } from "@markbase/local/flows";
import { isAgentInstallLink } from "./agent-install-link";

/** What a mount came to, as the window hears it. */
export interface MountOutcome {
  ok: boolean;
  dir?: string;
  canceled?: boolean;
  error?: string;
}

/** What the mount flow (@markbase/local/flows) returns. */
export type FlowOutcome = { ok: true; dir: string } | { ok: false; reason: string };

/** Where a vault would go, whether it may, and how much is already there. */
export interface FolderCheck {
  dir?: string;
  refused?: string;
  markdown?: number;
}

export interface FolderCheckDeps {
  /** ~/Markbase/<name>: where a vault goes when nobody chose. */
  defaultDir(name: string): string;
  /** Why a vault that does not exist yet may not live in `dir`, or null. */
  refusalForNew(dir: string, name: string): string | null;
  /** Why an existing vault may not live in `dir` (its own marker is fine), or null. */
  refusalForExisting(dir: string, vaultId: string, name: string): string | null;
  exists(path: string): boolean;
  countMarkdown(dir: string): number;
}

/** The folder a vault would get, whether it may have it, and how many markdown
 *  files are already there — asked by the window before Create or Sync. */
export function checkVaultFolder(
  deps: FolderCheckDeps,
  name: string,
  dir?: string,
  vaultId?: string
): FolderCheck {
  const target = dir ?? deps.defaultDir(name);
  const refused = vaultId
    ? deps.refusalForExisting(target, vaultId, name || "this vault")
    : deps.refusalForNew(target, name);
  if (refused) return { refused };
  return { dir: target, markdown: deps.exists(target) ? deps.countMarkdown(target) : 0 };
}

/**
 * Make the folder a mount was told to use when it is not there yet — the
 * default the window showed (~/Markbase/<name>) usually is not. The flow counts
 * the folder's markdown before it mounts, and a missing folder fails that
 * count. Returns why it could not, or null.
 */
export function ensureFolder(
  dir: string | undefined,
  fs: { exists(path: string): boolean; mkdir(path: string): void }
): string | null {
  if (!dir || fs.exists(dir)) return null;
  try {
    fs.mkdir(dir);
    return null;
  } catch (e) {
    return `Couldn't create ${dir}: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/**
 * The operator the mount flow asks its questions through, answered from what
 * the window already decided. `adopt`: the person agreed to sync a folder of
 * many files. The flow's refusal message is kept for the window to show.
 */
export function windowOperator(opts: {
  adopt: boolean;
  log(line: string): void;
  /**
   * The operating system's folder picker; null when dismissed. Absent: no
   * picker from here at all, because the window already named the folder.
   */
  pickFolder?(purpose: string, startAt?: string): Promise<string | null>;
}): { operator: Operator; refusal(): string | null } {
  let refusal: string | null = null;
  const operator: Operator = {
    approve: async (req) => {
      opts.log(`${req.action}: ${opts.adopt ? "agreed in the window" : "not agreed, not mounted"}`);
      return opts.adopt;
    },
    chooseOption: async () => null,
    chooseFolder: async (req) => (opts.pickFolder ? opts.pickFolder(req.purpose, req.startAt) : null),
    reportEvent: (e) => {
      opts.log(`[${e.level}] ${e.message}`);
      if (e.level === "error") refusal = e.message;
    },
    reportProgress: (p) => opts.log(`[progress] ${p.task}: ${p.done}/${p.total}`),
  };
  return { operator, refusal: () => refusal };
}

/** The flow's answer, as the window hears it. */
export function mountOutcome(outcome: FlowOutcome, refusal: string | null): MountOutcome {
  if (outcome.ok) return { ok: true, dir: outcome.dir };
  if (outcome.reason === "refused") return { ok: false, error: refusal ?? "That folder can't hold this vault." };
  if (outcome.reason === "declined") {
    return { ok: false, error: "That folder already holds many markdown files. Confirm to sync them all, or pick another folder." };
  }
  return { ok: false, canceled: true };
}

/** The bit of a BrowserWindow the menu's "Mount a Vault…" needs. */
export interface MountRequestWindow {
  isDestroyed(): boolean;
  webContents: {
    isLoading(): boolean;
    once(event: "did-finish-load", cb: () => void): void;
    send(channel: string): void;
  };
}

export const MOUNT_REQUEST_CHANNEL = "markbase:mount-request";

/** Ask the window to show its vault picker; one still loading is asked once it has loaded. */
export function requestMountInWindow(win: MountRequestWindow | null | undefined): void {
  if (!win || win.isDestroyed()) return;
  const send = (): void => {
    if (!win.isDestroyed()) win.webContents.send(MOUNT_REQUEST_CHANNEL);
  };
  if (win.webContents.isLoading()) win.webContents.once("did-finish-load", send);
  else send();
}

/** Has this Mac been offered to keep a vault as files? */
export function firstMountOffered(settings: { firstMountPromptedAt?: string }): boolean {
  return Boolean(settings.firstMountPromptedAt);
}

/** Record the offer once; the first time is kept. True when settings changed. */
export function recordFirstMountOffered(settings: { firstMountPromptedAt?: string }, now: Date): boolean {
  if (settings.firstMountPromptedAt) return false;
  settings.firstMountPromptedAt = now.toISOString();
  return true;
}

/** How a link a page asks to open leaves the app: in the browser, as a file on
 *  this Mac, as an agent's MCP install link, or not at all. */
export function externalLinkRoute(url: string): "web" | "file" | "agent-install" | null {
  if (/^https?:\/\//.test(url)) return "web";
  if (url.startsWith("file://")) return "file";
  if (isAgentInstallLink(url)) return "agent-install";
  return null;
}
