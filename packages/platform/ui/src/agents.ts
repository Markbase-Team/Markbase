"use client";

import { useEffect, useState } from "react";
import { api } from "@markbase/shared/api-client";
import type { AgentId, ConnectedAgent, MeAgents } from "@markbase/shared/connect-links";
import { peekGet, refreshGet, subscribeAppCache } from "./app-cache";

// The agents connected to the signed-in account (GET /api/v1/me/agents).
// Connecting happens in another app (Claude, a terminal), so this goes back to
// the server when a reader mounts, at most every half minute, rather than
// keeping the first answer for the app's life. A disconnect here asks again at
// once, and every reader follows the cache.

export const AGENTS_URL = "/api/v1/me/agents";
const MAX_AGE_MS = 30_000;

/** The connected agents; null until the first answer, and if none comes. */
export function useConnectedAgents(): ConnectedAgent[] | null {
  const [agents, setAgents] = useState<ConnectedAgent[] | null>(() => peekGet<MeAgents>(AGENTS_URL)?.agents ?? null);
  useEffect(() => {
    let live = true;
    const unsubscribe = subscribeAppCache(() => {
      const cached = peekGet<MeAgents>(AGENTS_URL);
      if (cached) setAgents(cached.agents ?? []);
    });
    refreshGet<MeAgents>(AGENTS_URL, MAX_AGE_MS)
      .then((d) => live && setAgents(d.agents ?? []))
      .catch(() => {});
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
  return agents;
}

/** Disconnect an agent: its keys stop working. Rejects when the server refuses. */
export async function disconnectAgent(agent: AgentId): Promise<void> {
  await api.json(`${AGENTS_URL}/${agent}`, { method: "DELETE" });
  await refreshGet<MeAgents>(AGENTS_URL);
}
