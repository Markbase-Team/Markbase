"use client";

// The revisions the editor marks (track changes, Word style: every edit takes
// effect at once and stays marked, for everyone and its author too, until
// someone accepts or rejects it), and what the bar does with them. The server
// works them out (GET /docs/:id/timeline, `changes`); accepting and rejecting
// are POST /docs/:id/revisions/accept and /reject, turning tracking off is
// PUT /docs/:id/tracking, and each answer is followed by the timeline again.
//
// Whether the marks show is the reader's own choice, kept per device for every
// document: hiding them accepts nothing.

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { changesFor, type ChangeTouch, type InlineChanges, type TimelineWithChanges } from "@markbase/shared/docs";
import type { ChangeMarks, LoadHistory } from "./doc-inline-changes";
import { useDocFetch } from "./doc-client";

const SHOWN_KEY = "markbase:changes-shown";

/** On the server there is no window: the reference throws, and that is "nothing stored" too. */
function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode, or full: the choice just does not stick.
  }
}

export type ReviewWay = "accept" | "reject";

export interface InlineChangesView {
  /** The revisions; null before the answer. */
  changes: InlineChanges | null;
  /** What to mark in the text now; null: nothing. */
  marks: ChangeMarks | null;
  /** Whether the marks show. Hiding them accepts nothing. */
  shown: boolean;
  setShown: (shown: boolean) => void;
  /** A rewrite shows a banner; this shows its marks anyway. */
  showRewrite: boolean;
  setShowRewrite: (show: boolean) => void;
  /** Whether edits become revisions; null when the answer does not say (not an editor, or not loaded). */
  tracking: boolean | null;
  /** An accept, a reject or a switch is on its way. */
  busy: boolean;
  error: string | null;
  review: (way: ReviewWay, ids: string[] | "all") => Promise<void>;
  setTracking: (on: boolean) => Promise<void>;
}

/** What the server said went wrong, or `fallback`. */
async function errorOf(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? fallback;
}

/** The revisions the editor marks and the bar acts on, from the timeline's answer. `refresh` asks for it again. */
export function useInlineChanges(
  docId: string,
  timeline: TimelineWithChanges | null,
  viewer: string | null | undefined,
  refresh: () => Promise<void>,
): InlineChangesView {
  const docFetch = useDocFetch();
  const [shown, setShownState] = useState(() => readStorage(SHOWN_KEY) !== "off");
  const [rewrite, setRewrite] = useState<{ docId: string; show: boolean }>({ docId, show: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const raw = timeline?.changes ?? null;
  const changes = useMemo(() => (raw ? changesFor(raw, viewer) : null), [raw, viewer]);
  const base = timeline?.review?.base ?? null;
  // Read when a review is sent, not when it was made: a mark's Accept button
  // is drawn once and kept while its block stays the same, so a function
  // holding the base of its day sent a stale one, and the server said 409.
  const baseRef = useRef(base);
  useLayoutEffect(() => {
    baseRef.current = base;
  }, [base]);
  const tracking = timeline?.review?.tracking ?? null;

  const setShown = useCallback((s: boolean) => {
    writeStorage(SHOWN_KEY, s ? "on" : "off");
    setShownState(s);
  }, []);
  const showRewrite = rewrite.docId === docId && rewrite.show;
  const setShowRewrite = useCallback((s: boolean) => setRewrite({ docId, show: s }), [docId]);

  /** Send one change of the review state, then read the timeline again whatever came of it. */
  const send = useCallback(
    async (path: string, init: RequestInit, fallback: string): Promise<void> => {
      setBusy(true);
      setError(null);
      try {
        const res = await docFetch(`/api/v1/docs/${docId}/${path}`, { ...init, headers: { "content-type": "application/json" } });
        if (res.status === 409) setError("The text changed while you looked. Here it is now.");
        else if (!res.ok) setError(await errorOf(res, fallback));
      } catch {
        setError("Couldn't reach Markbase. Try again.");
      } finally {
        setBusy(false);
        await refresh();
      }
    },
    [docFetch, docId, refresh],
  );

  const review = useCallback(
    async (way: ReviewWay, ids: string[] | "all"): Promise<void> => {
      const base = baseRef.current;
      if (base === null) return;
      const body = JSON.stringify(ids === "all" ? { all: true, base } : { ids, base });
      await send(`revisions/${way}`, { method: "POST", body }, way === "accept" ? "Couldn't accept it." : "Couldn't reject it.");
    },
    [send],
  );

  const setTracking = useCallback(
    (on: boolean) => send("tracking", { method: "PUT", body: JSON.stringify({ on }) }, "Couldn't change track changes."),
    [send],
  );

  // A chip's history, asked for when it opens: the timeline answer carries counts, not texts.
  const since = changes?.from?.kind === "review" ? null : (changes?.since ?? null);
  const history = useCallback<LoadHistory>(
    async (index) => {
      const query = since === null ? `unit=${index}` : `since=${since}&unit=${index}`;
      const res = await docFetch(`/api/v1/docs/${docId}/line-history?${query}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return ((await res.json()) as { history: ChangeTouch[] }).history;
    },
    [docFetch, docId, since],
  );
  const marks = useMemo((): ChangeMarks | null => {
    if (!changes || !shown) return null;
    if (changes.mode === "inline" || (changes.mode === "rewrite" && showRewrite)) {
      return { units: changes.units, removed: changes.removed, history, ...(base === null ? {} : { review }) };
    }
    return null;
  }, [changes, shown, showRewrite, history, base, review]);

  return { changes, marks, shown, setShown, showRewrite, setShowRewrite, tracking, busy, error, review, setTracking };
}
