// Running totals of a document's archived versions.
//
// The server moves a document's oldest versions out of its CRDT into its
// archive (version-archive.ts). Some answers are worked out from every
// version: who made the document, the last change to what it says (status,
// flags), who wrote each line (analytics), how many changes the timeline
// counts. Read from the archive, each would cost more with every edit, and a
// document an agent edits for a year has a million versions.
//
// So when versions are archived, what they add to those answers is folded
// into totals, kept in the CRDT beside the archived count:
//
//   "history" : Y.Map { archived: n, totals: HistoryTotals }
//
// The totals are as of version n, the first version the CRDT still holds.
// An answer starts from them and walks the versions the CRDT holds, so it
// reads at most KEEP_AT_MOST versions whatever the document's age, and needs
// no server: a device holding the CRDT answers the same.

import type * as Y from "yjs";
import { diffArrays } from "diff";
import { asMeaningfulChange, meaningOf, type MeaningfulChange } from "./doc-status";
import { versionChangeCount } from "./doc-events";
import { linesOf } from "./markdown";
import { archivedCount, contentsOf, historyMap, storedVersions, versionMeta, type VersionMeta } from "./versions";

/** Who wrote a line. */
export interface LineWriter {
  /**
   * "agent": an agent wrote it. "person": a person did. "mixed": the version
   * it came in held both a person's edits and an agent's, so it is one or the
   * other. "unrecorded": it is newer than the last version, or older than the
   * first.
   */
  kind: "agent" | "person" | "mixed" | "unrecorded";
  /** The agents, as their hooks named them. Empty unless agent or mixed. */
  agents: string[];
  /** The person: the writer, or for an agent the person whose agent it is. */
  person: string | null;
}

export function sameWriter(a: LineWriter, b: LineWriter): boolean {
  return a.kind === b.kind && a.person === b.person && a.agents.join("\n") === b.agents.join("\n");
}

export const UNRECORDED: LineWriter = { kind: "unrecorded", agents: [], person: null };

export function writerOf(version: VersionMeta): LineWriter {
  const agents = version.agents ?? [];
  const person = version.author ?? null;
  // No person and no agent named: the edit came in as a file changed on disk
  // with no hook to say who, which is how agents edit a vault. Credited to an
  // agent rather than to an anonymous "someone".
  if (agents.length === 0 && person === null) return { kind: "agent", agents: [], person: null };
  if (agents.length === 0) return { kind: "person", agents: [], person };
  return { kind: version.mixed ? "mixed" : "agent", agents, person };
}

/**
 * A line as it counts for credit: without its spacing, and with a table's
 * rule (`| --- | :---: |`) reduced to its shortest spelling. An editor that
 * saves a document re-spaces its tables and re-draws their rules; a line that
 * changed only that way was not rewritten, and keeps its writer.
 */
function essence(line: string): string {
  return line.replace(/\s+/g, "").replace(/-{3,}/g, "---");
}

/**
 * Carry line credit across one edit: lines the edit kept keep their writer,
 * lines it added belong to `writer`.
 */
export function carry(owners: LineWriter[], before: string, after: string, writer: LineWriter): LineWriter[] {
  const next: LineWriter[] = [];
  let at = 0;
  // Compared line by line, by what each says (essence): a last line that only
  // gained a newline, or a table an editor re-spaced, was not rewritten.
  const parts = diffArrays(linesOf(before), linesOf(after), {
    comparator: (a, b) => essence(a) === essence(b),
  });
  for (const part of parts) {
    const count = part.value.length;
    if (part.removed) {
      at += count;
    } else if (part.added) {
      for (let i = 0; i < count; i++) next.push(writer);
    } else {
      for (let i = 0; i < count; i++) next.push(owners[at + i] ?? UNRECORDED);
      at += count;
    }
  }
  return next;
}

/** Consecutive lines by one writer, as the totals keep line credit. */
export interface CreditRun {
  lines: number;
  writer: LineWriter;
}

/** What the versions before `at` add to the answers worked out from every version. */
export interface HistoryTotals {
  /** The version these are as of: the first one the CRDT holds. */
  at: number;
  /** Version 0: who made the document, and when. */
  created: VersionMeta;
  /** The newest version up to `at` that changed what the document says (version 0 when none did). */
  meaningful: VersionMeta;
  /** Who wrote each line of version `at`, top to bottom. */
  credit: CreditRun[];
  /** The timeline's change events (edits, property changes) of versions 1 to `at`. */
  changes: number;
}

const TOTALS_FIELD = "totals";

/** Line owners as runs, for keeping. */
export function runsOf(owners: readonly LineWriter[]): CreditRun[] {
  const runs: CreditRun[] = [];
  for (const writer of owners) {
    const last = runs.at(-1);
    if (last && sameWriter(last.writer, writer)) last.lines++;
    else runs.push({ lines: 1, writer });
  }
  return runs;
}

/** Runs back to one owner per line. */
export function ownersOf(runs: readonly CreditRun[]): LineWriter[] {
  return runs.flatMap((r) => Array<LineWriter>(r.lines).fill(r.writer));
}

/**
 * The totals as of the first version `doc` holds. Worked out from version 0
 * when nothing is archived; the stored ones when something is. Null for a
 * document with no versions.
 *
 * An archive without stored totals (versions archived before totals were
 * kept) starts from the first version held, as if it made the document:
 * nothing before it is counted or credited.
 */
export function historyTotals(doc: Y.Doc): HistoryTotals | null {
  const base = archivedCount(doc);
  const stored = historyMap<HistoryTotals>(doc).get(TOTALS_FIELD);
  if (base > 0 && stored !== undefined && stored.at === base) return stored;
  const first = storedVersions(doc)[0];
  if (first === undefined) return null;
  const meta = versionMeta(first, base);
  const [text] = contentsOf([first], base);
  return { at: base, created: meta, meaningful: meta, credit: runsOf(carry([], "", text, writerOf(meta))), changes: 0 };
}

/** Version 0's writer and time, wherever it is now: who made the document. Null: no versions. */
export function firstVersionOf(doc: Y.Doc): VersionMeta | null {
  return historyTotals(doc)?.created ?? null;
}

/** Keep `totals` in the CRDT. Only the archiving step calls this, with the archived count. */
export function setHistoryTotals(doc: Y.Doc, totals: HistoryTotals): void {
  historyMap<HistoryTotals>(doc).set(TOTALS_FIELD, totals);
}

/** A version with its text, as the totals walk them. */
export interface VersionStep {
  meta: VersionMeta;
  content: string;
}

/**
 * Walk the totals forward: `from` are the totals as of `steps[0]`, which the
 * walk starts on; it returns them as of the last step, with the change count
 * after each step (`changes[i]`, through `steps[i]`).
 */
export function walkTotals(from: HistoryTotals, steps: readonly VersionStep[]): { totals: HistoryTotals; changes: number[]; owners: LineWriter[] } {
  let owners = ownersOf(from.credit);
  let meaningful = from.meaningful;
  let count = from.changes;
  const changes = [count];
  for (let i = 1; i < steps.length; i++) {
    const before = steps[i - 1].content;
    const step = steps[i];
    owners = carry(owners, before, step.content, writerOf(step.meta));
    if (meaningOf(before) !== meaningOf(step.content)) meaningful = step.meta;
    count += versionChangeCount(before, step.content);
    changes.push(count);
  }
  const at = steps.at(-1)?.meta.index ?? from.at;
  return { totals: { at, created: from.created, meaningful, credit: runsOf(owners), changes: count }, changes, owners };
}

/** The versions the CRDT holds, with their text. */
export function heldSteps(doc: Y.Doc): VersionStep[] {
  const base = archivedCount(doc);
  const entries = storedVersions(doc);
  const contents = contentsOf(entries, base);
  return entries.map((e, i) => ({ meta: versionMeta(e, base + i), content: contents[i] }));
}

/**
 * The totals as of the newest version, from the stored ones and the versions
 * the CRDT holds; the owner of each line of the newest version; and the
 * change count through each held version (`changes[i]`, version
 * archivedCount + i). Null for a document with no versions.
 */
export function currentTotals(doc: Y.Doc): { totals: HistoryTotals; owners: LineWriter[]; changes: number[]; latest: string } | null {
  const from = historyTotals(doc);
  if (from === null) return null;
  const steps = heldSteps(doc);
  return { ...walkTotals(from, steps), latest: steps.at(-1)!.content };
}

/** The newest version that changed what the document says, with no archive read. Null: no versions. */
export function lastMeaningfulChangeOf(doc: Y.Doc): MeaningfulChange | null {
  const held = currentTotals(doc);
  return held ? asMeaningfulChange(held.totals.meaningful) : null;
}

/**
 * The timeline's change count through version `index`, or null when the
 * archive holds it (the count is on its row).
 */
export function changesThrough(doc: Y.Doc, index: number): number | null {
  const held = currentTotals(doc);
  if (held === null) return 0;
  const i = index - archivedCount(doc);
  if (i < 0) return null;
  return held.changes[Math.min(i, held.changes.length - 1)];
}
