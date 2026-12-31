"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { isChatAgent, type AgentReadiness, type ChatAgent } from "@markbase/agent/core/agents";
import { clearCurrentSession, getCurrentSession } from "./agent-session-store";
import { readLocal, writeLocal } from "./local-store";
import type { AgentPort } from "./ports";

// Which agent the panel talks to: Claude, Codex or Grok. One choice for the
// whole app, kept for the next time, and made in the panel or in the menu above
// a document.

const KEY = "markbase:chat-agent";
const listeners = new Set<() => void>();

function chosen(): ChatAgent {
  const kept = readLocal(KEY);
  return isChatAgent(kept) ? kept : "claude";
}

function subscribe(heard: () => void): () => void {
  listeners.add(heard);
  return () => void listeners.delete(heard);
}

/** Talk to this one from now on. A conversation of another's is left for its history. */
export function chooseChatAgent(agent: ChatAgent, vaultId: string): void {
  const held = getCurrentSession(vaultId);
  if (held && (held.agent ?? "claude") !== agent) clearCurrentSession(vaultId);
  if (chosen() === agent) return;
  writeLocal(KEY, agent);
  for (const heard of listeners) heard();
}

/** Always Claude where the host runs no other. */
export function useChatAgent(port: AgentPort | null): ChatAgent {
  const agent = useSyncExternalStore(subscribe, chosen, () => "claude" as const);
  return port?.installed ? agent : "claude";
}

/**
 * Is the agent the person installed ready to be asked? Null while it is not
 * known, and for Claude, which has its own sign-in (`useClaudeSignedIn`). They
 * install it or sign in outside the app, so it is asked again when they are back.
 */
export function useAgentReadiness(port: AgentPort | null, agent: ChatAgent): { readiness: AgentReadiness | null; ask: () => void } {
  const [known, setKnown] = useState<{ agent: ChatAgent; readiness: AgentReadiness } | null>(null);
  const installed = port?.installed;
  const readiness = known?.agent === agent ? known.readiness : null;
  const ask = useCallback(() => {
    if (!installed || agent === "claude") return;
    installed.readiness(agent).then(
      (said) => setKnown({ agent, readiness: said }),
      // Not known: sending says whether it is.
      () => {}
    );
  }, [installed, agent]);
  useEffect(ask, [ask]);
  useEffect(() => {
    if (readiness === null || readiness === "ready") return;
    window.addEventListener("focus", ask);
    return () => window.removeEventListener("focus", ask);
  }, [readiness, ask]);
  return { readiness, ask };
}
