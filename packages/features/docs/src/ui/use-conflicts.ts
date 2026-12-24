"use client";

// The passages of a document that another document contradicts, and what a
// person does about each. The server keeps them (GET /docs/:id/conflicts);
// the editor marks them in the text (doc-conflicts.tsx).

import { useCallback } from "react";
import { toast } from "sonner";
import type { ConflictChoice, DocConflict } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { useDocAnswer } from "./use-doc-answer";

export interface ConflictsView {
  conflicts: readonly DocConflict[];
  /** Say which side stands; the other document's text follows. Resolves once the marks are up to date. */
  choose: (conflict: DocConflict, keep: ConflictChoice) => Promise<void>;
}

const NONE: readonly DocConflict[] = [];

export function useConflicts(docId: string, enabled: boolean): ConflictsView {
  const docFetch = useDocFetch();
  const { answer, ask } = useDocAnswer<{ conflicts: DocConflict[] }>(docId, "conflicts", enabled);
  const choose = useCallback(
    async (conflict: DocConflict, keep: ConflictChoice): Promise<void> => {
      try {
        const res = await docFetch(`/api/v1/docs/${docId}/conflicts`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: conflict.id, keep }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          toast.error(body.error ?? "Couldn't save your choice.");
        } else if (keep === "this") toast.success(`Updated ${conflict.other.title}`);
      } catch {
        toast.error("Couldn't reach Markbase. Try again.");
      }
      await ask();
    },
    [docFetch, docId, ask],
  );
  return { conflicts: answer?.conflicts ?? NONE, choose };
}
