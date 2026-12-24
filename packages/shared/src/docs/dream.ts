import type { VaultKind } from "./knowledge";

// What the app is told about the dream: Zeroth reading a vault's
// Knowledge and keeping files of its own about what is in it. The server answers these
// (@markbase/docs handlers/dream.ts), the app shows them.

import type { LocalAgent, LocalAgentId } from "../agents";

/** How a vault's dream is going. `agent`: what the last run was done by, or this one is. Null: the server's own model. */
export type DreamStatus =
  | { state: "never" }
  | { state: "running"; agent: LocalAgentId | null; startedAt: string | null; progress: { stage: "dream" | "lint" | "check"; done: number; total: number } | null }
  | { state: "idle"; agent: LocalAgentId | null; finishedAt: string | null; error: string | null };

/** What a dream can run on. */
export interface DreamRunners {
  /** The server's own model. */
  server: boolean;
  /** Is one of the person's computers on, with Markbase open? */
  computer: boolean;
  /** Every agent a dream can run on, and why one cannot be picked now, in a few words. */
  agents: Pick<LocalAgent, "agent" | "problem" | "signIn">[];
}

/** A vault's dream. Not available: this instance has no Zeroth. `runners` is null while one is going, and for someone who cannot start one. */
export type VaultDream = { available: false } | ({ available: true; runners: DreamRunners | null } & DreamStatus);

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
