// Track changes: what of a document has been accepted, kept in its Y.Doc.
//
//   Y.Doc
//   ├── "source"   : Y.Text   the markdown, every edit in it at once
//   ├── "versions" : Y.Array  who wrote what, when
//   └── "review"   : Y.Map    { accepted, since, tracking }
//
// An edit takes effect at once, like any edit. What makes it a revision is
// that the text differs from `accepted`, block by block, until someone accepts
// it (copies it into `accepted`) or rejects it (writes `accepted` back over
// it). revisions.ts works the revisions out; this file only keeps the state,
// and is called by appendVersion, the one place every writer records a version.
//
// In the CRDT for the reason the versions are: it travels with the document,
// to the browser, the server and the desktop's synced vault alike.

import * as Y from "yjs";
import { diff3Merge } from "node-diff3";
import { withFrontmatterOf } from "./markdown";

const REVIEW_KEY = "review";

/** diff3Merge's answer: lines both sides agree on, or a clash with `b` the side merged in. */
type Region = { ok: string[] } | { conflict: { a: string[]; o: string[]; b: string[] } };

export interface ReviewState {
  /** The text as last accepted. Its frontmatter follows the document's: properties are not tracked. */
  accepted: string;
  /** The version the pending revisions are worked out from: who touched a block, since then. */
  since: number;
  /** Whether an edit becomes a revision. On unless someone turned it off. */
  tracking: boolean;
}

function reviewMap(doc: Y.Doc): Y.Map<string | number | boolean> {
  return doc.getMap<string | number | boolean>(REVIEW_KEY);
}

/** The document's review state; null for a document no version has been recorded in since tracking existed. */
export function readReview(doc: Y.Doc): ReviewState | null {
  const map = reviewMap(doc);
  const accepted = map.get("accepted");
  const since = map.get("since");
  if (typeof accepted !== "string" || typeof since !== "number") return null;
  return { accepted, since, tracking: map.get("tracking") !== false };
}

/** Write some of the review state, in one transaction. */
export function writeReview(doc: Y.Doc, patch: Partial<ReviewState>): void {
  const map = reviewMap(doc);
  doc.transact(() => {
    if (patch.accepted !== undefined) map.set("accepted", patch.accepted);
    if (patch.since !== undefined) map.set("since", patch.since);
    if (patch.tracking !== undefined) map.set("tracking", patch.tracking);
  });
}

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

/**
 * A version is being recorded: `next` follows `previous`, version
 * `previousIndex` (null: `next` is the first). Keeps the review state in step.
 *
 * - No state yet: start it. The first version is the document as made, not a
 *   revision. A later one starts from the version before it, so a document's
 *   old history does not all show up as revisions the first time it is edited.
 * - Tracking off: the edit goes into `accepted` too, so it is no revision; the
 *   ones already pending stay.
 * - Always: `accepted` takes the frontmatter of `next`.
 */
export function noteVersion(doc: Y.Doc, previous: string, next: string, previousIndex: number | null): void {
  const review = readReview(doc);
  if (!review) {
    if (previousIndex === null) writeReview(doc, { accepted: next, since: 0, tracking: true });
    else writeReview(doc, { accepted: withFrontmatterOf(previous, next), since: previousIndex, tracking: true });
    return;
  }
  const folded = review.tracking ? review.accepted : foldEdit(previous, review.accepted, next);
  const accepted = withFrontmatterOf(folded, next);
  if (accepted !== review.accepted) writeReview(doc, { accepted });
}
