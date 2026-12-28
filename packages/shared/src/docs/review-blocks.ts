// The accepted text and the current one, block by block: how their blocks line
// up, and the texts made by taking some of the differences and not others.
// revisions.ts works out and settles the revisions with it; review-state.ts
// takes the edits that are not tracked into the accepted text.

import { diffArrays } from "diff";
import { diff3Merge } from "node-diff3";
import { isAddedParagraph, unitsOf, type Unit, type UnitChangeKind } from "./inline-changes";
import { unitLineRanges, type LineRange } from "./markdown";

/** A revision id that does not name one, or blocks that cannot be found in the source. */
export class RevisionError extends Error {}

/** The units of a markdown text, each with the lines it sits on. */
export interface Blocks {
  units: Unit[];
  /** Null when the lines could not be matched to the units: splicing is not safe then. */
  ranges: LineRange[] | null;
  lines: string[];
}

export function blocksOf(markdown: string): Blocks {
  let units = unitsOf(markdown);
  const ranges = unitLineRanges(markdown);
  if (units.length === ranges.length + 1 && isAddedParagraph(units.at(-1))) units = units.slice(0, -1);
  return { units, ranges: units.length === ranges.length ? ranges : null, lines: markdown.split("\n") };
}

/** How the accepted units line up with the current ones. */
export interface Alignment {
  /** Units of the current text that differ from the accepted one, by index, with their accepted counterpart. */
  changed: { c: number; a: number | null; kind: UnitChangeKind }[];
  /** Accepted units that are gone, by the index of the current unit they sat before. Consecutive. */
  removed: Map<number, number[]>;
  /** Each current unit's accepted counterpart, null for one that is new. */
  aOf: (number | null)[];
}

const words = (t: string): string[] => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Words shared, as a share of both units' words: 1 the same words, 0 none in common. */
export function similarity(a: string, b: string): number {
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

/** Fewer words than this at the start of two units say nothing: "It is", "We have". */
const SAME_START = 3;

/**
 * Whether one unit goes on from the other's beginning: "Day one starts at
 * ten." and "Day one starts at eleven, so that nobody has to …". A short line
 * written out long shares few of all its words, and is one line still: at
 * least half of the shorter one is how both begin.
 */
export function startsAlike(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  let same = 0;
  while (same < x.length && x[same] === y[same]) same++;
  return same >= SAME_START && same * 2 >= Math.min(x.length, y.length);
}

const isItem = (u: Unit): boolean => /^\{"type":"(listItem|taskItem)"/.test(u.key);

/** A list item with nothing in it: no words, and no image or other block either. */
const isBlankItem = (u: Unit): boolean => isItem(u) && u.text === "" && !/"type":"(?!(listItem|taskItem|paragraph)")/.test(u.key);

/**
 * How the accepted units line up with the current ones. In a stretch that
 * differs, a removed unit and an added one pair, in order, only when they are
 * alike enough to be one unit reworded, or begin alike: a paragraph deleted by one person and
 * another written in its place by an agent are two revisions, not one. A list
 * item left without its words pairs with the item that had them: that is one
 * line emptied, not one removed and a blank one added.
 */
export function align(accepted: readonly Unit[], current: readonly Unit[]): Alignment {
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
      const kept = (i: number): boolean => add.slice(n + 1).some((later) => alike(rem[i], later));
      // Written out longer, or cut short, unless a later unit is that one reworded.
      if (k === -1) k = rem.findIndex((ai, i) => i >= r && startsAlike(accepted[ai].text, current[ci].text) && !kept(i));
      // Emptied: the next removed item, unless a later unit is that one reworded.
      if (k === -1 && r < rem.length && isBlankItem(current[ci]) && isItem(accepted[rem[r]]) && !kept(r)) k = r;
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
export function sourceOf(b: Blocks, i: number): string {
  return b.ranges ? b.lines.slice(b.ranges[i].start, endOf(b, i)).join("\n") : b.units[i].text;
}

/** diff3Merge's answer: lines both sides agree on, or a clash with `b` the side merged in. */
type Region = { ok: string[] } | { conflict: { a: string[]; o: string[]; b: string[] } };

/**
 * `ours` with the edit from `base` to `theirs` applied, line by line. Where the
 * edit overlaps a change of ours, the edit wins: the text it leaves is what the
 * document says now.
 */
export function foldEdit(base: string, ours: string, theirs: string): string {
  if (base === ours) return theirs;
  if (base === theirs) return ours;
  const regions = diff3Merge(ours.split("\n"), base.split("\n"), theirs.split("\n")) as Region[];
  return regions.map((r) => ("ok" in r ? r.ok : r.conflict.b).join("\n")).join("\n");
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

/** Which new sides a text being made takes: a changed or added unit's, by its index now, and a removal's, by the accepted unit's index. */
export interface Takes {
  unit: (c: number) => boolean;
  removal: (a: number, before: number) => boolean;
}

/**
 * The accepted text and the current one walked side by side, in the order they
 * are read, so several changes next to each other keep their order. Where the
 * two differ, `takes` says which side goes in; every unit's lines are copied
 * as written. "accept" writes into the accepted text, "reject" into the
 * current one: what neither changed is copied from there.
 */
function splice(accepted: Blocks, current: Blocks, { changed, removed, aOf }: Alignment, takes: Takes, way: "accept" | "reject"): string {
  if (!accepted.ranges || !current.ranges) throw new RevisionError("Its blocks could not be found in the text. Accept or reject them all instead.");
  const differs = new Set(changed.map((x) => x.c));
  const pieces: Piece[] = [];
  for (let c = 0; c <= current.units.length; c++) {
    for (const a of removed.get(c) ?? []) if (!takes.removal(a, c)) pieces.push({ from: accepted, index: a, a, c: null });
    if (c === current.units.length) break;
    const a = aOf[c];
    // A unit nobody changed is copied from the text being changed: the same words may be written another way in the other.
    const fromNew = differs.has(c) ? takes.unit(c) : way === "reject";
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

/** Whether revisions between the two texts can be taken one by one. */
export function canSplice(acceptedText: string, markdown: string): boolean {
  return blocksOf(acceptedText).ranges !== null && blocksOf(markdown).ranges !== null;
}

/** `before` with some of the blocks `now` changed: the ones `takes` names. */
export function takeBlocks(before: Blocks, now: Blocks, alignment: Alignment, takes: Takes): string {
  return splice(before, now, alignment, takes, "accept");
}

/**
 * The text `ids` turn into, one way or the other. "accept": the accepted text
 * takes those revisions. "reject": the current text loses them. An id that
 * names no revision is refused, or with `lenient` passed over.
 */
export function spliceRevisions(acceptedText: string, markdown: string, ids: readonly string[], way: "accept" | "reject", lenient = false): string {
  const accepted = blocksOf(acceptedText);
  const current = blocksOf(markdown);
  const alignment = align(accepted.units, current.units);
  const known = new Set([...alignment.changed.map((x) => `u${x.c}`), ...[...alignment.removed.keys()].map((c) => `r${c}`)]);
  const unknown = ids.find((id) => !known.has(id));
  if (unknown !== undefined && !lenient && accepted.ranges && current.ranges) throw new RevisionError(`No revision ${unknown}. Read the document again for its revisions now.`);

  const named = new Set(ids);
  /** Whether a revision's new side is in the text being made. */
  const takesNew = (id: string): boolean => named.has(id) === (way === "accept");
  return splice(accepted, current, alignment, { unit: (c) => takesNew(`u${c}`), removal: (_, before) => takesNew(`r${before}`) }, way);
}

/**
 * The accepted text after an edit that is not tracked, from `previous` to
 * `next`: a person's own typing, as they see it, or any edit while tracking is off. It takes the
 * blocks the edit touched and no others. A block that already waited to be
 * accepted still does, the edit in it included: fixing a word in an agent's
 * paragraph is not accepting the paragraph. One the edit deleted waits no more.
 */
export function foldUntracked(previous: string, acceptedText: string, next: string): string {
  if (previous === next) return acceptedText;
  if (previous === acceptedText) return next;
  const accepted = blocksOf(acceptedText);
  const before = blocksOf(previous);
  const current = blocksOf(next);
  // Lines that cannot be matched to blocks: line by line, then.
  if (!accepted.ranges || !current.ranges) return foldEdit(previous, acceptedText, next);
  const edit = align(before.units, current.units);
  const waiting = align(accepted.units, before.units);
  const now = align(accepted.units, current.units);
  const touched = new Set(edit.changed.map((x) => x.c));
  const waited = new Set(waiting.changed.map((x) => x.c));
  const alreadyRemoved = new Set([...waiting.removed.values()].flat());
  const takes: Takes = {
    unit: (c) => {
      const was = edit.aOf[c];
      return touched.has(c) && (was === null || !waited.has(was));
    },
    removal: (a) => !alreadyRemoved.has(a),
  };
  // Nothing left waiting: the text as it stands, spacing included.
  if (now.changed.every((x) => takes.unit(x.c)) && [...now.removed.values()].flat().every((a) => takes.removal(a, 0))) return next;
  return takeBlocks(accepted, current, now, takes);
}
