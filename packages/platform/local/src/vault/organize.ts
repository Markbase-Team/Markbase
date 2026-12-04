import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { findVaultFile } from "./agent-audit";
import type { HookCall } from "./agent-hook";
import { markbaseHome } from "./markbase-home";
import type { MountedVault } from "./vault-registry";
import { readMountedVaults } from "./vault-registry";

// Organizing what agents write (docs/agent-activation-plan.md, step 7).
//
// Agents write markdown wherever the conversation was: a PLAN.md in a repo
// root, notes in a scratch folder. The audit hook sees every write; the ones
// outside every vault are noted here, locally (path, size, agent, session,
// never the text). When that agent's session ends, `markbase session-end`
// asks whether to offer them, and the desktop app shows the offer: organize
// them into Markbase.
//
// Organizing never breaks the agent's paths:
//   - a folder of notes inside a git repo becomes a vault where it is;
//   - a loose file moves to the top of the default vault, and a symlink is left
//     at the path the agent wrote, so its writes land in the vault file;
//   - a loose file git tracks is left alone (a link would show in the repo).
// A link some tool replaced with a plain file (a save that writes a new file
// and renames it over the old one) is repaired: the newer text wins, and the
// link is put back.

/** A loose note an agent wrote: where, how big, who, in which session, when. */
export interface LooseNote {
  path: string;
  size: number;
  agent: string;
  session: string | null;
  at: string;
}

/** What the desktop app is asked to show: one session's loose notes. */
export interface OrganizeOffer {
  agent: string;
  session: string | null;
  files: string[];
  at: string;
}

/** A link organizing left at an agent's path, to the file it moved into a vault. */
export interface OrganizedLink {
  link: string;
  target: string;
}

/** What organizing remembers between runs. */
export interface OrganizeState {
  /** Sessions already offered, so a session is offered once. */
  offeredSessions: string[];
  /** When the last offer was made: one a day at most. */
  lastOfferAt: string | null;
  /** Folders not to ask about again: closed twice. */
  mutedFolders: string[];
  /** How many times an offer was closed, per folder. */
  dismissedFolders: { [folder: string]: number };
  /** Links organizing made, checked and repaired by the app. */
  links: OrganizedLink[];
  /** The person turned the offers off. */
  off: boolean;
}

/** A note shorter than this is not worth asking about. */
export const NOTE_MIN_CHARS = 300;
/** How long between two offers. */
export const OFFER_GAP_MS = 24 * 60 * 60 * 1000;
/** How many sessions are remembered as offered. */
const OFFERED_KEPT = 200;

/** Folders whose files are never notes: dependencies, build output, history. */
const IGNORED_DIRS = new Set(["node_modules", "dist", "build", "out", "target", "vendor", "coverage", "__pycache__"]);
/** A repo's own files, and the files agents read their instructions from. */
const IGNORED_NAMES = new Set([
  "readme.md",
  "changelog.md",
  "license.md",
  "licence.md",
  "contributing.md",
  "code_of_conduct.md",
  "security.md",
  "agents.md",
  "claude.md",
]);

/** Where organizing keeps its record, offer and state. */
export function organizeDir(home: string = markbaseHome()): string {
  return join(home, "organize");
}

const notesFile = (home: string) => join(organizeDir(home), "notes.jsonl");
const offerFile = (home: string) => join(organizeDir(home), "offer.json");
const stateFile = (home: string) => join(organizeDir(home), "state.json");

/**
 * Whether a path is a markdown note outside every vault that is worth asking
 * about: `.md` or `.markdown`, not in a hidden, dependency or build folder,
 * and not a repo's README-style file or an agent's instructions file.
 */
export function isLooseNotePath(file: string, vaults: MountedVault[]): boolean {
  const ext = extname(file).toLowerCase();
  if (ext !== ".md" && ext !== ".markdown") return false;
  if (IGNORED_NAMES.has(basename(file).toLowerCase())) return false;
  const folders = resolve(file).split(sep).slice(0, -1);
  if (folders.some((part) => part.startsWith(".") || IGNORED_DIRS.has(part))) return false;
  return findVaultFile(file, vaults) === null;
}

/** The characters in a file, or null when it is not a readable file. */
function charsIn(file: string): number | null {
  try {
    if (!statSync(file).isFile()) return null;
    return readFileSync(file, "utf8").length;
  } catch {
    return null;
  }
}

/**
 * Note the loose notes a hook call wrote, after the write. Returns what was
 * noted. Only the path and size are kept, never the text.
 */
export function recordLooseNotes(
  call: HookCall,
  opts: { vaults?: MountedVault[]; home?: string; now?: Date } = {}
): LooseNote[] {
  if (call.phase !== "after") return [];
  const vaults = opts.vaults ?? readMountedVaults();
  const home = opts.home ?? markbaseHome();
  const at = (opts.now ?? new Date()).toISOString();
  const noted: LooseNote[] = [];
  for (const write of call.writes) {
    if (!isLooseNotePath(write.file, vaults)) continue;
    const size = charsIn(write.file);
    if (size === null || size < NOTE_MIN_CHARS) continue;
    noted.push({ path: resolve(write.file), size, agent: call.agent, session: call.session, at });
  }
  if (noted.length === 0) return [];
  mkdirSync(organizeDir(home), { recursive: true });
  appendFileSync(notesFile(home), noted.map((n) => `${JSON.stringify(n)}\n`).join(""));
  return noted;
}

/** Every loose note on record, oldest first; lines that do not parse are skipped. */
export function readLooseNotes(home: string = markbaseHome()): LooseNote[] {
  let text: string;
  try {
    text = readFileSync(notesFile(home), "utf8");
  } catch {
    return [];
  }
  const notes: LooseNote[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const n: LooseNote = JSON.parse(line);
      if (typeof n.path === "string" && typeof n.agent === "string") notes.push(n);
    } catch {
      // a torn line from a write that was cut short
    }
  }
  return notes;
}

/** Forget the notes of these paths, once they were offered or organized. */
export function forgetLooseNotes(paths: string[], home: string = markbaseHome()): void {
  const gone = new Set(paths.map((p) => resolve(p)));
  const kept = readLooseNotes(home).filter((n) => !gone.has(n.path));
  mkdirSync(organizeDir(home), { recursive: true });
  writeFileSync(notesFile(home), kept.map((n) => `${JSON.stringify(n)}\n`).join(""));
}

const EMPTY_STATE: OrganizeState = { offeredSessions: [], lastOfferAt: null, mutedFolders: [], dismissedFolders: {}, links: [], off: false };

/** What organizing remembers; a missing or unreadable file is a fresh start. */
export function readOrganizeState(home: string = markbaseHome()): OrganizeState {
  try {
    const s: Partial<OrganizeState> = JSON.parse(readFileSync(stateFile(home), "utf8"));
    return {
      offeredSessions: Array.isArray(s.offeredSessions) ? s.offeredSessions : [],
      lastOfferAt: typeof s.lastOfferAt === "string" ? s.lastOfferAt : null,
      mutedFolders: Array.isArray(s.mutedFolders) ? s.mutedFolders : [],
      dismissedFolders:
        s.dismissedFolders && typeof s.dismissedFolders === "object" && !Array.isArray(s.dismissedFolders) ? s.dismissedFolders : {},
      links: Array.isArray(s.links) ? s.links : [],
      off: s.off === true,
    };
  } catch {
    return { ...EMPTY_STATE };
  }
}

export function writeOrganizeState(state: OrganizeState, home: string = markbaseHome()): void {
  mkdirSync(organizeDir(home), { recursive: true });
  writeFileSync(stateFile(home), `${JSON.stringify(state, null, 2)}\n`);
}

/** Whether a file sits in a folder the person said not to ask about. */
function muted(file: string, mutedFolders: string[]): boolean {
  return mutedFolders.some((folder) => {
    const inside = relative(resolve(folder), resolve(file));
    return inside !== "" && !inside.startsWith("..") && !inside.startsWith(sep);
  });
}

/**
 * The offer for a session that has just ended, or null for none: its loose
 * notes that are still there and still loose, outside muted folders. One
 * offer per session, one a day, none when the person turned them off.
 */
export function offerForSession(
  notes: LooseNote[],
  call: { agent: string; session: string | null },
  state: OrganizeState,
  opts: { vaults: MountedVault[]; now: Date }
): OrganizeOffer | null {
  if (state.off) return null;
  const key = `${call.agent}:${call.session ?? ""}`;
  if (state.offeredSessions.includes(key)) return null;
  if (state.lastOfferAt && opts.now.getTime() - Date.parse(state.lastOfferAt) < OFFER_GAP_MS) return null;
  const files = [
    ...new Set(
      notes
        .filter((n) => n.agent === call.agent && n.session === call.session)
        .map((n) => n.path)
        .filter((p) => existsSync(p) && isLooseNotePath(p, opts.vaults) && !muted(p, state.mutedFolders))
    ),
  ];
  if (files.length === 0) return null;
  return { agent: call.agent, session: call.session, files, at: opts.now.toISOString() };
}

/** Remember that a session was offered. */
export function markOffered(state: OrganizeState, offer: OrganizeOffer): OrganizeState {
  const key = `${offer.agent}:${offer.session ?? ""}`;
  return { ...state, offeredSessions: [...state.offeredSessions, key].slice(-OFFERED_KEPT), lastOfferAt: offer.at };
}

export function writeOffer(offer: OrganizeOffer, home: string = markbaseHome()): void {
  mkdirSync(organizeDir(home), { recursive: true });
  writeFileSync(offerFile(home), `${JSON.stringify(offer, null, 2)}\n`);
}

/** The offer waiting for the app, or null. */
export function readOffer(home: string = markbaseHome()): OrganizeOffer | null {
  try {
    const o: OrganizeOffer = JSON.parse(readFileSync(offerFile(home), "utf8"));
    return Array.isArray(o.files) && typeof o.agent === "string" ? o : null;
  } catch {
    return null;
  }
}

export function clearOffer(home: string = markbaseHome()): void {
  try {
    unlinkSync(offerFile(home));
  } catch {
    // already gone
  }
}

/** What git knows about a file: its repo, whether it tracks the file, and where the repo's local ignores go. */
export interface GitInfo {
  root(file: string): string | null;
  tracked(file: string): boolean;
  /** The repo's `info/exclude`: ignores that stay on this machine, never committed. */
  excludeFile(root: string): string | null;
}

function git(cwd: string, args: string[]): { ok: boolean; out: string } {
  const run = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  // A failed run, or no git at all (status null, no output): nothing known.
  if (run.status !== 0) return { ok: false, out: "" };
  return { ok: true, out: run.stdout.trim() };
}

/** Git, asked for real. */
export const SYSTEM_GIT: GitInfo = {
  root: (file) => {
    const r = git(dirname(file), ["rev-parse", "--show-toplevel"]);
    return r.ok && r.out ? r.out : null;
  },
  tracked: (file) => git(dirname(file), ["ls-files", "--error-unmatch", basename(file)]).ok,
  excludeFile: (root) => {
    const r = git(root, ["rev-parse", "--git-path", "info/exclude"]);
    return r.ok && r.out ? resolve(root, r.out) : null;
  },
};

/**
 * The path with every symlink resolved, as git reports paths (macOS's /tmp and
 * /var are links to /private/…); the path as given when it does not exist.
 */
function realPath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** What a vault keeps in its folder, beside the documents. */
const VAULT_FILES = [".markbase/", ".markbaseignore"];

/**
 * Keep a vault's own files in a repo folder out of git, in the repo's local
 * ignores (never committed), so making the folder a vault shows as no change.
 * Returns the patterns it added.
 */
export function hideVaultFilesFromGit(dir: string, gitInfo: GitInfo = SYSTEM_GIT): string[] {
  const root = gitInfo.root(join(dir, "x.md"));
  if (!root) return [];
  const exclude = gitInfo.excludeFile(root);
  if (!exclude) return [];
  const folder = relative(realPath(root), realPath(dir)).split(sep).join("/");
  const patterns = VAULT_FILES.map((f) => `/${folder ? `${folder}/` : ""}${f}`);
  let text = "";
  try {
    text = readFileSync(exclude, "utf8");
  } catch {
    // no exclude file yet
  }
  const have = new Set(text.split("\n").map((l) => l.trim()));
  const missing = patterns.filter((p) => !have.has(p));
  if (missing.length === 0) return [];
  mkdirSync(dirname(exclude), { recursive: true });
  appendFileSync(exclude, `${text && !text.endsWith("\n") ? "\n" : ""}# Markbase vault files\n${missing.join("\n")}\n`);
  return missing;
}

/** One thing organizing does. */
export type OrganizeStep =
  /** A folder of notes inside a git repo becomes a vault where it is. */
  | { kind: "folder"; dir: string; files: string[] }
  /** A loose file moves into the default vault, with a link left at its path. */
  | { kind: "move"; file: string }
  /** Left alone, and why. */
  | { kind: "skip"; file: string; why: "tracked-in-repo-root" };

/**
 * What organizing these files does. Files git tracks become vaults by folder
 * (never the repo root, which would sync every markdown file in the repo); a
 * tracked file in the repo root is left alone; everything else is moved and
 * linked.
 */
export function planOrganize(files: string[], gitInfo: GitInfo = SYSTEM_GIT): OrganizeStep[] {
  const folders = new Map<string, string[]>();
  const steps: OrganizeStep[] = [];
  for (const file of files.map(realPath)) {
    const root = gitInfo.root(file);
    if (root && gitInfo.tracked(file)) {
      const dir = dirname(file);
      if (dir === realPath(root)) {
        steps.push({ kind: "skip", file, why: "tracked-in-repo-root" });
        continue;
      }
      folders.set(dir, [...(folders.get(dir) ?? []), file]);
      continue;
    }
    steps.push({ kind: "move", file });
  }
  for (const [dir, inDir] of folders) steps.unshift({ kind: "folder", dir, files: inDir });
  return steps;
}

/** A name in `dir` that is free: `name.md`, then `name 2.md`, `name 3.md`… */
function freeName(dir: string, name: string): string {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = join(dir, name);
  for (let n = 2; existsSync(candidate); n++) candidate = join(dir, `${stem} ${n}${ext}`);
  return candidate;
}

/**
 * Move a loose file into `dir` (made when missing) and leave a symlink at its
 * old path, so whatever wrote it there keeps working. Returns the link.
 */
export function moveAndLink(
  file: string,
  dir: string,
  /** How the file is moved; a rename across volumes fails, and is then a copy. */
  rename: (from: string, to: string) => void = renameSync
): OrganizedLink {
  const link = resolve(file);
  mkdirSync(dir, { recursive: true });
  const target = freeName(dir, basename(link));
  try {
    rename(link, target);
  } catch {
    // Another volume: copy, then remove the original.
    copyFileSync(link, target);
    unlinkSync(link);
  }
  symlinkSync(target, link);
  return { link, target };
}

/** What checking the links found. */
export interface LinkRepair {
  /** Still links, or put back. */
  kept: OrganizedLink[];
  /** Links that had become plain files, put back with the newer text kept. */
  repaired: OrganizedLink[];
  /** Gone, or pointing somewhere else now: no longer organizing's to keep. */
  dropped: OrganizedLink[];
}

/**
 * Check the links organizing made. A link that some tool replaced with a plain
 * file (a save that writes a new file and renames it over) is put back, and
 * whichever of the two was changed last is the text kept in the vault. A link
 * that was deleted, or now points elsewhere, is dropped from the record.
 */
export function repairLinks(links: OrganizedLink[]): LinkRepair {
  const result: LinkRepair = { kept: [], repaired: [], dropped: [] };
  for (const l of links) {
    let st;
    try {
      st = lstatSync(l.link);
    } catch {
      result.dropped.push(l);
      continue;
    }
    if (st.isSymbolicLink()) {
      if (resolve(dirname(l.link), readlinkSync(l.link)) === resolve(l.target)) result.kept.push(l);
      else result.dropped.push(l);
      continue;
    }
    if (!existsSync(l.target)) {
      result.dropped.push(l);
      continue;
    }
    if (st.mtimeMs > statSync(l.target).mtimeMs) copyFileSync(l.link, l.target);
    unlinkSync(l.link);
    symlinkSync(l.target, l.link);
    result.repaired.push(l);
  }
  result.kept.push(...result.repaired);
  return result;
}
