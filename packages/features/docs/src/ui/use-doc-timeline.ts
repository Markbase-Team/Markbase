"use client";

// A document's timeline, asked of GET /docs/:id/timeline — the same call an
// agent's `docs_docTimeline` tool makes (useDocAnswer). Confirming the current
// text is here too (POST /docs/:id/verify), since the timeline's bottom bar is
// where it is done, and the answer is the timeline again.

import { useCallback, useState } from "react";
import type { Timeline } from "@markbase/shared/docs";
import { useDocFetch } from "./doc-client";
import { useDocAnswer } from "./use-doc-answer";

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
  const { available, answer, loading, ask } = useDocAnswer<Timeline>(docId, "timeline", enabled);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return { available, timeline: answer, loading, confirm, confirming, error };
}
