// Track changes, Word style: an edit takes effect at once and stays marked as
// a revision until someone accepts it (it becomes the accepted text) or rejects
// it (the accepted text is written back over it). Everybody's edits are, people
// and agents alike, with one exception: what a person typed is no revision to
// that person. It is one to everybody else. So the revisions of a document
// are always worked out for someone, the `viewer`, by the name versions credit.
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
import { applyAnchoredEdit, type AnchoredEdit } from "./agent";
import { getMarkdown, setMarkdown } from "./crdt";
import { withFrontmatterOf } from "./markdown";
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
import { align, blocksOf, canSplice, foldUntracked, sourceOf, spliceRevisions } from "./review-blocks";
import { acceptWhole, mapAccepted, readReview, writeReview, type ReviewState } from "./review-state";
import { firstVersionOf } from "./history-totals";
import { recordEdits, unrecordedEdits } from "./typists";
import { ownHistory, versionContent, versionCount } from "./versions";

export { RevisionError } from "./review-blocks";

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
  // Only a changed block is asked who touched it, and that reads every version.
  const touches = changed.length > 0 ? (touchesSince(versions, review.since, markdown) ?? []) : [];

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

/** The review state, started now for a document that has none: what it says now is accepted. */
export function ensureReview(doc: Y.Doc): ReviewState {
  const review = readReview(doc);
  if (review) return review;
  const started = { accepted: getMarkdown(doc), since: Math.max(versionCount(doc) - 1, 0), tracking: true };
  writeReview(doc, started);
  return started;
}

/**
 * What `viewer` has accepted, and the versions to work their revisions out
 * from: `versions`, and one more for each edit nobody recorded yet.
 */
function viewFor(doc: Y.Doc, viewer: string | null, versions: readonly TimelineVersion[]): { review: ReviewState | null; versions: readonly TimelineVersion[] } {
  const review = readReview(doc, viewer);
  const count = versionCount(doc);
  if (!review || count === 0) return { review, versions };
  const all = [...versions];
  let { accepted } = review;
  let before = versionContent(doc, count - 1);
  for (const { author, text } of unrecordedEdits(doc)) {
    all.push({ index: count + all.length - versions.length, at: Date.now(), content: text, author: author ?? undefined });
    if (!review.tracking || (author !== null && author === viewer)) accepted = foldUntracked(before, accepted, text);
    before = text;
  }
  // Only the viewer touched it since it was accepted: theirs, from before they had an accepted text of their own.
  const markdown = getMarkdown(doc);
  const { revisions } = pendingRevisions({ versions: all, review: { ...review, accepted }, markdown });
  const own = revisions.filter((r) => r.by.every((a) => !a.agent && a.name === viewer)).map((r) => r.id);
  if (own.length > 0 && canSplice(accepted, markdown)) accepted = spliceRevisions(accepted, markdown, own, "accept");
  return { review: { ...review, accepted }, versions: all };
}

/**
 * What waits for `viewer` to accept or reject. The CRDT's own versions are
 * enough: they reach back to the review's `since` (version-archive.ts keeps
 * them, up to a cap). A reader that has read the archive passes the versions
 * since the viewer's own `since`. Who made the document (`first`) is version
 * 0's, wherever it is.
 */
export function revisionsOf(
  doc: Y.Doc,
  viewer: string | null,
  versions: readonly TimelineVersion[] = ownHistory(doc),
  first: VersionWriterAt | null = firstVersionOf(doc),
): PendingRevisions {
  const pending = pendingRevisions({ ...viewFor(doc, viewer, versions), markdown: getMarkdown(doc), first });
  return { ...pending, changes: { ...pending.changes, latest: versions.at(-1)?.index ?? null } };
}

/** The accepted text to change: `viewer`'s, with everything written so far recorded under its writer's name. */
function acceptedToChange(doc: Y.Doc, viewer: string | null): string {
  recordEdits(doc, unrecordedEdits(doc));
  ensureReview(doc);
  return viewFor(doc, viewer, ownHistory(doc)).review!.accepted;
}

/** Accept revisions, as `viewer` sees them, for everyone: their text becomes the accepted text. "all": everything the document says now. */
export function acceptRevisions(doc: Y.Doc, ids: readonly string[] | "all", viewer: string | null): void {
  doc.transact(() => {
    const accepted = acceptedToChange(doc, viewer);
    const markdown = getMarkdown(doc);
    if (ids === "all") {
      acceptWhole(doc, markdown, Math.max(versionCount(doc) - 1, 0));
      return;
    }
    // Refuses an id the viewer does not see. Someone else's accepted text may not need one of theirs.
    spliceRevisions(accepted, markdown, ids, "accept");
    mapAccepted(doc, (text) => withFrontmatterOf(spliceRevisions(text, markdown, ids, "accept", true), markdown));
  });
}

/**
 * Make an edit a person has already decided on, so it does not wait to be
 * accepted. Only that edit: other changes nobody accepted yet stay as they
 * are. When the accepted text does not say the passage, or says it more than
 * once, the edit is one more revision to look at. Throws "Anchor not found"
 * when the document does not say it.
 */
export function applyAcceptedEdit(doc: Y.Doc, edit: AnchoredEdit): void {
  recordEdits(doc, unrecordedEdits(doc));
  ensureReview(doc);
  applyAnchoredEdit(doc, edit);
  mapAccepted(doc, (text) => {
    const parts = text.split(edit.quote);
    return parts.length === 2 ? parts.join(edit.insert) : text;
  });
}

/** Reject revisions, as `viewer` sees them: the accepted text goes back in their place, as an edit. "all": the whole accepted text. */
export function rejectRevisions(doc: Y.Doc, ids: readonly string[] | "all", viewer: string | null): void {
  const accepted = acceptedToChange(doc, viewer);
  const markdown = getMarkdown(doc);
  const next = ids === "all" ? accepted : spliceRevisions(accepted, markdown, ids, "reject");
  setMarkdown(doc, withFrontmatterOf(next, markdown));
}

/** Turn tracking on or off. Revisions already there stay either way. */
export function setTracking(doc: Y.Doc, on: boolean): void {
  recordEdits(doc, unrecordedEdits(doc));
  ensureReview(doc);
  writeReview(doc, { tracking: on });
}

/** The text as `viewer` has it accepted, with the document's frontmatter: what publishing it shows. */
export function acceptedMarkdown(doc: Y.Doc, viewer: string | null): string {
  const { review } = viewFor(doc, viewer, ownHistory(doc));
  const markdown = getMarkdown(doc);
  return review ? withFrontmatterOf(review.accepted, markdown) : markdown;
}
