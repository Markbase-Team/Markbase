import type * as Y from "yjs";
import type { Node as PMNode } from "@tiptap/pm/model";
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

/** What differs between two documents: from `from`, what ended at `oldTo` now ends at `to`. */
export interface Change {
  from: number;
  oldTo: number;
  to: number;
}

export function changeBetween(before: PMNode, after: PMNode): Change | null {
  const from = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (from === null || end === null) return null;
  // "aa" to "aaa": the same letters count from both ends.
  const overlap = Math.max(0, from - Math.min(end.a, end.b));
  return { from, oldTo: end.a + overlap, to: end.b + overlap };
}

/** A position before the change, after it. */
export function carry(pos: number, change: Change | null): number {
  if (!change || pos <= change.from) return pos;
  return pos >= change.oldTo ? pos + change.to - change.oldTo : change.to;
}

/** A passage an agent just wrote. Empty (`from` is `to`) where it only took text out. */
export interface Place {
  who: string;
  from: number;
  to: number;
}

/** Where each agent's edit stands in `shown`, the document on screen, in the shared schema. */
export function placesOf(edits: readonly WholeEdit[], shown: PMNode): Place[] {
  let places: Place[] = [];
  let text: string | null = null;
  let doc = shown;
  const step = (next: PMNode): Change | null => {
    const change = changeBetween(doc, next);
    places = places.map((p) => ({ ...p, from: carry(p.from, change), to: carry(p.to, change) }));
    doc = next;
    return change;
  };
  for (const e of edits) {
    if (e.before !== text) {
      const before = markdownToDoc(e.before);
      if (text === null) doc = before;
      else step(before);
    }
    const change = step(markdownToDoc(e.after));
    text = e.after;
    if (change && e.byAgent) places.push({ who: e.writer, ...wholeWords(doc, change) });
  }
  // What the person here typed since is not in any version yet.
  step(shown);
  return places;
}

/** The change out to whole words where it starts or ends inside one: "draft" to "daft" is a word written, not a letter gone. */
function wholeWords(doc: PMNode, { from, to }: Change): { from: number; to: number } {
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
