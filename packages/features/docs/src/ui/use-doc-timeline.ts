"use client";

// A document's timeline, asked of GET /docs/:id/timeline — the same call an
// agent's `docs_docTimeline` tool makes — and asked again a moment after the
// document changes (useLiveDoc). Confirming the current text is here too
// (POST /docs/:id/verify), since the timeline's bottom bar is where it is
// done, and the answer is the timeline again.

import { useCallback, useEffect, useRef, useState } from "react";
import type { Timeline } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { useLiveDoc } from "./use-live-doc";

/** What the editor marks: the units that changed since the last check, and who checked. Null: nothing to mark. */
export function changedSinceOf(timeline: Timeline | null): { blocks: number[]; name: string } | null {
  if (!timeline?.last_check || timeline.changed_blocks.length === 0) return null;
  return { blocks: timeline.changed_blocks, name: timeline.last_check.name };
}

export interface DocTimelineState {
  /** A loose file on the desktop has no server copy, so no timeline. */
  available: boolean;
  timeline: Timeline | null;
  loading: boolean;
  confirm: () => Promise<void>;
  confirming: boolean;
  error: string | null;
}

export function useDocTimeline(docId: string, enabled = true): DocTimelineState {
  const docFetch = useDocFetch();
  const { tick, local } = useLiveDoc(docId, enabled);
  const available = !local;
  const [state, setState] = useState<{ docId: string; timeline: Timeline | null }>({ docId, timeline: null });
  const [loading, setLoading] = useState(enabled && available);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);

  const ask = useCallback(async (): Promise<void> => {
    const mine = ++asked.current;
    try {
      const res = await docFetch(`/api/v1/docs/${docId}/timeline`, { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as Timeline;
      if (mine === asked.current) setState({ docId, timeline: body });
    } catch {
      // Offline: keep showing the last answer.
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, [docFetch, docId]);

  useEffect(() => {
    if (!available || !enabled) return;
    void ask();
  }, [ask, available, enabled, tick]);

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

  return { available, timeline: state.docId === docId ? state.timeline : null, loading, confirm, confirming, error };
}
