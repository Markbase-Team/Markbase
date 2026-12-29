// Track changes: what of a document has been accepted, kept in its Y.Doc.
//
//   Y.Doc
//   ├── "source"   : Y.Text   the markdown, every edit in it at once
//   ├── "versions" : Y.Array  who wrote what, when
//   └── "review"   : Y.Map    { accepted, since, tracking, "typist:<name>": { accepted, since }, "note:<key>" }
//
// An edit takes effect at once, like any edit. What makes it a revision is
// that the text differs from `accepted`, block by block, until someone accepts
// it (copies it into `accepted`) or rejects it (writes `accepted` back over
// it). A person's own typing is no revision to them and is one to everybody
// else, so each person who types has an accepted text of their own, which
// their versions go into. revisions.ts works the revisions out; this file only
// keeps the state, and is called by appendVersion, the one place every writer
// records a version.
//
// In the CRDT for the reason the versions are: it travels with the document,
// to the browser, the server and the desktop's synced vault alike.

import * as Y from "yjs";
import { withFrontmatterOf } from "./markdown";
import { foldUntracked } from "./review-blocks";

const REVIEW_KEY = "review";
const TYPIST = "typist:";

/** An accepted text, and the version the revisions against it are worked out from: who touched a block, since then. */
export interface AcceptedText {
  /** The text as last accepted. Its frontmatter follows the document's: properties are not tracked. */
  accepted: string;
  since: number;
}

export interface ReviewState extends AcceptedText {
  /** Whether an edit becomes a revision. On unless someone turned it off. */
  tracking: boolean;
}

function reviewMap(doc: Y.Doc): Y.Map<string | number | boolean | AcceptedText> {
  return doc.getMap<string | number | boolean | AcceptedText>(REVIEW_KEY);
}

/**
 * The document's review state, as `viewer` has it when they typed in it; null
 * for a document no version has been recorded in since tracking existed.
 */
export function readReview(doc: Y.Doc, viewer: string | null = null): ReviewState | null {
  const map = reviewMap(doc);
  const accepted = map.get("accepted");
  const since = map.get("since");
  if (typeof accepted !== "string" || typeof since !== "number") return null;
  const own = viewer === null ? undefined : readTypists(doc).get(viewer);
  return { accepted, since, ...own, tracking: map.get("tracking") !== false };
}

/** The accepted text of each person who typed in the document, by name. */
function readTypists(doc: Y.Doc): Map<string, AcceptedText> {
  const map = reviewMap(doc);
  return new Map([...map.keys()].filter((k) => k.startsWith(TYPIST)).map((k) => [k.slice(TYPIST.length), map.get(k) as AcceptedText]));
}

/** Write some of the review state everyone shares, in one transaction. */
export function writeReview(doc: Y.Doc, patch: Partial<ReviewState>): void {
  const map = reviewMap(doc);
  doc.transact(() => {
    if (patch.accepted !== undefined) map.set("accepted", patch.accepted);
    if (patch.since !== undefined) map.set("since", patch.since);
    if (patch.tracking !== undefined) map.set("tracking", patch.tracking);
  });
}

function writeTypist(doc: Y.Doc, name: string, own: AcceptedText): void {
  reviewMap(doc).set(TYPIST + name, own);
}

/** Something else that has to travel with the review: what was rejected on a page of the dream's (rejected.ts). */
export const readReviewNote = (doc: Y.Doc, key: string): string | null => {
  const note = reviewMap(doc).get(`note:${key}`);
  return typeof note === "string" ? note : null;
};
export const writeReviewNote = (doc: Y.Doc, key: string, note: string): void => void reviewMap(doc).set(`note:${key}`, note);

/** Every accepted text: the shared one, and each person's own. */
export function acceptedTexts(doc: Y.Doc): string[] {
  const review = readReview(doc);
  return review ? [review.accepted, ...[...readTypists(doc).values()].map((own) => own.accepted)] : [];
}

/** Change every accepted text the same way: the shared one, and each person's own. */
export function mapAccepted(doc: Y.Doc, change: (accepted: string) => string): void {
  doc.transact(() => {
    const review = readReview(doc);
    if (!review) return;
    writeReview(doc, { accepted: change(review.accepted) });
    for (const [name, own] of readTypists(doc)) writeTypist(doc, name, { ...own, accepted: change(own.accepted) });
  });
}

/** Take the text of version `since` as accepted, for everyone. */
export function acceptWhole(doc: Y.Doc, accepted: string, since: number): void {
  doc.transact(() => {
    for (const name of readTypists(doc).keys()) reviewMap(doc).delete(TYPIST + name);
    writeReview(doc, { accepted, since });
  });
}

/**
 * A version is being recorded: `next` follows `previous`, version
 * `previousIndex` (null: `next` is the first). Keeps the review state in step.
 *
 * - No state yet: start it. The first version is the document as made, not a
 *   revision. A later one starts from the version before it, so a document's
 *   old history does not all show up as revisions the first time it is edited.
 * - Tracking off: the edit goes into every accepted text, so it is no
 *   revision; the ones already pending stay.
 * - Typed by a person (`typist`): it goes into their own accepted text.
 * - Always: `accepted` takes the frontmatter of `next`.
 */
export function noteVersion(doc: Y.Doc, previous: string, next: string, previousIndex: number | null, typist: string | null): void {
  if (previousIndex === null) {
    if (!readReview(doc)) writeReview(doc, { accepted: next, since: 0, tracking: true });
    return;
  }
  if (!readReview(doc)) writeReview(doc, { accepted: previous, since: previousIndex, tracking: true });
  const { accepted, tracking } = readReview(doc)!;
  if (!tracking) mapAccepted(doc, (text) => foldUntracked(previous, text, next));
  else if (typist !== null) {
    const own = readReview(doc, typist)!;
    const folded = foldUntracked(previous, own.accepted, next);
    // Nothing of anyone else's waits for them: their revisions start from here.
    writeTypist(doc, typist, { accepted: folded, since: folded === next ? previousIndex + 1 : own.since });
  }
  const shared = withFrontmatterOf(readReview(doc)!.accepted, next);
  if (shared !== accepted) writeReview(doc, { accepted: shared });
}
