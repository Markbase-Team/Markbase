"use client";

import { useEffect, useState } from "react";
import { AgentsHere, editsAfter, LIVE_FOR_MS, type AgentHere } from "@markbase/shared/docs";
import { watchEdits } from "./agent-edits";
import { docCrdtPool } from "./doc-crdt-pool";
import { useDocsPorts } from "./ports";

const NONE: readonly AgentHere[] = [];

/** The agents on an open document now, and what each is doing as far as anyone knows (agent-activity.ts). */
export function useAgentsHere(docId: string, enabled: boolean): readonly AgentHere[] {
  const [agents, setAgents] = useState<readonly AgentHere[]>(NONE);
  const ports = useDocsPorts();

  useEffect(() => {
    if (!enabled) return;
    const pool = docCrdtPool(ports);
    const here = new AgentsHere();
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stop = (): void => {};
    let shown = "[]";
    const refresh = (): void => {
      const now = here.at(Date.now());
      const key = JSON.stringify(now);
      if (key === shown) return;
      shown = key;
      setAgents(now);
    };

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
      // Who wrote here just before the page was opened.
      for (const e of editsAfter(doc, -1)) if (e.byAgent && Date.now() - e.at < LIVE_FOR_MS) here.wrote(e.writer, e.at);
      const stopEdits = watchEdits(doc, (edits, live) => {
        if (!live) return;
        for (const e of edits) if (e.byAgent) here.wrote(e.writer, Date.now());
        refresh();
      });
      const stopActivity = pool.onActivity(docId, (activity) => {
        here.heard(activity, Date.now());
        refresh();
      });
      // An agent also stops being here with nothing happening.
      const tick = setInterval(refresh, 1_000);
      stop = () => {
        stopEdits();
        stopActivity();
        clearInterval(tick);
        pool.release(docId);
      };
      refresh();
    };
    void start();

    return () => {
      stopped = true;
      clearTimeout(retry);
      stop();
      setAgents(NONE);
    };
  }, [docId, enabled, ports]);

  return agents;
}
