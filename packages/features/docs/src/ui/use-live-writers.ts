"use client";

import { useEffect, useState } from "react";
import { getMarkdown, LIVE_FOR_MS, liveView, movesAfter, teamsIn, teamsWithLines, type LiveView, type Move } from "@markbase/shared/docs";
import { docCrdtPool } from "./doc-crdt-pool";
import { useDocsPorts } from "./ports";

/** How often the view is worked out again while edits stream in. */
const REFRESH_MS = 250;
/** How many of the latest moves the view lists. */
const LISTED = 30;

export interface LiveWriters extends LiveView {
  /** The latest moves, newest first. */
  latest: Move[];
  /** The time the view was worked out at. */
  now: number;
}

/**
 * Who is writing in an open document, kept up to date while `enabled`. Null
 * until the document is open. The moves are collected as they arrive: the
 * document itself holds only its latest versions (version-archive.ts), so a
 * view opened in the middle of a busy page fills up over the first minutes.
 */
export function useLiveWriters(docId: string, enabled: boolean): LiveWriters | null {
  const [view, setView] = useState<LiveWriters | null>(null);
  const ports = useDocsPorts();

  useEffect(() => {
    if (!enabled) return;
    const pool = docCrdtPool(ports);
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stop = (): void => {};

    const start = async (): Promise<void> => {
      // `join`, not `acquire`: opening the document is the editor's (useDocVersions).
      const pending = pool.join(docId);
      if (!pending) {
        retry = setTimeout(() => void start(), 300);
        return;
      }
      const { doc } = await pending;
      if (stopped) {
        pool.release(docId);
        return;
      }
      let moves: Move[] = [];
      // Kept apart from the moves, which are dropped as they age. A team that
      // was quiet since before the versions held here is known by its lines.
      const teams = new Set(teamsWithLines(doc));
      let last = -1;
      const refresh = (): void => {
        const now = Date.now();
        const fresh = movesAfter(doc, last);
        if (fresh.length > 0) last = fresh[fresh.length - 1].index;
        for (const sign of teamsIn(fresh)) teams.add(sign);
        moves = [...moves, ...fresh].filter((m, i, all) => now - m.at <= LIVE_FOR_MS || i >= all.length - LISTED);
        setView({ ...liveView(moves, getMarkdown(doc), now, teams), latest: moves.slice(-LISTED).reverse(), now });
      };
      let due: ReturnType<typeof setTimeout> | undefined;
      const soon = (): void => {
        due ??= setTimeout(() => {
          due = undefined;
          refresh();
        }, REFRESH_MS);
      };
      const versions = doc.getArray("versions");
      versions.observe(soon);
      // Writers also stop being live with nothing happening.
      const tick = setInterval(soon, 1_000);
      stop = () => {
        versions.unobserve(soon);
        clearInterval(tick);
        clearTimeout(due);
        pool.release(docId);
      };
      refresh();
    };
    void start();

    return () => {
      stopped = true;
      clearTimeout(retry);
      stop();
      setView(null);
    };
  }, [docId, enabled, ports]);

  return view;
}
