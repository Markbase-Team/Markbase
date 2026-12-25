// Who is writing in a document right now, and what each of them just did.
//
// Read from the versions the document carries: every edit made through the API
// is one, with its writer and its time, so whoever has the document open can
// tell who is live with no presence service, and an agent that never holds a
// connection still counts. "Live" is then an exact claim: it wrote here within
// the last LIVE_FOR_MS. One that reads, thinks or is about to write is known
// only while someone listens: that is agent-activity.ts.

import type * as Y from "yjs";
import { currentTotals } from "./history-totals";
import { archivedCount, contentsOf, storedVersions, versionCreditText, type VersionEntry } from "./versions";

/** How long after its last edit a writer still counts as live. An agent thinks for a while between two. */
export const LIVE_FOR_MS = 2 * 60_000;

/** One edit, as a live view tells it. */
export interface Move {
  /** The version's index in the document's whole history. */
  index: number;
  at: number;
  writer: string;
  /** What the edit replaced, and with what: the first place it changed, or empty. */
  was: string;
  now: string;
}

/** One recorded edit with the whole text on either side of it. */
export interface WholeEdit {
  index: number;
  at: number;
  writer: string;
  /** Whether an agent made it, and nobody else had a hand in it. */
  byAgent: boolean;
  before: string;
  after: string;
}

/** The edits recorded after version `after` that the document still holds, oldest first, with the text around each. */
export function editsAfter(doc: Y.Doc, after: number): WholeEdit[] {
  const base = archivedCount(doc);
  const entries = storedVersions(doc);
  const first = Math.max(after + 1 - base, 0);
  if (first >= entries.length) return [];
  // Each text is built from the one before it, back to one stored whole.
  let from = Math.max(first - 1, 0);
  while (from > 0 && entries[from].full === undefined) from--;
  const texts = contentsOf(entries.slice(from));
  return entries.slice(first).flatMap((entry, i) => {
    const credit = entry as VersionEntry;
    const writer = versionCreditText(credit);
    if (writer === null || base + first + i === 0) return [];
    const at = first + i - from;
    const byAgent = (credit.agents?.length ?? 0) > 0 && !credit.mixed;
    return [{ index: base + first + i, at: entry.at, writer, byAgent, before: at > 0 ? texts[at - 1] : texts[at], after: texts[at] }];
  });
}

/** The edits recorded after version `after` that the document still holds, oldest first. */
export function movesAfter(doc: Y.Doc, after: number): Move[] {
  return editsAfter(doc, after).map((e) => ({ index: e.index, at: e.at, writer: e.writer, ...firstChange(e.before, e.after) }));
}

/** The first words that differ between two texts; a table's cells are words too. */
function firstChange(before: string, after: string): { was: string; now: string } {
  const a = before.split("\n");
  const b = after.split("\n");
  let line = 0;
  while (line < a.length && line < b.length && a[line] === b[line]) line++;
  // A line put in, or taken out, not changed.
  if (a.length < b.length && a[line] === b[line + 1]) return { was: "", now: words(b[line]).join(" ") };
  if (a.length > b.length && a[line + 1] === b[line]) return { was: words(a[line]).join(" "), now: "" };
  const was = words(a[line] ?? "");
  const now = words(b[line] ?? "");
  let start = 0;
  while (start < was.length && start < now.length && was[start] === now[start]) start++;
  let end = 0;
  while (end < was.length - start && end < now.length - start && was.at(-1 - end) === now.at(-1 - end)) end++;
  return { was: was.slice(start, was.length - end).join(" "), now: now.slice(start, now.length - end).join(" ") };
}

const words = (line: string): string[] => line.split(/[\s|]+/).filter(Boolean);

export interface LiveWriter {
  name: string;
  /** Its name without the team's sign. */
  short: string;
  team: string | null;
  lastAt: number;
  moves: number;
}

export interface LiveTeam {
  sign: string;
  live: number;
  /** How many times the sign stands in the document's tables: on a board, the squares the team holds. */
  held: number;
}

export interface LiveView {
  writers: LiveWriter[];
  /** The teams of the writers, the one that holds the most first. */
  teams: LiveTeam[];
}

/** The emoji a name starts with ("🟥 Blaze 07"): writers with the same one are a team. */
export function teamOf(name: string): string | null {
  return /^\p{Extended_Pictographic}\uFE0F?/u.exec(name)?.[0] ?? null;
}

/** The signs of the teams these moves were made by. */
export function teamsIn(moves: readonly Move[]): string[] {
  return [...new Set(moves.flatMap((m) => teamOf(m.writer) ?? []))];
}

/** The signs of the teams that wrote the lines the document has now, however long ago (its line credit). */
export function teamsWithLines(doc: Y.Doc): string[] {
  const owners = currentTotals(doc)?.owners ?? [];
  return [...new Set(owners.flatMap((o) => o.agents.flatMap((name) => teamOf(name) ?? [])))];
}

/**
 * Who is live at `now`, from the moves seen so far. `text` is the document as
 * it stands. `known` are teams seen before `moves` begin: a team that has gone
 * quiet still holds what it holds.
 */
export function liveView(moves: readonly Move[], text: string, now: number, known: Iterable<string> = []): LiveView {
  const writers = new Map<string, LiveWriter>();
  const signs = new Set<string>([...known, ...teamsIn(moves)]);
  for (const m of moves) {
    const team = teamOf(m.writer);
    if (now - m.at > LIVE_FOR_MS) continue;
    const seen = writers.get(m.writer);
    if (seen) {
      seen.moves++;
      seen.lastAt = Math.max(seen.lastAt, m.at);
    } else {
      writers.set(m.writer, { name: m.writer, short: team ? m.writer.slice(team.length).trim() : m.writer, team, lastAt: m.at, moves: 1 });
    }
  }
  const all = [...writers.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const tables = text.split("\n").filter((l) => l.trimStart().startsWith("|")).join("\n");
  const teams = [...signs]
    .map((sign) => ({ sign, live: all.filter((w) => w.team === sign).length, held: tables.split(sign).length - 1 }))
    .sort((a, b) => b.held - a.held || a.sign.localeCompare(b.sign));
  return { writers: all, teams };
}
