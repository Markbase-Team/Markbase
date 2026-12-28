import type * as Y from "yjs";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { editsAfter, markdownToDoc, versionCount, type WholeEdit } from "@markbase/shared/docs";

// Where in the open document the edits that arrive landed. An edit arrives as
// a new version (live-writers.ts) with the text on either side of it, so the
// place is worked out from the edit itself, not guessed from what the editor
// was showing: two agents' edits that arrive in one update are two places.

/** Call `heard` with the edits of each update that brings any, and whether they came live. */
export function watchEdits(doc: Y.Doc, heard: (edits: WholeEdit[], live: boolean) => void): () => void {
  const versions = doc.getArray("versions");
  let last = versionCount(doc) - 1;
  // After every observer has run: the editor shows the new text by then, and nothing has been painted.
  const onDone = (tr: Y.Transaction): void => {
    if (!tr.changed.has(versions as never)) return;
    const fresh = editsAfter(doc, last);
    if (fresh.length === 0) return;
    last = fresh[fresh.length - 1].index;
    heard(fresh, tr.origin === "remote");
  };
  doc.on("afterTransaction", onDone);
  return () => doc.off("afterTransaction", onDone);
}

/** What differs between two documents: from `from` (in the old one), what ended at `oldTo` now ends at `to`. */
export interface Change {
  from: number;
  oldTo: number;
  to: number;
}

function changeBetween(before: PMNode, after: PMNode): Change | null {
  const from = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (from === null || end === null) return null;
  // "aa" to "aaa": the same letters count from both ends.
  const overlap = Math.max(0, from - Math.min(end.a, end.b));
  return { from, oldTo: end.a + overlap, to: end.b + overlap };
}

/**
 * Everything that differs between two documents, first to last. Two agents'
 * edits at either end of a page are two changes: as one, it would hold
 * everything in between.
 */
export function changesBetween(before: PMNode, after: PMNode): Change[] {
  const changes: Change[] = [];
  /** `atA` and `atB` are where the insides of `a` and `b` start. */
  const compare = (a: PMNode, b: PMNode, atA: number, atB: number): void => {
    if (a.eq(b)) return;
    if (a.isTextblock || b.isTextblock) {
      const c = changeBetween(a, b);
      if (c) changes.push({ from: atA + c.from, oldTo: atA + c.oldTo, to: atB + c.to });
      return;
    }
    for (const gap of gapsBetween(a.children, b.children)) {
      const olds = a.children.slice(gap.a, gap.aEnd);
      const news = b.children.slice(gap.b, gap.bEnd);
      let inA = atA + sizeOf(a.children.slice(0, gap.a));
      let inB = atB + sizeOf(b.children.slice(0, gap.b));
      if (olds.length === news.length && olds.every((child, i) => !child.isLeaf && child.sameMarkup(news[i]))) {
        olds.forEach((child, i) => {
          // Inside a child is one past its start.
          compare(child, news[i], inA + 1, inB + 1);
          inA += child.nodeSize;
          inB += news[i].nodeSize;
        });
        continue;
      }
      const c = changeBetween(a.copy(Fragment.from(olds)), b.copy(Fragment.from(news)));
      if (c) changes.push({ from: inA + c.from, oldTo: inA + c.oldTo, to: inB + c.to });
    }
  };
  compare(before, after, 0, 0);
  return changes;
}

const sizeOf = (nodes: readonly PMNode[]): number => nodes.reduce((n, node) => n + node.nodeSize, 0);

interface Gap {
  a: number;
  aEnd: number;
  b: number;
  bEnd: number;
}

/** Past this many pairs to compare, what is between the first and the last difference is one gap. */
const PAIRS = 40_000;

/** The runs of blocks that differ, between the ones both lists have in the same order. */
function gapsBetween(a: readonly PMNode[], b: readonly PMNode[]): Gap[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start].eq(b[start])) start++;
  let aEnd = a.length;
  let bEnd = b.length;
  while (aEnd > start && bEnd > start && a[aEnd - 1].eq(b[bEnd - 1])) (aEnd--, bEnd--);
  const rows = aEnd - start;
  const cols = bEnd - start;
  if (rows * cols > PAIRS) return [{ a: start, aEnd, b: start, bEnd }];
  // The longest run of blocks in common, from each pair on.
  const same = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => a[start + i].eq(b[start + j])));
  const longest = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) longest[i][j] = same[i][j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
  }
  const gaps: Gap[] = [];
  let i = 0;
  let j = 0;
  let from = { i, j };
  const close = (): void => {
    if (i > from.i || j > from.j) gaps.push({ a: start + from.i, aEnd: start + i, b: start + from.j, bEnd: start + j });
  };
  while (i < rows && j < cols) {
    if (same[i][j]) {
      close();
      from = { i: ++i, j: ++j };
    } else if (longest[i + 1][j] >= longest[i][j + 1]) i++;
    else j++;
  }
  i = rows;
  j = cols;
  close();
  return gaps;
}

/** A position before the changes, after them. */
export function carry(pos: number, changes: readonly Change[]): number {
  let by = 0;
  for (const c of changes) {
    if (pos <= c.from) break;
    if (pos < c.oldTo) return c.to;
    by = c.to - c.oldTo;
  }
  return pos + by;
}

/** A passage an agent just wrote. Empty (`from` is `to`) where it only took text out. */
export interface Place {
  who: string;
  from: number;
  to: number;
}

/**
 * Where each agent's edit stands in `shown`, the document on screen, in the
 * shared schema. An edit that changed several passages is a place for each:
 * the agent did not write what is between them.
 */
export function placesOf(edits: readonly WholeEdit[], shown: PMNode): Place[] {
  let places: Place[] = [];
  let text: string | null = null;
  let doc = shown;
  const step = (next: PMNode): Change[] => {
    const changes = changesBetween(doc, next);
    places = places.map((p) => ({ ...p, from: carry(p.from, changes), to: carry(p.to, changes) }));
    doc = next;
    return changes;
  };
  for (const e of edits) {
    if (e.before !== text) {
      const before = markdownToDoc(e.before);
      if (text === null) doc = before;
      else step(before);
    }
    const changes = step(markdownToDoc(e.after));
    text = e.after;
    if (!e.byAgent) continue;
    // A change starts where it did in the old text: the ones before it moved that.
    let by = 0;
    for (const c of changes) {
      places.push({ who: e.writer, ...wholeWords(doc, { from: c.from + by, to: c.to }) });
      by = c.to - c.oldTo;
    }
  }
  // What the person here typed since is not in any version yet.
  step(shown);
  return places;
}

/** The change out to whole words where it starts or ends inside one: "draft" to "daft" is a word written, not a letter gone. */
function wholeWords(doc: PMNode, { from, to }: Pick<Change, "from" | "to">): { from: number; to: number } {
  const beside = (pos: number): [string, string] => {
    const { parent, parentOffset } = doc.resolve(pos);
    if (!parent.isTextblock) return ["", ""];
    const text = (a: number, b: number) => parent.textBetween(a, b, "", "\ufffc");
    return [text(0, parentOffset), text(parentOffset, parent.content.size)];
  };
  const start = beside(from);
  const end = beside(to);
  return {
    from: from - (INSIDE.test(start[1]) || HALF.test(start[1]) ? (WORD_BEFORE.exec(start[0])?.[0].length ?? 0) : 0),
    to: to + (WORD_BEFORE.test(end[0]) ? (WORD_AFTER.exec(end[1])?.[0].length ?? 0) : 0),
  };
}

// Half an emoji is not a place to start or stop either.
const INSIDE = /^[A-Za-z0-9]/;
const HALF = /^[\udc00-\udfff]/;
const WORD_BEFORE = /(?:[A-Za-z0-9]+|[\ud800-\udbff])$/;
const WORD_AFTER = /^(?:[A-Za-z0-9]+|[\udc00-\udfff])/;
