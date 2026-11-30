"use client";

// A document's analytics: the agents' read tally and the line credit
// (@markbase/docs, analytics.ts), asked of GET /docs/:id/analytics — the same
// call an agent's `docs_analytics` tool makes, so the panel and the tool
// agree — and asked again a moment after the document changes (useLiveDoc).
//
// What this machine holds is the fallback: a loose file on the desktop has no
// server to ask, and a server that cannot be reached leaves the open
// document's own tally, worked out the same way (`docAnalytics`).

import { useEffect, useRef, useState } from "react";
import { docAnalytics, watchAgentReads, type DocAnalyticsReport } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { useLiveDoc } from "./use-live-doc";

export interface DocAnalyticsState {
  /** Null until the first answer. */
  analytics: DocAnalyticsReport | null;
  loading: boolean;
}

/** Pass `enabled: false` (panel closed) to ask for nothing at all. */
export function useDocAnalytics(docId: string, enabled: boolean): DocAnalyticsState {
  const docFetch = useDocFetch();
  const { ydoc, tick, local, join } = useLiveDoc(docId, enabled);
  const [state, setState] = useState<{ docId: string; analytics: DocAnalyticsReport | null; loading: boolean }>({ docId, analytics: null, loading: enabled });
  // The open document's read tally changed: what this machine holds moved.
  const [reads, setReads] = useState(0);
  // The last request failed, so what is shown comes from the open document.
  const unreachable = useRef(false);

  useEffect(() => {
    if (!ydoc) return;
    return watchAgentReads(ydoc, () => setReads((n) => n + 1));
  }, [ydoc]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const show = (analytics: DocAnalyticsReport | null): void => {
      if (!cancelled) setState({ docId, analytics, loading: false });
    };
    if (local) {
      if (ydoc) show(docAnalytics(ydoc));
      else if (join === "unavailable") show(null);
      return;
    }
    void (async () => {
      try {
        const res = await docFetch(`/api/v1/docs/${docId}/analytics`, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as DocAnalyticsReport;
        unreachable.current = false;
        show(body);
      } catch {
        if (cancelled) return;
        // Unreachable: what this machine holds, worked out the same way.
        unreachable.current = true;
        show(ydoc ? docAnalytics(ydoc) : null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [docId, enabled, local, ydoc, join, tick, reads, docFetch]);

  const current = state.docId === docId ? state : { analytics: null, loading: enabled };
  return { analytics: current.analytics, loading: current.loading };
}
