"use client";

// A document's status (doc types, layer 1): its core fields, the warnings
// about them, how trusted its current text is and whether a review is due,
// asked of GET /docs/:id/status — the same call an agent's `docs_docStatus`
// tool makes. Asked again a moment after the document changes (useLiveDoc).
// Confirming is the timeline's (use-doc-timeline.ts).

import { useEffect, useRef, useState } from "react";
import type { Confirmation, DocStatusReport } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { useLiveDoc } from "./use-live-doc";

export type DocStatusAnswer = Omit<DocStatusReport, "current_confirmations"> & {
  current_confirmations: (Confirmation & { name: string })[];
};

export function useDocStatus(docId: string, enabled = true): { available: boolean; status: DocStatusAnswer | null } {
  const docFetch = useDocFetch();
  const { tick, local } = useLiveDoc(docId, enabled);
  // A loose file on the desktop has no server copy to ask about.
  const available = !local;
  const [state, setState] = useState<{ docId: string; status: DocStatusAnswer | null }>({ docId, status: null });
  // Answers can come back out of order; only the latest request's is shown.
  const asked = useRef(0);

  useEffect(() => {
    if (!available || !enabled) return;
    const mine = ++asked.current;
    let cancelled = false;
    void (async () => {
      try {
        const res = await docFetch(`/api/v1/docs/${docId}/status`, { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as DocStatusAnswer;
        if (!cancelled && mine === asked.current) setState({ docId, status: body });
      } catch {
        // Offline: keep showing the last answer.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [available, enabled, docFetch, docId, tick]);

  return { available, status: state.docId === docId ? state.status : null };
}
