import type { VaultKind } from "./knowledge";

// What the app is told about the dream: Markdream reading a vault's
// Knowledge and keeping files of its own about what is in it. The server answers these
// (@markbase/docs handlers/dream.ts), the app shows them.

/** How a vault's dream is going. */
export type DreamStatus =
  | { state: "never" }
  | { state: "running"; startedAt: string | null; /** It has not begun: other vaults' runs are before it. */ waiting: boolean; progress: { stage: "dream" | "lint" | "check"; done: number; total: number } | null }
  | { state: "idle"; finishedAt: string | null; error: string | null };

/** A vault's dream. Not available: this instance has no Markdream. */
export type VaultDream = { available: false } | ({ available: true } & DreamStatus);

/** One document's part in the dream: written by it, or read by it when `path` is in Knowledge. `id` is the document to move, which is not the one asked about when that is a second tab. `mine`: the reader wrote it, and nobody else can make it private. */
export type DocDream = { available: false } | { available: true; written: boolean; id: string; path: string; kind: VaultKind; mine: boolean };

/** Which side of a conflict stands: this document's words, the other's, or both, because they do not contradict each other. */
export type ConflictChoice = "this" | "other" | "both";

/**
 * A passage of a document that another document contradicts, as the first
 * one's page marks it. A person who can open only one of the two is not told.
 */
export interface DocConflict {
  id: string;
  /** This document's passage, in markdown, word for word. */
  quote: string;
  /** Why the two disagree, in a sentence. */
  reason: string;
  other: { id: string; title: string; quote: string };
  /** The side written later as a decision, when one plainly replaces the other. */
  newer: "this" | "other" | null;
  /** What this person can choose here. Keeping a side changes the other's text, so it takes edit access there and words to put in. */
  choices: ConflictChoice[];
}

/** All of a document is out of date: another one replaced it. */
export interface DocOutOfDate {
  id: string;
  /** Why, in a sentence. */
  reason: string;
  /** The one that holds now. */
  other: { id: string; title: string };
  /** May this person say that it still holds? */
  may_keep: boolean;
}

/** What a document's page is told of other documents that disagree with it. */
export interface DocConflicts {
  conflicts: DocConflict[];
  out_of_date: DocOutOfDate | null;
}

// What the API says of a vault's runs, findings and pages. Everyone who starts
// a dream goes by these: the app, the command line, MCP and developers with a
// key (handlers/dream-runs.ts). They are written the way they are sent.

/** `running` until what the run found is saved. */
export type DreamRunStatus = "running" | "completed" | "failed" | "stopped";

/** A run, in a list of them. */
export interface DreamRunSummary {
  id: string;
  status: DreamRunStatus;
  /** Why it did not finish, or what it could not read, in words for a person. */
  error: string | null;
  /** What cut a completed run short. Null when nothing did. */
  ended_by: "limit" | "model" | null;
  started_at: string;
  ended_at: string | null;
  documents_read: number;
  pages_changed: number;
  findings: { new: number; resolved: number };
}

export type DreamPageStatus = "live" | "merged" | "archived" | "removed";

/** One run, with what it changed. Documents and pages that are gone, or were made private since, are left out. */
export interface DreamRunDetail extends DreamRunSummary {
  /** A running one that has not begun: other vaults' runs are before it. */
  waiting: boolean;
  /** How far a running one is. Null before it says, and once it has ended. */
  progress: { stage: "dream" | "lint" | "check"; done: number; total: number } | null;
  changes: {
    /** People's documents it corrected, each as a tracked change to accept or reject. */
    documents: { id: string; title: string }[];
    pages: { id: string; title: string; status: DreamPageStatus }[];
    /** The ids of the findings it was the first to report. */
    findings: string[];
  };
  /** Documents it could not read. The next run tries them again. */
  failed: { id: string; title: string; error: string }[];
}

/** A vault's runs, newest first. Not available: this instance has no Markdream, and its owner never ran one on their computer. */
export interface DreamRuns {
  available: boolean;
  /** Can this instance do a run? When it can't, the vault's owner does them with the markdream command. */
  starts: boolean;
  /** The caller's credit for dreams. Null where there is none to tell of: no limit, not their vault, or no runs here. */
  credit: DreamCredit | null;
  /** What the caller's plan has left of this month. Null where there is none to tell of. While it lasts, dreams take from it and not from the credit. */
  monthly: DreamMonth | null;
  /** Does the vault dream by itself at night, when something changed? Null where that is not the caller's to set, or there are no runs here. */
  automatic: boolean | null;
  runs: DreamRunSummary[];
}

/** How long an account's credit lasts, from its first dream. */
export const DREAM_CREDIT_DAYS = 7;

/** What an account may spend on dreams: given once, for a week from its first dream, and never refilled. */
export interface DreamCredit {
  /** `used`: too little is left for a run. `over`: its days are. */
  state: "open" | "used" | "over";
  /** How much of it is left, in dollars. */
  left: number;
  /** What it was, in dollars. */
  total: number;
  ends_at: string;
  /** No dream has used it, so its days have not begun. `ends_at` is then when they would be over if one began now. */
  unused?: true;
}

/** The documents that a plan's dreams read in a month. A new or changed one counts each time a dream reads it. */
export interface DreamMonth {
  plan: "pro" | "team";
  left: number;
  total: number;
  /** When the next month begins, with the whole amount. What was left is not added to it. */
  renews_at: string;
}

/** An account's credit and month, and what each dream took from them, newest first: what Settings shows. */
export interface DreamSpending {
  /** Null where there is none to tell of: no dreams here, or no limit. */
  credit: DreamCredit | null;
  /** As in DreamRuns. */
  monthly: DreamMonth | null;
  /** The vaults of theirs with something of their own for a dream to read, while they have yet to be told of dreams: the app tells everyone once. Null when there is nothing to tell. */
  introduce: string[] | null;
  /** `charged`: in dollars, as the credit is. `documents`: what it counted of the month, null for one on the credit. `vault`: null once it is deleted. */
  dreams: { id: string; vault: string | null; started_at: string; status: DreamRunStatus; charged: number; documents: number | null }[];
}

/** A passage a finding is about, or a whole document when `anchor` is null. */
export interface DreamPassage {
  in: "document" | "page";
  id: string;
  title: string;
  anchor: { exact: string; prefix: string; suffix: string; line: number } | null;
}

/** Two documents that disagree, as the last run that read them found it. */
export interface DreamFinding {
  id: string;
  /** outdated: the first target is overtaken by the other document. conflict: nothing says which stands. */
  kind: "conflict" | "outdated";
  /** open: a person has yet to choose. changed: the dream corrected the text, as a tracked change. settled: a person chose. */
  state: "open" | "changed" | "settled";
  reason: string;
  created_at: string;
  /** Where to change something. `new_text`: what the passage should say if the other document stands. */
  targets: (DreamPassage & { new_text: string | null })[];
  evidence: DreamPassage[];
}

/** A page the dream keeps. `id` is a document's: every call about a document works on it. */
export interface DreamPageSummary {
  id: string;
  title: string;
  path: string;
  updated_at: string;
}
