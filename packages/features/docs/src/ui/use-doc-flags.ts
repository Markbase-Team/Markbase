"use client";

// What Markbase flagged on a document, asked of GET /docs/:id/flags, the same
// call an agent's `docs_docFlags` tool makes (useDocAnswer). Saying a flag is
// not a problem is here too (POST /docs/:id/flags/dismiss), and the answer is
// the flags again.

import { useCallback, useState } from "react";
import type { FlagView } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { useDocAnswer } from "./use-doc-answer";
import { flagsChanged } from "./use-vault-flags";

export interface DocFlagsState {
  /** A loose file on the desktop has no server copy, so no flags. */
  available: boolean;
  /** Null until the first answer for this document. */
  flags: FlagView[] | null;
  loading: boolean;
  /** Ask again now, after something that changes them (a confirmation). */
  refresh: () => Promise<void>;
  dismiss: (flagId: string) => Promise<void>;
  /** The flag being dismissed, while it is. */
  dismissing: string | null;
  error: string | null;
}

export function useDocFlags(docId: string, enabled = true): DocFlagsState {
  const docFetch = useDocFetch();
  const { available, answer, loading, ask } = useDocAnswer<{ flags: FlagView[] }>(docId, "flags", enabled);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dismiss = useCallback(
    async (flagId: string): Promise<void> => {
      setDismissing(flagId);
      setError(null);
      try {
        const res = await docFetch(`/api/v1/docs/${docId}/flags/dismiss`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ flag: flagId }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setError(body.error ?? "Couldn't remove the flag.");
          return;
        }
        await ask();
        flagsChanged();
      } catch {
        setError("Couldn't reach Markbase to remove the flag.");
      } finally {
        setDismissing(null);
      }
    },
    [ask, docFetch, docId],
  );

  return { available, flags: answer?.flags ?? null, loading, refresh: ask, dismiss, dismissing, error };
}
