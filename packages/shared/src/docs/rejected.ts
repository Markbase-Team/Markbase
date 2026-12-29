// What people rejected on a page the dream writes, kept with the page.
//
// The dream writes its pages again and again, and has no memory of a change
// somebody undid. So the page keeps it: the line as it stands, and what it was
// not to become. The next dream's text loses that change, however it is worded
// this time, until a document the line rests on has changed.

import * as Y from "yjs";
import { align, blocksOf, sourceOf, takeBlocks } from "./review-blocks";
import { readReviewNote, writeReviewNote } from "./review-state";

/** One line's change that was rejected. `was`: null when it added the line. `now`: null when it took it out. */
export interface RejectedChange {
  was: string | null;
  now: string | null;
  /** When, ISO. */
  at: string;
}

const KEY = "rejected";
/** Kept on one page, the newest. */
const MOST = 200;
/** A citation: the document, and the words it is quoted for. */
const CITATION = /\]\(([0-9a-f-]{36})\)(?::\s*"([^"]*)")?/gi;

const citations = (text: string | null) => [...(text ?? "").matchAll(CITATION)].map((m) => ({ doc: m[1].toLowerCase(), key: `${m[1].toLowerCase()} ${m[2] ?? ""}` }));

/** The documents a rejected change rests on. */
export const sourcesOfChange = (change: Pick<RejectedChange, "was" | "now">): string[] => [...new Set([...citations(change.was), ...citations(change.now)].map((c) => c.doc))];

export function rejectedOn(doc: Y.Doc): RejectedChange[] {
  const kept = readReviewNote(doc, KEY);
  return kept === null ? [] : (JSON.parse(kept) as RejectedChange[]);
}

export function keepRejected(doc: Y.Doc, changes: readonly RejectedChange[]): void {
  writeReviewNote(doc, KEY, JSON.stringify(changes.slice(-MOST)));
}

/** Somebody rejected changes on this page: `before` is its text until then, `after` what it says now. */
export function noteRejected(doc: Y.Doc, before: string, after: string, at: string): void {
  const [had, has] = [blocksOf(before), blocksOf(after)];
  const { changed, removed } = align(has.units, had.units);
  const fresh: RejectedChange[] = [
    ...changed.map(({ c, a }) => ({ was: a === null ? null : sourceOf(has, a), now: sourceOf(had, c), at })),
    ...[...removed.values()].flat().map((a) => ({ was: sourceOf(has, a), now: null, at })),
  ];
  if (fresh.length === 0) return;
  const same = (a: RejectedChange, b: RejectedChange) => a.was === b.was && a.now === b.now;
  keepRejected(doc, [...rejectedOn(doc).filter((old) => !fresh.some((f) => same(f, old))), ...fresh]);
}

/** `next`, which would follow `now`, without the changes that were rejected before. */
export function withoutRejected(now: string, next: string, rejected: readonly RejectedChange[]): string {
  if (rejected.length === 0) return next;
  const [before, after] = [blocksOf(now), blocksOf(next)];
  if (!before.ranges || !after.ranges) return next;
  const stays = new Set(rejected.flatMap((r) => r.was ?? []));
  /** Is this line one that somebody did not want added, in these words or for the same quote? */
  const unwanted = (line: string) =>
    rejected.some((r) => {
      if (r.now === line) return true;
      const old = new Set(citations(r.was).map((c) => c.key));
      const wanted = new Set(citations(r.now).map((c) => c.key).filter((k) => !old.has(k)));
      return citations(line).some((c) => wanted.has(c.key));
    });
  const alignment = align(before.units, after.units);
  const refused = new Set(alignment.changed.filter(({ c, a }) => (a === null ? unwanted(sourceOf(after, c)) : stays.has(sourceOf(before, a)))).map((x) => x.c));
  const kept = new Set([...alignment.removed.values()].flat().filter((a) => stays.has(sourceOf(before, a))));
  if (refused.size + kept.size === 0) return next;
  return takeBlocks(before, after, alignment, { unit: (c) => !refused.has(c), removal: (a) => !kept.has(a) });
}
