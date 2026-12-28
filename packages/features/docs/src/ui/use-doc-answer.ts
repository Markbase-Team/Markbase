"use client";

// One answer the server works out about a document (its status, its
// timeline, its analytics), asked of GET /docs/:id/<what> — the same call the
// agent's tool makes, so a panel and the tool agree — and asked again a
// moment after the document changes (useLiveDoc). The three hooks that show
// such an answer differ only in what they do with it; the asking is here.

import { useCallback, useEffect, useRef, useState } from "react";
import { peekGet, primeCache } from "@markbase/ui/app-cache";
import { docGet } from "./doc-get";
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

/** An answer kept for the next time its document is opened. Media URLs in one work for an hour, so none is shown after half that. */
interface Kept {
  answer: unknown;
  at: number;
}
const KEEP_MS = 30 * 60_000;
const keptKey = (docId: string, what: string) => `answer:${docId}:${what}`;

function keptAnswer<T>(docId: string, what: string): T | null {
  const kept = peekGet<Kept>(keptKey(docId, what));
  return kept && Date.now() - kept.at < KEEP_MS ? (kept.answer as T) : null;
}

/**
 * `what` is the last path segment ("status", "timeline", "analytics"), or a
 * whole path for an answer the editor asks for too (`docAssetsPath`), which
 * then share one request.
 * `refresh` asks again when it changes, for a reason of the caller's.
 * `aside` is for what stands beside the document and must not slow it down
 * (the sidebar): it asks once the document is open, and shows the last answer
 * until the new one is here.
 */
export function useDocAnswer<T>(docId: string, what: string, enabled = true, refresh = 0, aside = false): DocAnswer<T> {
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
      if (what.startsWith("/")) {
        next = await docGet<T>(docFetch, what);
      } else {
        const res = await docFetch(`/api/v1/docs/${docId}/${what}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        next = (await res.json()) as T;
      }
    } catch {
      // Offline, or refused: keep showing the last answer, and say so.
      failed = true;
    }
    if (mine !== asked.current) return;
    if (aside && !failed) primeCache(keptKey(docId, what), { answer: next, at: Date.now() } satisfies Kept);
    setState((s) => ({ docId, answer: failed ? (s.docId === docId ? s.answer : null) : next, failed, settled: true }));
  }, [docFetch, docId, what, aside]);

  const waiting = aside && live.join === "pending";
  useEffect(() => {
    if (!available || !enabled || waiting) return;
    void ask();
  }, [ask, available, enabled, waiting, live.tick, refresh]);

  const current = state.docId === docId ? state : { answer: null, failed: false, settled: false };
  const answer = current.answer ?? (aside ? keptAnswer<T>(docId, what) : null);
  return { available, answer, loading: enabled && available && !current.settled, failed: current.failed, ask, live };
}
