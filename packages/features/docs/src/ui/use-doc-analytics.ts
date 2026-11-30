"use client";

// A document's analytics: the agents' read tally and the line credit
// (@markbase/docs, analytics.ts), asked of GET /docs/:id/analytics — the same
// call an agent's `docs_analytics` tool makes, so the panel and the tool
// agree (useDocAnswer).
//
// What this machine holds is the fallback: a loose file on the desktop has no
// server to ask, and a server that cannot be reached leaves the open
// document's own tally, worked out the same way (`docAnalytics`).

import { useEffect, useMemo, useState } from "react";
import { docAnalytics, watchAgentReads, type DocAnalyticsReport } from "@markbase/shared/docs";
import { useDocAnswer } from "./use-doc-answer";

export interface DocAnalyticsState {
  /** Null until the first answer. */
  analytics: DocAnalyticsReport | null;
  loading: boolean;
}

/** Pass `enabled: false` (panel closed) to ask for nothing at all. */
export function useDocAnalytics(docId: string, enabled: boolean): DocAnalyticsState {
  // The open document's read tally changed: what this machine holds moved.
  const [reads, setReads] = useState(0);
  const { answer, failed, loading, live } = useDocAnswer<DocAnalyticsReport>(docId, "analytics", enabled, reads);
  const { ydoc, local, join, tick } = live;

  useEffect(() => {
    if (!ydoc) return;
    return watchAgentReads(ydoc, () => setReads((n) => n + 1));
  }, [ydoc]);

  // What the open document says, as of its last change and read.
  const held = useMemo(() => (enabled && ydoc ? docAnalytics(ydoc) : null), [enabled, ydoc, tick, reads]);

  if (!enabled) return { analytics: null, loading: false };
  if (local) return { analytics: held, loading: !ydoc && join !== "unavailable" };
  return { analytics: failed ? held : answer, loading };
}
