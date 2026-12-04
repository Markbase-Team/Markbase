import { basename, dirname, join, relative, resolve } from "node:path";
import {
  SYSTEM_GIT,
  clearOffer,
  forgetLooseNotes,
  hideVaultFilesFromGit,
  moveAndLink,
  planOrganize,
  readOffer,
  readOrganizeState,
  repairLinks,
  writeOrganizeState,
  type GitInfo,
  type OrganizeOffer,
  type OrganizeState,
  type OrganizedLink,
} from "@markbase/local/vault";

// The desktop app's half of organizing what agents write (step 7 of
// docs/agent-activation-plan.md). `markbase session-end`, run by an agent's
// stop hook, leaves an offer when a session wrote markdown outside every
// vault; the app shows it in a small window by the menu bar icon
// (organize.html), and this module does what the window's buttons ask.
//
// Organizing never breaks the agent's paths: a folder of notes in a git repo
// becomes a vault where it is, and a loose note moves into the default vault's
// Inbox with a symlink left at its old path (moveAndLink). The links are
// checked on the app's reconcile pass and put back when a tool replaced one
// with a plain file (repairLinks).

/** What the window shows for one file: where it went, or why it stayed. */
export interface OrganizedFile {
  file: string;
  /** "vault": its folder is a vault now; "inbox": moved, linked from its old path; "kept": left alone. */
  kind: "vault" | "inbox" | "kept";
  /** The vault's name, the Inbox file, or why it was left. */
  detail: string;
}

export interface OrganizeResult {
  files: OrganizedFile[];
  errors: string[];
}

/** What organizing needs from the app. */
export interface OrganizeHost {
  /** Make a folder a vault of this account where it is: create it, then mount it there. */
  folderToVault(dir: string, name: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** The Inbox folder of this account's default mounted vault; null when it has none on this Mac. */
  inboxDir(): string | null;
  log(message: string): void;
  home?: string;
  git?: GitInfo;
}

/** A vault name for a folder in a repo: "markbase-team docs". */
export function vaultNameFor(dir: string, git: GitInfo = SYSTEM_GIT): string {
  const root = git.root(join(dir, "x.md"));
  return root ? `${basename(root)} ${relative(root, dir).split("/").join(" ")}`.trim() : basename(dir);
}

/** Do what the window's "Organize" asks for this offer. */
export async function organizeOffer(offer: OrganizeOffer, host: OrganizeHost): Promise<OrganizeResult> {
  const git = host.git ?? SYSTEM_GIT;
  const result: OrganizeResult = { files: [], errors: [] };
  const links: OrganizedLink[] = [];
  for (const step of planOrganize(offer.files, git)) {
    if (step.kind === "skip") {
      result.files.push({ file: step.file, kind: "kept", detail: "Tracked by git in the repo's top folder, so left where it is." });
      continue;
    }
    if (step.kind === "folder") {
      const name = vaultNameFor(step.dir, git);
      const made = await host.folderToVault(step.dir, name);
      if (!made.ok) {
        result.errors.push(`${step.dir}: ${made.error}`);
        continue;
      }
      // The vault's own files stay out of the repo's git status.
      hideVaultFilesFromGit(step.dir, git);
      for (const file of step.files) result.files.push({ file, kind: "vault", detail: name });
      continue;
    }
    const inbox = host.inboxDir();
    if (!inbox) {
      result.errors.push(`${step.file}: no vault on this Mac to put it in`);
      continue;
    }
    try {
      const link = moveAndLink(step.file, inbox);
      links.push(link);
      result.files.push({ file: step.file, kind: "inbox", detail: link.target });
    } catch (e) {
      result.errors.push(`${step.file}: ${String(e)}`);
    }
  }
  const state = readOrganizeState(host.home);
  writeOrganizeState({ ...state, links: [...state.links, ...links] }, host.home);
  forgetLooseNotes(offer.files, host.home);
  clearOffer(host.home);
  host.log(`organize: ${result.files.length} file(s) organized${result.errors.length ? `, ${result.errors.length} not` : ""}`);
  return result;
}

/** The folders an offer's files are in, so "don't ask for this folder" covers them all. */
export function foldersOf(offer: OrganizeOffer): string[] {
  return [...new Set(offer.files.map((f) => dirname(resolve(f))))];
}

/** "Don't ask for this folder": remember the folders and drop the offer. */
export function muteOffer(offer: OrganizeOffer, home?: string): OrganizeState {
  const state = readOrganizeState(home);
  const next = { ...state, mutedFolders: [...new Set([...state.mutedFolders, ...foldersOf(offer)])] };
  writeOrganizeState(next, home);
  forgetLooseNotes(offer.files, home);
  clearOffer(home);
  return next;
}

/** "Not now": drop the offer; the notes stay on record for no other session. */
export function dismissOffer(offer: OrganizeOffer, home?: string): void {
  forgetLooseNotes(offer.files, home);
  clearOffer(home);
}

/** The offer waiting to be shown, if any. */
export function waitingOffer(home?: string): OrganizeOffer | null {
  return readOffer(home);
}

/** Check the links organizing made; put back those a tool replaced with a plain file. */
export function repairOrganizedLinks(log: (message: string) => void, home?: string): number {
  const state = readOrganizeState(home);
  if (state.links.length === 0) return 0;
  const { kept, repaired, dropped } = repairLinks(state.links);
  if (repaired.length === 0 && dropped.length === 0) return 0;
  writeOrganizeState({ ...state, links: kept }, home);
  for (const l of repaired) log(`organize: ${l.link} had become a plain file; its newer text is kept and the link is back`);
  return repaired.length;
}
