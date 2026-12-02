"use client";

import { useEffect, useState } from "react";
import type { ConnectedAgent, MeAgents } from "@markbase/shared/connect-links";
import { peekGet, refreshGet } from "./app-cache";

// The agents connected to the signed-in account (GET /api/v1/me/agents).
// Connecting happens in another app (Claude, a terminal), so this goes back to
// the server when a reader mounts, at most every half minute, rather than
// keeping the first answer for the app's life.

export const AGENTS_URL = "/api/v1/me/agents";
const MAX_AGE_MS = 30_000;

/** The connected agents; null until the first answer, and if none comes. */
export function useConnectedAgents(): ConnectedAgent[] | null {
  const [agents, setAgents] = useState<ConnectedAgent[] | null>(() => peekGet<MeAgents>(AGENTS_URL)?.agents ?? null);
  useEffect(() => {
    let live = true;
    refreshGet<MeAgents>(AGENTS_URL, MAX_AGE_MS)
      .then((d) => live && setAgents(d.agents ?? []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return agents;
}
