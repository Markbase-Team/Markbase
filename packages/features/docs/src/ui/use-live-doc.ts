"use client";

// A document as it changes, for a panel beside the editor: the editor's own
// open Y.Doc from the warm pool, and a tick that advances a moment after each
// change settles, so a panel that asks the server about the document asks
// again once what was just typed has been saved.
//
// One place for the join-and-watch dance that the Analytics, Status and
// Timeline panels all need; each of them used to carry its own copy.

import { useEffect, useState } from "react";
import type * as Y from "yjs";
import { docCrdtPool } from "./doc-crdt-pool";
import { isLocalDocId } from "./local-file-crdt";
import { useDocsPorts } from "./ports";

export interface LiveDoc {
  /** The open document, once the editor has opened it and this joined it. */
  ydoc: Y.Doc | null;
  /** Advances after a change settles; the server has the change by then. */
  tick: number;
  /** A loose file on the desktop: there is no server copy to ask about. */
  local: boolean;
  /** "unavailable": the editor never opened it (a file that failed to load). */
  join: "pending" | "joined" | "unavailable";
}

/**
 * How long after the last change the server is asked again. Longer than the
 * pause the editor waits before saving the document (transport.ts), so the
 * answer includes what was just typed.
 */
const REFRESH_MS = 1_500;
/**
 * And once more, later: a save can take longer than that to land — a slow
 * connection, or the desktop, which uploads on its own schedule.
 */
const RECHECK_MS = 6_000;
/** A loose file is worked out here; that only waits for typing to pause. */
const SETTLE_MS = 600;
/** How often, and how many times, to look for the editor's open document. */
const JOIN_RETRY_MS = 300;
const JOIN_TRIES = 20;

/** Pass `enabled: false` (panel closed) to join nothing. */
export function useLiveDoc(docId: string, enabled: boolean): LiveDoc {
  const ports = useDocsPorts();
  const local = isLocalDocId(docId);
  const [state, setState] = useState<{ docId: string; ydoc: Y.Doc | null; tick: number; join: LiveDoc["join"] }>({ docId, ydoc: null, tick: 0, join: "pending" });

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let joined: Y.Doc | null = null;
    let joinTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let recheckTimer: ReturnType<typeof setTimeout> | undefined;

    const bump = (): void => {
      if (!disposed) setState((s) => ({ ...s, docId, tick: s.tick + 1 }));
    };
    const onUpdate = (): void => {
      clearTimeout(refreshTimer);
      clearTimeout(recheckTimer);
      if (local) {
        refreshTimer = setTimeout(bump, SETTLE_MS);
        return;
      }
      refreshTimer = setTimeout(bump, REFRESH_MS);
      recheckTimer = setTimeout(bump, RECHECK_MS);
    };
    // The panel can mount before the editor has opened the document; look
    // again briefly. `join`, never `acquire`: opening belongs to the editor.
    const join = async (triesLeft: number): Promise<void> => {
      const pending = docCrdtPool(ports).join(docId);
      if (!pending) {
        if (triesLeft > 0) joinTimer = setTimeout(() => void join(triesLeft - 1), JOIN_RETRY_MS);
        else if (!disposed) setState((s) => ({ ...s, docId, join: "unavailable" }));
        return;
      }
      let entry;
      try {
        entry = await pending;
      } catch {
        docCrdtPool(ports).release(docId);
        if (!disposed) setState((s) => ({ ...s, docId, join: "unavailable" }));
        return;
      }
      if (disposed) {
        docCrdtPool(ports).release(docId);
        return;
      }
      joined = entry.doc;
      joined.on("update", onUpdate);
      setState((s) => ({ ...s, docId, ydoc: joined, join: "joined" }));
    };
    void join(JOIN_TRIES);

    return () => {
      disposed = true;
      clearTimeout(joinTimer);
      clearTimeout(refreshTimer);
      clearTimeout(recheckTimer);
      if (joined) {
        joined.off("update", onUpdate);
        docCrdtPool(ports).release(docId);
      }
      setState({ docId, ydoc: null, tick: 0, join: "pending" });
    };
  }, [docId, enabled, local, ports]);

  // A state left over from another document is nobody's.
  const current = state.docId === docId ? state : { ydoc: null, tick: 0, join: "pending" as const };
  return { ydoc: current.ydoc, tick: current.tick, local, join: current.join };
}
