import type { Doc as YDoc } from "yjs";
import { pendingRevisions, readReview, type PendingRevisions, type Revision } from "@markbase/shared/docs";
import { textAndHistory } from "./doc-flags";

/** A document's pending revisions, worked out from its Y.Doc: its text, its history and its review state. */
export function revisionsOf(doc: YDoc): PendingRevisions {
  const { markdown, versions } = textAndHistory(doc);
  return pendingRevisions({ versions: versions.map((v, index) => ({ ...v, index })), review: readReview(doc), markdown });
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
