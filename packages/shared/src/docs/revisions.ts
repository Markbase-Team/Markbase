// Track changes, Word style: every edit takes effect at once and stays marked
// as a revision, for everyone and its author too, until someone accepts it
// (it becomes the accepted text) or rejects it (the accepted text is written
// back over it).
//
// A revision is a change unit (a top-level block, or one item of a top-level
// list) whose text differs from the accepted text (review-state.ts). Who made
// it and when come from the versions since the review's `since`, counting only
// what came after the unit last read as accepted: accept a line, change it
// again, and only the second change is the revision.
//
// Accepting and rejecting splice the markdown source line by line, never
// re-serialize it: the markdown is stored as written (crdt.ts), and writing a
// whole document back from its parse would reformat lines nobody touched.

import * as Y from "yjs";
import { diffArrays } from "diff";
import { applyAnchoredEdit, type AnchoredEdit } from "./agent";
import { getMarkdown, setMarkdown } from "./crdt";
import { unitLineRanges, withFrontmatterOf, type LineRange } from "./markdown";
import { versionActor, type EventActor, type TimelineVersion } from "./doc-events";
import {
  createdOf,
  isChurn,
  modeOf,
  plainTouch,
  touchesSince,
  uniqueActors,
  unitsOf,
  type ChangeTouch,
  type InlineChanges,
  type KeyedTouch,
  type RemovedRun,
  type Unit,
  type UnitChange,
  type UnitChangeKind,
  type VersionWriterAt,
} from "./inline-changes";
import { readReview, writeReview, type ReviewState } from "./review-state";
import { versionCount } from "./versions";

export type RevisionKind = UnitChangeKind | "removed";

/** One revision as the API gives it: what it was and is, in markdown, and who made it, when. */
export interface Revision {
  /** `u<index>` for a unit of the current text, `r<index>` for units removed before it. Good for this version only. */
  id: string;
  kind: RevisionKind;
  /** The accepted markdown; null when the revision added it. */
  was: string | null;
  /** The markdown now; null when the revision removed it. */
  now: string | null;
  /** When it was last changed. */
  at: string;
  /** Who changed it, in the order they first did. */
  by: EventActor[];
  /** How many versions changed it. */
  edits: number;
}

export interface PendingRevisions {
  tracking: boolean;
  /** Which text the ids are good for: send it back with an accept or reject. */
  base: string;
  /** For the editor's marks, counted from the accepted text. */
  changes: InlineChanges;
  revisions: Revision[];
  /** Each changed unit's history, by its index, for the popover that asks. */
  history: Map<number, ChangeTouch[]>;
}

/** A revision id that does not name one, or blocks that cannot be found in the source. */
export class RevisionError extends Error {}

/** The units of a markdown text, each with the lines it sits on. */
interface Blocks {
  units: Unit[];
  /** Null when the lines could not be matched to the units: splicing is not safe then. */
  ranges: LineRange[] | null;
  lines: string[];
}

/** The key of the empty paragraph the parser adds after a text that ends in anything else. */
const TRAILING = unitsOf("")[0]?.key;

function blocksOf(markdown: string): Blocks {
  let units = unitsOf(markdown);
  const ranges = unitLineRanges(markdown);
  if (units.length === ranges.length + 1 && units.at(-1)?.key === TRAILING) units = units.slice(0, -1);
  return { units, ranges: units.length === ranges.length ? ranges : null, lines: markdown.split("\n") };
}

/** How the accepted units line up with the current ones. */
interface Alignment {
  /** Units of the current text that differ from the accepted one, by index, with their accepted counterpart. */
  changed: { c: number; a: number | null; kind: UnitChangeKind }[];
  /** Accepted units that are gone, by the index of the current unit they sat before. Consecutive. */
  removed: Map<number, number[]>;
  /** Each current unit's accepted counterpart, null for one that is new. */
  aOf: (number | null)[];
}

/** Words shared, as a share of both units' words: 1 the same words, 0 none in common. */
export function similarity(a: string, b: string): number {
  const words = (t: string): string[] => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const x = words(a);
  const y = words(b);
  if (x.length + y.length === 0) return 1;
  const left = new Map<string, number>();
  for (const w of x) left.set(w, (left.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of y) {
    const n = left.get(w) ?? 0;
    if (n > 0) {
      common++;
      left.set(w, n - 1);
    }
  }
  return (2 * common) / (x.length + y.length);
}

/** Units at least this alike are one unit reworded; less, one removed and another added. */
const SAME_UNIT = 0.4;

const isItem = (u: Unit): boolean => /^\{"type":"(listItem|taskItem)"/.test(u.key);

/** A list item with nothing in it: no words, and no image or other block either. */
const isBlankItem = (u: Unit): boolean => isItem(u) && u.text === "" && !/"type":"(?!(listItem|taskItem|paragraph)")/.test(u.key);

/**
 * How the accepted units line up with the current ones. In a stretch that
 * differs, a removed unit and an added one pair, in order, only when they are
 * alike enough to be one unit reworded: a paragraph deleted by one person and
 * another written in its place by an agent are two revisions, not one. A list
 * item left without its words pairs with the item that had them: that is one
 * line emptied, not one removed and a blank one added.
 */
function align(accepted: readonly Unit[], current: readonly Unit[]): Alignment {
  const parts = diffArrays(accepted.map((u) => u.key), current.map((u) => u.key));
  const out: Alignment = { changed: [], removed: new Map(), aOf: [] };
  let a = 0;
  let c = 0;
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    if (!part.added && !part.removed) {
      for (let k = 0; k < part.value.length; k++) out.aOf[c++] = a++;
      continue;
    }
    const rem: number[] = [];
    const add: number[] = [];
    while (p < parts.length && (parts[p].added || parts[p].removed)) {
      for (let k = 0; k < parts[p].value.length; k++) (parts[p].removed ? rem : add).push(parts[p].removed ? a++ : c++);
      p++;
    }
    p--;
    let r = 0;
    const alike = (ai: number, ci: number): boolean => similarity(accepted[ai].text, current[ci].text) >= SAME_UNIT;
    for (const [n, ci] of add.entries()) {
      // The next removed unit alike enough; the ones skipped on the way were removed before this one.
      let k = rem.findIndex((ai, i) => i >= r && alike(ai, ci));
      // Emptied: the next removed item, unless a later unit is that one reworded.
      if (k === -1 && r < rem.length && isBlankItem(current[ci]) && isItem(accepted[rem[r]]) && !add.slice(n + 1).some((later) => alike(rem[r], later))) k = r;
      if (k === -1) {
        out.aOf[ci] = null;
        out.changed.push({ c: ci, a: null, kind: "added" });
        continue;
      }
      if (k > r) removedBefore(out, ci, rem.slice(r, k));
      const ai = rem[k];
      r = k + 1;
      out.aOf[ci] = ai;
      out.changed.push({ c: ci, a: ai, kind: accepted[ai].text === current[ci].text ? "format" : "changed" });
    }
    if (r < rem.length) removedBefore(out, c, rem.slice(r));
  }
  return out;
}

function removedBefore(out: Alignment, c: number, units: number[]): void {
  out.removed.set(c, [...(out.removed.get(c) ?? []), ...units]);
}

/** The last line of a unit that is not blank, plus one. */
function endOf(b: Blocks, i: number): number {
  const r = b.ranges![i];
  let e = r.end;
  while (e > r.start + 1 && b.lines[e - 1].trim() === "") e--;
  return e;
}

/** A unit's markdown; its words when its lines are not known. */
function sourceOf(b: Blocks, i: number): string {
  return b.ranges ? b.lines.slice(b.ranges[i].start, endOf(b, i)).join("\n") : b.units[i].text;
}

/**
 * A change the history does not have yet (typed a moment ago, its version not
 * recorded): now, by nobody named. Who made it is known once its version is.
 */
function unsavedTouch(versions: readonly TimelineVersion[], unit: Unit): KeyedTouch {
  return { version: (versions.at(-1)?.index ?? -1) + 1, at: new Date().toISOString(), actor: versionActor({}), text: unit.text, key: unit.key };
}

/** Who removed a unit: the version after the last one that had it, or nobody yet when that is the text now. */
function removerOf(versions: readonly TimelineVersion[], unit: Unit): KeyedTouch {
  for (let i = versions.length - 1; i >= 0; i--) {
    if (unitsOf(versions[i].content).some((u) => u.key === unit.key)) {
      const next = versions[i + 1];
      return next ? { version: next.index, at: new Date(next.at).toISOString(), actor: versionActor(next), text: unit.text, key: unit.key } : unsavedTouch(versions, unit);
    }
  }
  return unsavedTouch(versions, unit);
}

/**
 * A block's edits without the ones it came back from: typed and undone, or
 * changed and changed back. When an edit leaves the block as an earlier one
 * did, the edits after that one cancel out, and so does this one. The
 * versions stay in the history; the revision is only what is left.
 */
export function withoutRoundTrips(touches: readonly KeyedTouch[]): KeyedTouch[] {
  const kept: KeyedTouch[] = [];
  for (const t of touches) {
    const back = kept.findIndex((k) => k.key === t.key);
    if (back === -1) kept.push(t);
    else kept.length = back + 1;
  }
  return kept;
}

type RevisionsInput = {
  versions: readonly TimelineVersion[];
  review: ReviewState | null;
  markdown: string;
  /** Version 0, when `versions` do not start there (the server reads only the recent ones). */
  first?: VersionWriterAt | null;
};

/** What is not accepted yet, and who did it. A document with no review state has none. */
export function pendingRevisions(input: RevisionsInput): PendingRevisions {
  const { versions, review, markdown } = input;
  const created = createdOf(input.first === undefined ? versions[0] : input.first);
  const latest = versions.at(-1)?.index ?? null;
  const current = blocksOf(markdown);
  const history = new Map<number, ChangeTouch[]>();
  const none: InlineChanges = { mode: "none", since: review?.since ?? null, from: { kind: "review" }, latest, created, units: [], removed: [], total: current.units.length };
  const base = textFingerprint(markdown);
  if (!review) return { tracking: true, base, changes: none, revisions: [], history };

  const accepted = blocksOf(review.accepted);
  const { changed, removed: gone } = align(accepted.units, current.units);
  const touches = touchesSince(versions, review.since, markdown) ?? [];

  const units: UnitChange[] = [];
  const revisions: Revision[] = [];
  for (const { c, a, kind } of changed) {
    const all = touches[c] ?? [];
    // Only what came after the unit last read as accepted.
    const acceptedKey = a === null ? null : accepted.units[a].key;
    let from = 0;
    all.forEach((t, i) => {
      if (t.key === acceptedKey) from = i + 1;
    });
    const mine = withoutRoundTrips(all.slice(from));
    const hands = mine.length ? mine : [unsavedTouch(versions, current.units[c])];
    const authors = uniqueActors(hands.map((t) => t.actor));
    history.set(c, hands.map(plainTouch));
    units.push({ index: c, kind, was: a === null ? null : accepted.units[a].text, authors, edits: hands.length, churn: isChurn(authors, hands.length) });
    revisions.push({
      id: `u${c}`,
      kind,
      was: a === null ? null : sourceOf(accepted, a),
      now: sourceOf(current, c),
      at: hands.at(-1)!.at,
      by: authors,
      edits: hands.length,
    });
  }

  const removed: RemovedRun[] = [];
  for (const [before, list] of gone) {
    const hands = list.map((a) => removerOf(versions, accepted.units[a]));
    const authors = uniqueActors(hands.map((t) => t.actor));
    const at = hands.reduce((x, t) => (t.at > x ? t.at : x), hands[0].at);
    removed.push({ before, texts: list.map((a) => accepted.units[a].text), authors, at });
    revisions.push({ id: `r${before}`, kind: "removed", was: list.map((a) => sourceOf(accepted, a)).join("\n\n"), now: null, at, by: authors, edits: 1 });
  }
  removed.sort((x, y) => x.before - y.before);
  revisions.sort((x, y) => idOrder(x.id) - idOrder(y.id));

  const changes: InlineChanges = { ...none, mode: modeOf(units, removed), units, removed };
  return { tracking: review.tracking, base, changes, revisions, history };
}

/** A short mark of a text (FNV-1a), so an accept or reject can say which text its ids were read from. */
export function textFingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Revisions in the order they sit in the text: units removed before a unit come before it. */
function idOrder(id: string): number {
  return Number(id.slice(1)) * 2 + (id[0] === "u" ? 1 : 0);
}

/** One unit of a text being put together: whose lines it takes, and where it sits in each of the two texts. */
interface Piece {
  from: Blocks;
  index: number;
  /** Its index in the accepted text and in the current one; null where it is not. */
  a: number | null;
  c: number | null;
}

/** The line after the last one that is not blank: where the first unit of a text without any goes. */
function endOfText(b: Blocks): number {
  let e = b.lines.length;
  while (e > 0 && b.lines[e - 1].trim() === "") e--;
  return e;
}

/**
 * The lines between two units: as written where the two sit side by side, in
 * `target` first and then in `other`. Units that never met get a blank line,
 * unless both are list items: without one, a paragraph after an item would
 * become part of it.
 */
function gapBetween(x: Piece, y: Piece, target: Blocks, other: Blocks, accepted: Blocks): string[] {
  const at = (p: Piece, b: Blocks): number | null => (b === accepted ? p.a : p.c);
  const asIn = (p: Piece, b: Blocks): boolean => p.from.units[p.index].key === b.units[at(p, b)!].key;
  const beside = [target, other].filter((b) => at(x, b) !== null && at(y, b) === at(x, b)! + 1);
  const b = beside.find((t) => asIn(x, t) && asIn(y, t)) ?? beside.at(0);
  const gap = b ? b.lines.slice(endOf(b, at(x, b)!), b.ranges![at(y, b)!].start) : [];
  if (gap.length > 0 || (b && asIn(x, b) && asIn(y, b))) return gap;
  return isItem(x.from.units[x.index]) && isItem(y.from.units[y.index]) ? [] : [""];
}

/**
 * The text `ids` turn into, one way or the other. "accept": the accepted text
 * takes those revisions. "reject": the current text loses them. Both walk the
 * two texts side by side, in the order they are read, so several revisions
 * next to each other keep their order; every unit's lines are copied as
 * written.
 */
function spliceRevisions(acceptedText: string, markdown: string, ids: readonly string[], way: "accept" | "reject"): string {
  const accepted = blocksOf(acceptedText);
  const current = blocksOf(markdown);
  if (!accepted.ranges || !current.ranges) throw new RevisionError("Its blocks could not be found in the text. Accept or reject them all instead.");
  const { changed, removed, aOf } = align(accepted.units, current.units);
  const known = new Set([...changed.map((x) => `u${x.c}`), ...[...removed.keys()].map((c) => `r${c}`)]);
  const unknown = ids.find((id) => !known.has(id));
  if (unknown !== undefined) throw new RevisionError(`No revision ${unknown}. Read the document again for its revisions now.`);

  const named = new Set(ids);
  /** Whether a revision's new side is in the text being made. */
  const takesNew = (id: string): boolean => named.has(id) === (way === "accept");
  const pieces: Piece[] = [];
  for (let c = 0; c <= current.units.length; c++) {
    if (!takesNew(`r${c}`)) for (const a of removed.get(c) ?? []) pieces.push({ from: accepted, index: a, a, c: null });
    if (c === current.units.length) break;
    const a = aOf[c];
    // A unit nobody changed is copied from the text being changed: the same words may be written another way in the other.
    const fromNew = known.has(`u${c}`) ? takesNew(`u${c}`) : way === "reject";
    if (fromNew) pieces.push({ from: current, index: c, a, c });
    else if (a !== null) pieces.push({ from: accepted, index: a, a, c });
  }

  const [target, other] = way === "accept" ? [accepted, current] : [current, accepted];
  const last = target.units.length - 1;
  // What is above the first unit (the frontmatter) and below the last one stays.
  const head = target.lines.slice(0, last < 0 ? endOfText(target) : target.ranges![0].start);
  const tail = target.lines.slice(last < 0 ? endOfText(target) : endOf(target, last));
  const out = [...head];
  if (last < 0 && head.length > 0 && pieces.length > 0) out.push("");
  pieces.forEach((p, i) => {
    if (i > 0) out.push(...gapBetween(pieces[i - 1], p, target, other, accepted));
    out.push(...p.from.lines.slice(p.from.ranges![p.index].start, endOf(p.from, p.index)));
  });
  return [...out, ...tail].join("\n");
}

/** The review state, started now for a document that has none: what it says now is accepted. */
export function ensureReview(doc: Y.Doc): ReviewState {
  const review = readReview(doc);
  if (review) return review;
  const started = { accepted: getMarkdown(doc), since: Math.max(versionCount(doc) - 1, 0), tracking: true };
  writeReview(doc, started);
  return started;
}

/** Accept revisions: their text becomes the accepted text. "all": everything the document says now. */
export function acceptRevisions(doc: Y.Doc, ids: readonly string[] | "all"): void {
  const review = ensureReview(doc);
  const markdown = getMarkdown(doc);
  if (ids === "all") {
    writeReview(doc, { accepted: markdown, since: Math.max(versionCount(doc) - 1, 0) });
    return;
  }
  writeReview(doc, { accepted: withFrontmatterOf(spliceRevisions(review.accepted, markdown, ids, "accept"), markdown) });
}

/**
 * Make an edit a person has already decided on, so it does not wait to be
 * accepted. Only that edit: other changes nobody accepted yet stay as they
 * are. When the accepted text does not say the passage, or says it more than
 * once, the edit is one more revision to look at. Throws "Anchor not found"
 * when the document does not say it.
 */
export function applyAcceptedEdit(doc: Y.Doc, edit: AnchoredEdit): void {
  const { accepted } = ensureReview(doc);
  applyAnchoredEdit(doc, edit);
  const parts = accepted.split(edit.quote);
  if (parts.length === 2) writeReview(doc, { accepted: parts.join(edit.insert) });
}

/** Reject revisions: the accepted text goes back in their place, as an edit. "all": the whole accepted text. */
export function rejectRevisions(doc: Y.Doc, ids: readonly string[] | "all"): void {
  const review = ensureReview(doc);
  const markdown = getMarkdown(doc);
  const next = ids === "all" ? review.accepted : spliceRevisions(review.accepted, markdown, ids, "reject");
  setMarkdown(doc, withFrontmatterOf(next, markdown));
}

/** Turn tracking on or off. Revisions already there stay either way. */
export function setTracking(doc: Y.Doc, on: boolean): void {
  ensureReview(doc);
  writeReview(doc, { tracking: on });
}

/** The text as accepted, with the document's frontmatter: what publishing shows. */
export function acceptedMarkdown(doc: Y.Doc): string {
  const review = readReview(doc);
  const markdown = getMarkdown(doc);
  return review ? withFrontmatterOf(review.accepted, markdown) : markdown;
}
