"use client";

// The revisions the editor marks (track changes, Word style: every edit takes
// effect at once and stays marked until someone accepts or rejects it, except
// to the person who typed it), and what the bar does with them. They are worked
// out from the open document as it changes (use-live-revisions.ts), or, where
// that cannot be, by the server (GET /docs/:id/timeline, `changes`). Accepting
// and rejecting are POST /docs/:id/revisions/accept and /reject, turning
// tracking off is PUT /docs/:id/tracking, and each answer is followed by the
// timeline again.
//
// Whether the marks show is the reader's own choice, kept per device for every
// document: hiding them accepts nothing.

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { changesFor, type ChangeTouch, type InlineChanges, type Revision, type TimelineWithChanges } from "@markbase/shared/docs";
import type { ChangeMarks, LoadHistory } from "./doc-inline-changes";
import { useDocFetch } from "./doc-client";
import { docCrdtPool } from "./doc-crdt-pool";
import { useDocsPorts } from "./ports";
import type { LiveRevisions } from "./use-live-revisions";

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

const CHANGED_MEANWHILE = "The text changed while you looked. Here it is now.";

/** How long what was just typed takes to be saved: the pause the editor waits for (transport.ts), and the save. */
const SAVED_WITHIN_MS = 1_200;

/** What a 409 says: the revisions of the text the server has, and that text's mark. */
interface Stale {
  revisions?: Revision[];
  base?: string;
}

/** What to send for the same revisions of the server's text, and whether that is all of them. */
interface Again {
  body: string;
  whole: boolean;
}

/**
 * The ids the server has for `picked`, by what each was and says now. The text
 * here runs ahead of the saved one while anyone types, so the two may count
 * lines differently, and a line may still be on its way there. Two that say the
 * same are told apart by their order when there are as many on both sides.
 */
export function sameRevisions(picked: readonly Revision[], here: readonly Revision[], there: readonly Revision[]): string[] {
  const says = (r: Revision): string => JSON.stringify([r.kind, r.was, r.now]);
  return picked.flatMap((p) => {
    const alike = (list: readonly Revision[]) => list.filter((r) => says(r) === says(p));
    const ours = alike(here);
    const theirs = alike(there);
    return ours.length === theirs.length ? [theirs[ours.findIndex((r) => r.id === p.id)].id] : [];
  });
}

/**
 * The revisions the editor marks and the bar acts on: `live`, from the open
 * document, or else the timeline's answer. `refresh` asks for that again.
 */
export function useInlineChanges(
  docId: string,
  timeline: TimelineWithChanges | null,
  viewer: string | null | undefined,
  refresh: () => Promise<void>,
  live: LiveRevisions | null = null,
): InlineChangesView {
  const docFetch = useDocFetch();
  const ports = useDocsPorts();
  const [shown, setShownState] = useState(() => readStorage(SHOWN_KEY) !== "off");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const raw = live?.changes ?? timeline?.changes ?? null;
  const changes = useMemo(() => (raw ? changesFor(raw, viewer) : null), [raw, viewer]);
  const base = timeline?.review?.base ?? null;
  // Read when a review is sent, not when it was made: a mark's Accept button
  // is drawn once and kept while its block stays the same, so a function
  // holding the base of its day sent a stale one, and the server said 409.
  const baseRef = useRef(base);
  useLayoutEffect(() => {
    baseRef.current = base;
  }, [base]);
  const liveRef = useRef(live);
  useLayoutEffect(() => {
    liveRef.current = live;
  }, [live]);
  const tracking = live?.tracking ?? timeline?.review?.tracking ?? null;

  const setShown = useCallback((s: boolean) => {
    writeStorage(SHOWN_KEY, s ? "on" : "off");
    setShownState(s);
  }, []);

  /**
   * Send one change of the review state, then read the timeline again whatever
   * came of it. `again` is what to send instead when the text had changed.
   */
  const send = useCallback(
    async (path: string, init: RequestInit, fallback: string, again?: (now: Stale) => Again | null): Promise<void> => {
      setBusy(true);
      setError(null);
      try {
        const ask = (body = init.body) => docFetch(`/api/v1/docs/${docId}/${path}`, { ...init, body, headers: { "content-type": "application/json" } });
        const instead = async (stale: Response) => (stale.status === 409 && again ? again((await stale.json().catch(() => ({}))) as Stale) : null);
        let res = await ask();
        let retry = await instead(res);
        if (res.status === 409 && again && !retry?.whole) {
          // What was picked may have been typed a moment ago, and be on its way.
          await new Promise((done) => setTimeout(done, SAVED_WITHIN_MS));
          res = await ask();
          retry = await instead(res);
        }
        if (retry) res = await ask(retry.body);
        if (res.status === 409 || (retry && res.ok && !retry.whole)) setError(CHANGED_MEANWHILE);
        else if (!res.ok) setError(await errorOf(res, fallback));
      } catch {
        setError("Couldn't reach Markbase. Try again.");
      } finally {
        setBusy(false);
        // The marks are worked out from the open document, so it is what must hear of it.
        await Promise.all([docCrdtPool(ports).editMade(docId), refresh()]);
      }
    },
    [docFetch, docId, ports, refresh],
  );

  const review = useCallback(
    async (way: ReviewWay, ids: string[] | "all"): Promise<void> => {
      const here = liveRef.current?.latest();
      const base = here?.base ?? baseRef.current;
      if (base === null) return;
      const body = JSON.stringify(ids === "all" ? { all: true, base } : { ids, base });
      const again = (now: Stale): Again | null => {
        if (!here || !now.revisions || now.base === undefined) return null;
        const picked = here.revisions.filter((r) => ids === "all" || ids.includes(r.id));
        const theirs = sameRevisions(picked, here.revisions, now.revisions);
        return theirs.length === 0 ? null : { body: JSON.stringify({ ids: theirs, base: now.base }), whole: theirs.length === picked.length };
      };
      await send(`revisions/${way}`, { method: "POST", body }, way === "accept" ? "Couldn't accept it." : "Couldn't reject it.", here && again);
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
      const here = since === null ? liveRef.current?.latest().history.get(index) : undefined;
      if (here) return here;
      const query = since === null ? `unit=${index}` : `since=${since}&unit=${index}`;
      const res = await docFetch(`/api/v1/docs/${docId}/line-history?${query}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return ((await res.json()) as { history: ChangeTouch[] }).history;
    },
    [docFetch, docId, since],
  );
  const marks = useMemo((): ChangeMarks | null => {
    // By what there is to mark, not by `mode`: an older server still answers
    // "rewrite" for a document mostly changed, and its marks show like any other's.
    if (!changes || !shown || changes.units.length + changes.removed.length === 0) return null;
    return { units: changes.units, removed: changes.removed, history, ...(base === null ? {} : { review }) };
  }, [changes, shown, history, base, review]);

  return { changes, marks, shown, setShown, tracking, busy, error, review, setTracking };
}
