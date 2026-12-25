import type { Doc as YDoc } from "yjs";
import { ownHistory, revisionsOf, type Revision } from "@markbase/shared/docs";

/** `viewer`'s revisions as an answer gives them: the list, whether tracking is on, and the text their ids are good for. */
export interface RevisionsAnswer {
  revisions: Revision[];
  tracking: boolean;
  base: string;
}

export function revisionsAnswer(doc: YDoc, viewer: string, versions = ownHistory(doc)): RevisionsAnswer {
  const { revisions, tracking, base } = revisionsOf(doc, viewer, versions);
  return { revisions, tracking, base };
}

/** What an agent that reads a document is told about the text in it nobody has accepted. */
export interface Unconfirmed {
  note: string;
  /** The passages as they stand, for a reader who is not given the revisions. */
  passages?: string[];
}

/**
 * The text an agent should not rely on before a person has said it is right,
 * or null when there is none. `canReview`: whether they may accept and reject.
 * One who may not is named the passages, all of which they can read already,
 * and not what was there before or who changed it.
 */
export function unconfirmedOf(revisions: readonly Revision[], canReview: boolean): Unconfirmed | null {
  const passages = revisions.flatMap((r) => (r.now === null ? [] : [r.now]));
  const count = canReview ? revisions.length : passages.length;
  if (count === 0) return null;
  const what = `Nobody has confirmed ${count === 1 ? "1 change" : `${count} changes`} in this document yet`;
  const ask = "Before you rely on one, tell the person it is unconfirmed and ask them if it is right.";
  if (!canReview) return { note: `${what}: see passages. ${ask}`, passages };
  return { note: `${what}: see revisions. ${ask} Then accept it with docs_acceptRevisions or reject it with docs_rejectRevisions, as they say.` };
}
