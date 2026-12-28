"use client";

// One answer the server works out about a document (its status, its
// timeline, its analytics), asked of GET /docs/:id/<what> — the same call the
// agent's tool makes, so a panel and the tool agree — and asked again a
// moment after the document changes (useLiveDoc). The three hooks that show
// such an answer differ only in what they do with it; the asking is here.

import { useCallback, useEffect, useRef, useState } from "react";
import { useDocFetch } from "./doc-client";
import { useLiveDoc, type LiveDoc } from "./use-live-doc";

export interface DocAnswer<T> {
  /** A loose file on the desktop has no server copy to ask about. */
  available: boolean;
  /** Null until the first answer for this document. */
  answer: T | null;
  /** No answer yet for this document. */
  loading: boolean;
  /** The last ask failed (offline, or refused); `answer` is the one before. */
  failed: boolean;
  /** Ask again now, after a write; resolves once answered. */
  ask: () => Promise<void>;
  /** The open document, for what can be worked out here. */
  live: LiveDoc;
}

/**
 * `what` is the last path segment ("status", "timeline", "analytics"), or a
 * whole path for an answer that is asked elsewhere (`docAssetsPath`).
 * `refresh` asks again when it changes, for a reason of the caller's.
 */
export function useDocAnswer<T>(docId: string, what: string, enabled = true, refresh = 0): DocAnswer<T> {
  const docFetch = useDocFetch();
  const live = useLiveDoc(docId, enabled);
  const available = !live.local;
  // Answers can come back out of order; only the latest request's is shown.
  const asked = useRef(0);
  const [state, setState] = useState<{ docId: string; answer: T | null; failed: boolean; settled: boolean }>({ docId, answer: null, failed: false, settled: false });

  const ask = useCallback(async (): Promise<void> => {
    const mine = ++asked.current;
    let next: T | null = null;
    let failed = false;
    try {
      const res = await docFetch(what.startsWith("/") ? what : `/api/v1/docs/${docId}/${what}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      next = (await res.json()) as T;
    } catch {
      // Offline, or refused: keep showing the last answer, and say so.
      failed = true;
    }
    if (mine !== asked.current) return;
    setState((s) => ({ docId, answer: failed ? (s.docId === docId ? s.answer : null) : next, failed, settled: true }));
  }, [docFetch, docId, what]);

  useEffect(() => {
    if (!available || !enabled) return;
    void ask();
  }, [ask, available, enabled, live.tick, refresh]);

  const current = state.docId === docId ? state : { answer: null, failed: false, settled: false };
  return { available, answer: current.answer, loading: enabled && available && !current.settled, failed: current.failed, ask, live };
}
