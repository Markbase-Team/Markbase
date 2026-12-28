"use client";

// A document's timeline, asked of GET /docs/:id/timeline — the same call an
// agent's `docs_docTimeline` tool makes (useDocAnswer). Confirming the current
// text is here too (POST /docs/:id/verify), since the timeline's bottom bar is
// where it is done, and the answer is the timeline again.

import { useCallback, useState } from "react";
import type * as Y from "yjs";
import type { DocEvent, TimelineWithChanges } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { useDocAnswer } from "./use-doc-answer";

export interface DocTimelineState {
  /** A loose file on the desktop has no server copy, so no timeline. */
  available: boolean;
  timeline: TimelineWithChanges | null;
  loading: boolean;
  confirm: () => Promise<void>;
  confirming: boolean;
  /** Ask for the timeline again: after an accept, a reject or a switch of track changes. */
  refresh: () => Promise<void>;
  error: string | null;
  /** List the edits before the ones listed (GET /docs/:id/timeline?before=), when there are some. */
  loadOlder: () => Promise<void>;
  loadingOlder: boolean;
  /** The open document, once the editor has opened it. */
  ydoc: Y.Doc | null;
}

/** Pages of older edits, for the answer they go before. */
interface OlderPages {
  answer: TimelineWithChanges;
  events: DocEvent[];
  older?: number;
}

/** `since`: the version to work out `changes` from, or "check" for the last check only; undefined, the server picks. */
export function useDocTimeline(docId: string, enabled = true, since?: number | "check"): DocTimelineState {
  const docFetch = useDocFetch();
  const { available, answer, loading, ask, live } = useDocAnswer<TimelineWithChanges>(docId, since === undefined ? "timeline" : `timeline?since=${since}`, enabled);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pages, setPages] = useState<OlderPages | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Pages go with the answer they were asked before: a new answer starts over.
  const earlier = pages !== null && pages.answer === answer ? pages : null;

  const confirm = useCallback(async (): Promise<void> => {
    setConfirming(true);
    setError(null);
    try {
      const res = await docFetch(`/api/v1/docs/${docId}/verify`, { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "Couldn't confirm the document.");
        return;
      }
      await ask();
    } catch {
      setError("Couldn't reach Markbase to confirm the document.");
    } finally {
      setConfirming(false);
    }
  }, [ask, docFetch, docId]);

  const refresh = useCallback(async (): Promise<void> => {
    await ask();
  }, [ask]);

  const loadOlder = useCallback(async (): Promise<void> => {
    const before = earlier ? earlier.older : answer?.older;
    if (!answer || before === undefined) return;
    setLoadingOlder(true);
    setError(null);
    try {
      const res = await docFetch(`/api/v1/docs/${docId}/timeline?before=${before}`);
      if (!res.ok) {
        setError("Couldn't load older edits.");
        return;
      }
      const page = (await res.json()) as { events: DocEvent[]; older?: number };
      setPages({ answer, events: [...page.events, ...(earlier?.events ?? [])], older: page.older });
    } catch {
      setError("Couldn't reach Markbase to load older edits.");
    } finally {
      setLoadingOlder(false);
    }
  }, [answer, docFetch, docId, earlier]);

  const timeline = answer && earlier ? { ...answer, events: [...earlier.events, ...answer.events], older: earlier.older } : answer;
  return { available, timeline, loading, confirm, confirming, refresh, error, loadOlder, loadingOlder, ydoc: live.ydoc };
}
