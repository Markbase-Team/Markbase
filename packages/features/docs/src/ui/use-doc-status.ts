"use client";

// A document's status (doc types, layer 1): its core fields, the warnings
// about them, how trusted its current text is and whether a review is due,
// asked of GET /docs/:id/status — the same call an agent's `docs_docStatus`
// tool makes (useDocAnswer). Confirming is the timeline's (use-doc-timeline.ts).

import type { Confirmation, DocStatusReport } from "@markbase/shared/docs";
import { useDocAnswer } from "./use-doc-answer";

export type DocStatusAnswer = Omit<DocStatusReport, "current_confirmations"> & {
  current_confirmations: (Confirmation & { name: string })[];
};

export function useDocStatus(docId: string, enabled = true): { available: boolean; status: DocStatusAnswer | null } {
  const { available, answer } = useDocAnswer<DocStatusAnswer>(docId, "status", enabled);
  return { available, status: answer };
}
