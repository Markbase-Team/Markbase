"use client";

// The pending revisions (track changes), worked out here from the open
// document, so a mark comes up with the text it marks. The timeline's answer
// says the same from the server, but only once typing has stopped and the
// text is saved. It is still what says whether the reader may review, and what
// is shown when this browser cannot tell (`liveRevisions`).

import { useEffect, useRef, useState } from "react";
import type * as Y from "yjs";
import { listVersions, readReview, revisionsOf, type InlineChanges, type PendingRevisions } from "@markbase/shared/docs";

/** What the marks are drawn from. A new object only when one of them changed, not at each key. */
export interface LiveRevisions {
  changes: InlineChanges;
  tracking: boolean;
  /** The whole answer for the text as it is now: read it when something is done with a mark. */
  latest: () => PendingRevisions;
}

/**
 * `viewer`'s revisions from the document alone. Null when it does not hold
 * the versions they are worked out from: past a cap those are in the archive
 * (version-archive.ts), and without them nobody would be named.
 */
export function liveRevisions(doc: Y.Doc, viewer: string): PendingRevisions | null {
  try {
    const review = readReview(doc, viewer);
    const oldest = listVersions(doc)[0]?.index ?? 0;
    return review && review.since < oldest ? null : revisionsOf(doc, viewer);
  } catch {
    return null; // a corrupted history: the server says what it can
  }
}

/**
 * Rest this many times as long as the last reading took before the next. A
 * short document is read at every frame; in a very long one the marks fall a
 * few frames behind rather than the keys.
 */
const REST = 4;

/** `doc` is null while it opens, and for a reader who does not review. */
export function useLiveRevisions(doc: Y.Doc | null, viewer: string | undefined): LiveRevisions | null {
  const [state, setState] = useState<{ doc: Y.Doc; viewer: string; said: string; live: LiveRevisions | null } | null>(null);
  const latest = useRef<PendingRevisions | null>(null);

  useEffect(() => {
    if (!doc || !viewer) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;
    let restUntil = 0;
    const read = (): void => {
      frame = undefined;
      const from = performance.now();
      const pending = liveRevisions(doc, viewer);
      latest.current = pending;
      const said = pending ? JSON.stringify([pending.tracking, pending.changes]) : "";
      setState((s) => {
        if (s?.doc === doc && s.viewer === viewer && s.said === said) return s;
        return { doc, viewer, said, live: pending && { changes: pending.changes, tracking: pending.tracking, latest: () => latest.current ?? pending } };
      });
      const now = performance.now();
      restUntil = now + REST * (now - from);
    };
    const onUpdate = (): void => {
      if (timer !== undefined || frame !== undefined) return;
      const rest = restUntil - performance.now();
      const ask = (): void => {
        timer = undefined;
        frame = requestAnimationFrame(read);
      };
      if (rest > 0) timer = setTimeout(ask, rest);
      else ask();
    };
    doc.on("update", onUpdate);
    onUpdate();
    return () => {
      doc.off("update", onUpdate);
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [doc, viewer]);

  // What was worked out for another document or reader is nobody's.
  return state && state.doc === doc && state.viewer === viewer ? state.live : null;
}
