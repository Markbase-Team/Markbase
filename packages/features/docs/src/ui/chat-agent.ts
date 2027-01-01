"use client";

import { useCallback, useEffect, useState } from "react";
import type { AgentReadiness, ChatAgent } from "@markbase/agent/core/agents";
import type { AgentPort } from "./ports";

// Whether an agent the panel can talk to is ready. Which one a conversation is
// with is its tab's (agent-tabs.ts).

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
