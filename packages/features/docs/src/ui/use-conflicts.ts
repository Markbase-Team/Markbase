"use client";

// The passages of a document that another document contradicts, and what a
// person does about each. The server keeps them (GET /docs/:id/conflicts);
// the editor marks them in the text (doc-conflicts.tsx).

import { useCallback } from "react";
import { toast } from "sonner";
import type { ConflictChoice, DocConflict, DocConflicts, DocOutOfDate } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { useDocAnswer } from "./use-doc-answer";

export interface ConflictsView {
  conflicts: readonly DocConflict[];
  /** Say which side stands; the other document's text follows. Resolves once the marks are up to date. */
  choose: (conflict: DocConflict, keep: ConflictChoice) => Promise<void>;
  /** Another document replaced all of this one. */
  outOfDate: DocOutOfDate | null;
  /** Say that this one still holds, whatever replaced it. */
  stillHolds: () => Promise<void>;
}

const NONE: readonly DocConflict[] = [];

export function useConflicts(docId: string, enabled: boolean): ConflictsView {
  const docFetch = useDocFetch();
  const { answer, ask } = useDocAnswer<DocConflicts>(docId, "conflicts", enabled);
  const settle = useCallback(
    async (id: string, keep: ConflictChoice, done: string | null): Promise<void> => {
      try {
        const res = await docFetch(`/api/v1/docs/${docId}/conflicts`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, keep }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          toast.error(body.error ?? "Couldn't save your choice.");
        } else if (done) toast.success(done);
      } catch {
        toast.error("Couldn't reach Markbase. Try again.");
      }
      await ask();
    },
    [docFetch, docId, ask],
  );
  const choose = useCallback((conflict: DocConflict, keep: ConflictChoice) => settle(conflict.id, keep, keep === "this" ? `Updated ${conflict.other.title}` : null), [settle]);
  const outOfDate = answer?.out_of_date ?? null;
  const marked = outOfDate?.id;
  const stillHolds = useCallback(async () => {
    if (marked) await settle(marked, "both", "Mark taken off");
  }, [marked, settle]);
  return { conflicts: answer?.conflicts ?? NONE, choose, outOfDate, stillHolds };
}
