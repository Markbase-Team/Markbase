// The changes an agent made and nobody has accepted, one line each, as the
// change card shows them (./apps/changes-app): the old words struck out and
// the new ones marked inside the line, the way the editor draws them. The
// comparing is done here, on the server, so the card only draws.

import type * as Y from "yjs";
import { quoteAsRead } from "./anchors";
import { getMarkdown } from "./crdt";
import { diffTokens, isRewritten, type DiffSegment } from "./diff";
import type { EventActor } from "./doc-events";
import type { DocConflict } from "./dream";
import { unitsOf } from "./inline-changes";
import { revisionsOf, type RevisionKind } from "./revisions";
import type { ownHistory } from "./versions";

/** One change nobody has accepted yet. Its id is good for the `base` beside it. */
export interface ChangeLine {
  id: string;
  kind: RevisionKind;
  /** The line, its words in order: kept, `added` or `removed`. Empty when the whole line is gone (`removed` has it). */
  parts: DiffSegment[];
  /** The lines that are gone, one text each; null for a line that is there. */
  removed: string[] | null;
  by: EventActor[];
  /** The documents that contradict this line, as far as the vault's dream has found. */
  conflicts: DocConflict[];
}

/** What one document's part of the card shows. */
export interface DocChangeLines {
  /** Which text the ids are good for: goes back with an accept or reject. */
  base: string;
  lines: ChangeLine[];
  /** Changes waiting in the document that `agent` had no hand in: not shown here. */
  others: number;
}

/** docs_showChanges' answer: the change card's whole input. */
export interface ChangesAnswer {
  documents: (DocChangeLines & { id: string; title: string; url: string })[];
  /** Asked for, and not the caller's to review: not there, or no edit access. */
  not_shown: string[];
}

/** Words kept beside a change where the line goes on unchanged. */
const CONTEXT = 12;
/** The most words shown of one passage put in or taken out. */
const PASSAGE = 60;

const words = (text: string): string[] => text.match(/^\s+|\S+\s*/g) ?? [];
const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, " ");
const firstOf = (text: string, n: number): string => (words(text).length > n ? `${words(text).slice(0, n).join("").trimEnd()} …` : text);

/** A line short enough to read at a glance: far from a change, its words give way to "…". */
function shortened(parts: readonly DiffSegment[]): DiffSegment[] {
  return parts.map((p, i) => {
    const value = oneLine(p.value);
    if (p.added || p.removed || parts.length === 1) return { ...p, value: firstOf(value, PASSAGE) };
    const all = words(value);
    const before = i > 0 ? CONTEXT : 0;
    const after = i < parts.length - 1 ? CONTEXT : 0;
    if (all.length <= before + after + 1) return { ...p, value };
    return { ...p, value: `${all.slice(0, before).join("")}… ${after ? all.slice(-after).join("") : ""}` };
  });
}

/** A line's words in order. Mostly other words than before: the old line whole, then the new one, as the editor shows it. */
function partsOf(was: string | null, now: string): DiffSegment[] {
  if (was === null) return [{ value: now, added: true }];
  const segments = diffTokens(was, now);
  if (isRewritten(was, now, segments)) return [{ value: `${was} `, removed: true }, { value: now, added: true }];
  return segments;
}

/** Whose change it is to the person it is shown to: "Jessie's Claude" is Claude to Jessie. */
function namedFor(viewer: string, by: EventActor): EventActor {
  const own = `${viewer}'s `;
  const tool = by.agent && by.name.startsWith(own) ? by.name.slice(own.length) : null;
  return tool && tool !== "agent" ? { ...by, name: tool } : by;
}

/**
 * The changes waiting for `viewer` that `agent` had a hand in, by the name
 * versions credit it with. With no agent (a person asks), all of them.
 */
export function changeLines(doc: Y.Doc, viewer: string, agent: string | null, versions?: ReturnType<typeof ownHistory>): DocChangeLines {
  const { revisions, base, changes } = revisionsOf(doc, viewer, versions);
  const units = unitsOf(getMarkdown(doc));
  const mine = agent === null ? revisions : revisions.filter((r) => r.by.some((a) => a.name === agent));
  const lines = mine.map((r): ChangeLine => {
    const at = Number(r.id.slice(1));
    const by = r.by.map((a) => namedFor(viewer, a));
    if (r.now === null) {
      const texts = changes.removed.find((run) => run.before === at)?.texts ?? [r.was ?? ""];
      return { id: r.id, kind: r.kind, parts: [], removed: texts.map((t) => firstOf(oneLine(t), PASSAGE)), by, conflicts: [] };
    }
    const unit = changes.units.find((u) => u.index === at);
    const text = units[at]?.text ?? "";
    // A picture or a rule has no words: its markdown says what it is.
    const parts = text || unit?.was ? partsOf(unit?.was ?? null, text) : partsOf(r.was, r.now);
    return { id: r.id, kind: r.kind, parts: shortened(parts), removed: null, by, conflicts: [] };
  });
  return { base, lines, others: revisions.length - mine.length };
}

/** Each line with the conflicts whose passage it is part of, their quotes as they read. */
export function withConflicts(lines: readonly ChangeLine[], conflicts: readonly DocConflict[], markdown: string): ChangeLine[] {
  const units = unitsOf(markdown);
  const read = conflicts.map((c) => ({ ...c, quote: quoteAsRead(c.quote), other: { ...c.other, quote: quoteAsRead(c.other.quote) } }));
  return lines.map((line) => {
    const text = line.removed ? "" : (units[Number(line.id.slice(1))]?.text ?? "");
    return { ...line, conflicts: text ? read.filter((c) => c.quote !== "" && (text.includes(c.quote) || c.quote.includes(text))) : [] };
  });
}
