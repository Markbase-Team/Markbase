import type { Doc as YDoc } from "yjs";
import { firstVersionOf, getMarkdown, pendingRevisions, readReview, type PendingRevisions, type Revision, type TimelineVersion, type VersionWriterAt } from "@markbase/shared/docs";
import { ownHistory } from "./doc-history";

/**
 * A document's pending revisions, worked out from its Y.Doc: its text, its
 * history and its review state. The CRDT's own versions are enough: they
 * reach back to the review's `since` (version-archive.ts keeps them, up to a
 * cap), and pending revisions are worked out from there. A reader that has
 * read the archive (timeline.ts) passes the versions since the review's
 * `since`. Who made the document (`first`) is version 0's, wherever it is.
 */
export function revisionsOf(
  doc: YDoc,
  versions: readonly TimelineVersion[] = ownHistory(doc),
  first: VersionWriterAt | null = firstVersionOf(doc),
): PendingRevisions {
  return pendingRevisions({ versions, review: readReview(doc), markdown: getMarkdown(doc), first });
}

/** The revisions as an answer gives them: the list, whether tracking is on, and the text their ids are good for. */
export interface RevisionsAnswer {
  revisions: Revision[];
  tracking: boolean;
  base: string;
}

export function revisionsAnswer(doc: YDoc): RevisionsAnswer {
  const { revisions, tracking, base } = revisionsOf(doc);
  return { revisions, tracking, base };
}
