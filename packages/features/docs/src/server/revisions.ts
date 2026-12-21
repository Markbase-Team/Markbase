import type { Doc as YDoc } from "yjs";
import { getMarkdown, pendingRevisions, readReview, type PendingRevisions, type Revision, type TimelineVersion } from "@markbase/shared/docs";
import { ownHistory } from "./doc-flags";

/**
 * A document's pending revisions, worked out from its Y.Doc: its text, its
 * history and its review state. The CRDT's own versions are enough: they
 * reach back to the review's `since` (version-archive.ts keeps them, up to a
 * cap), and pending revisions are worked out from there. A reader that has
 * read the archive passes the whole history, for every revision's author.
 */
export function revisionsOf(doc: YDoc, versions: readonly TimelineVersion[] = ownHistory(doc)): PendingRevisions {
  return pendingRevisions({ versions, review: readReview(doc), markdown: getMarkdown(doc) });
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
