"use client";

// Which changes the reader sees marked, and since when. The baseline is the
// version they last marked as seen, kept per device; before they ever did,
// the last check stands in, and without one the last version a person wrote
// without an agent, so what agents did since is marked (the server picks:
// baselineOf). "Since last check" and "Off" are the other two choices, one
// for every document.
//
// A document they never saw and nobody checked is new to them: a banner, not
// every line marked. Their own documents, and ones from before this existed
// (older than a week), are not news: the first visit records them as seen.

import { useCallback, useEffect, useMemo, useState } from "react";
import { changesFor, type ChangeTouch, type InlineChanges, type TimelineWithChanges } from "@markbase/shared/docs";
import type { ChangeMarks, LoadHistory } from "./doc-inline-changes";
import { useDocFetch } from "./doc-client";

export type ChangesBaseline = "visit" | "check" | "off";

const BASELINE_KEY = "markbase:changes-baseline";
const seenKey = (docId: string) => `markbase:changes-seen:${docId}`;
/** A document created longer ago than this, never seen here, is not new to the reader. */
const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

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
    // Private mode, or full: the marks just come back next time.
  }
}

export function isBaseline(value: string | null | undefined): value is ChangesBaseline {
  return value === "visit" || value === "check" || value === "off";
}

function readSeen(docId: string): number | null {
  const raw = readStorage(seenKey(docId));
  return raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
}

/** The version to ask the timeline from; "check" for the last check only; undefined lets the server pick. */
export function sinceFor(baseline: ChangesBaseline, seen: number | null): number | "check" | undefined {
  if (baseline === "check") return "check";
  return seen ?? undefined;
}

/** Whether a document the reader has no baseline for is news to them: someone else made it, this week. */
export function isNewToReader(changes: InlineChanges, viewer: string | null | undefined, now: number): boolean {
  if (!changes.created) return false;
  const { actor, at } = changes.created;
  if (viewer && !actor.agent && actor.name === viewer) return false;
  return now - Date.parse(at) < NEW_FOR_MS;
}

export interface InlineChangesView {
  /** The changes as this reader sees them (without their own typing); null before the answer. */
  changes: InlineChanges | null;
  /** What to mark in the text now; null: nothing. */
  marks: ChangeMarks | null;
  baseline: ChangesBaseline;
  setBaseline: (b: ChangesBaseline) => void;
  /** A rewrite shows a banner; this shows its marks anyway. */
  showRewrite: boolean;
  setShowRewrite: (show: boolean) => void;
  /** Record the latest version as seen: the marks go. */
  markSeen: () => void;
}

/** The baseline to ask from, kept here; the caller asks the timeline with `since` and hands its answer back. */
export function useChangesBaseline(docId: string): { since: number | "check" | undefined; baseline: ChangesBaseline; seen: number | null; setSeen: (v: number) => void; setBaseline: (b: ChangesBaseline) => void } {
  const [baseline, setBaselineState] = useState<ChangesBaseline>(() => {
    const stored = readStorage(BASELINE_KEY);
    return isBaseline(stored) ? stored : "visit";
  });
  const [seenState, setSeenState] = useState<{ docId: string; seen: number | null }>(() => ({ docId, seen: readSeen(docId) }));
  const seen = seenState.docId === docId ? seenState.seen : readSeen(docId);
  const setSeen = useCallback(
    (v: number) => {
      writeStorage(seenKey(docId), String(v));
      setSeenState({ docId, seen: v });
    },
    [docId],
  );
  const setBaseline = useCallback((b: ChangesBaseline) => {
    writeStorage(BASELINE_KEY, b);
    setBaselineState(b);
  }, []);
  return { since: sinceFor(baseline, seen), baseline, seen, setSeen, setBaseline };
}

/** What the editor marks and the bar says, from the timeline's answer. */
export function useInlineChanges(
  docId: string,
  timeline: TimelineWithChanges | null,
  viewer: string | null | undefined,
  state: ReturnType<typeof useChangesBaseline>,
): InlineChangesView {
  const { baseline, seen, setSeen, setBaseline } = state;
  const [showRewrite, setShowRewriteState] = useState<{ docId: string; show: boolean }>({ docId, show: false });
  const raw = timeline?.changes ?? null;
  const changes = useMemo(() => (raw ? changesFor(raw, viewer) : null), [raw, viewer]);

  // First visit, no check, no person's edit: a document that is not news is
  // seen already. Decided here, in render, so its "New" banner never shows for
  // the moment before it is recorded; the effect only writes it down.
  const [now] = useState(() => Date.now());
  const quiet = !!changes && seen === null && baseline === "visit" && changes.mode === "new" && !isNewToReader(changes, viewer, now);
  // An answer from before the reader's last "seen" (the new one is on its way): shown, it would flash old marks.
  const stale = !!changes && baseline === "visit" && seen !== null && changes.since !== seen;
  useEffect(() => {
    if (quiet && changes?.latest !== null && changes?.latest !== undefined) setSeen(changes.latest);
  }, [quiet, changes?.latest, setSeen]);

  const markSeen = useCallback(() => {
    if (changes?.latest !== null && changes?.latest !== undefined) setSeen(changes.latest);
  }, [changes?.latest, setSeen]);

  const show = showRewrite.docId === docId && showRewrite.show;
  const setShowRewrite = useCallback((s: boolean) => setShowRewriteState({ docId, show: s }), [docId]);

  // A chip's history, asked for when it opens: the timeline answer carries counts, not texts.
  const docFetch = useDocFetch();
  const since = changes?.since;
  const history = useCallback<LoadHistory>(
    async (index) => {
      const res = await docFetch(`/api/v1/docs/${docId}/line-history?since=${since}&unit=${index}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return ((await res.json()) as { history: ChangeTouch[] }).history;
    },
    [docFetch, docId, since],
  );
  const marks = useMemo((): ChangeMarks | null => {
    if (!changes || baseline === "off" || stale) return null;
    if (changes.mode === "inline" || (changes.mode === "rewrite" && show)) return { units: changes.units, removed: changes.removed, history };
    return null;
  }, [changes, baseline, show, stale, history]);
  // "Since last check" with no check, a first visit that is not news, or an answer out of date: nothing to show.
  const shown = useMemo(
    () => (changes && ((baseline === "check" && changes.mode === "new") || quiet || stale) ? { ...changes, mode: "none" as const } : changes),
    [changes, baseline, quiet, stale],
  );
  return { changes: shown, marks, baseline, setBaseline, showRewrite: show, setShowRewrite, markSeen };
}
