// Track changes: what of a document has been accepted, kept in its Y.Doc.
//
//   Y.Doc
//   ├── "source"   : Y.Text   the markdown, every edit in it at once
//   ├── "versions" : Y.Array  who wrote what, when
//   └── "review"   : Y.Map    { accepted, since, tracking, folded, foldedAt }
//
// An edit takes effect at once. A person's own goes into `accepted` as its
// version is recorded; an agent's does not. What makes an edit a revision is
// that the text differs from `accepted`, block by block, until someone accepts
// it (copies it into `accepted`) or rejects it (writes `accepted` back over
// it). revisions.ts works the revisions out; this file only keeps the state,
// and is called by appendVersion, the one place every writer records a version.
//
// In the CRDT for the reason the versions are: it travels with the document,
// to the browser, the server and the desktop's synced vault alike.

import * as Y from "yjs";
import { withFrontmatterOf } from "./markdown";
import { foldUntracked } from "./review-blocks";

const REVIEW_KEY = "review";

export interface ReviewState {
  /** The text as last accepted. Its frontmatter follows the document's: properties are not tracked. */
  accepted: string;
  /** The version the pending revisions are worked out from: who touched a block, since then. */
  since: number;
  /** Whether an agent's edit becomes a revision. On unless someone turned it off. */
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

const FOLDED = "folded";
const FOLDED_AT = "foldedAt";

/**
 * The text `accepted` was brought up to date with after the last version, when
 * someone accepted a revision while other text was not recorded yet. Null when
 * that is the last version's own. It is good only while the document has
 * `count` versions: a client that does not know of it leaves it behind.
 */
export function readFoldedText(doc: Y.Doc, count: number): string | null {
  const map = reviewMap(doc);
  const text = map.get(FOLDED);
  return typeof text === "string" && map.get(FOLDED_AT) === count ? text : null;
}

export function writeFoldedText(doc: Y.Doc, text: string, count: number): void {
  const map = reviewMap(doc);
  doc.transact(() => {
    map.set(FOLDED, text);
    map.set(FOLDED_AT, count);
  });
}

function clearFoldedText(doc: Y.Doc): void {
  const map = reviewMap(doc);
  if (!map.has(FOLDED)) return;
  map.delete(FOLDED);
  map.delete(FOLDED_AT);
}

/**
 * A version is being recorded: `next` follows `previous`, version
 * `previousIndex` (null: `next` is the first). Keeps the review state in step.
 *
 * - No state yet: start it. The first version is the document as made, not a
 *   revision. A later one starts from the version before it, so a document's
 *   old history does not all show up as revisions the first time it is edited.
 * - Not tracked (`byPerson`, or tracking is off): the edit goes into `accepted`
 *   too, so it is no revision; the ones already pending stay.
 * - Always: `accepted` takes the frontmatter of `next`.
 */
export function noteVersion(doc: Y.Doc, previous: string, next: string, previousIndex: number | null, byPerson: boolean): void {
  const review = readReview(doc);
  if (!review) {
    if (previousIndex === null) writeReview(doc, { accepted: next, since: 0, tracking: true });
    else writeReview(doc, { accepted: byPerson ? next : withFrontmatterOf(previous, next), since: previousIndex, tracking: true });
    return;
  }
  const from = (previousIndex === null ? null : readFoldedText(doc, previousIndex + 1)) ?? previous;
  const folded = review.tracking && !byPerson ? review.accepted : foldUntracked(from, review.accepted, next);
  const accepted = withFrontmatterOf(folded, next);
  if (accepted !== review.accepted) writeReview(doc, { accepted });
  clearFoldedText(doc);
}
