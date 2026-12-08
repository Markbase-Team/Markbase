"use client";

// A message for the agent from somewhere other than its composer: the Flags
// panel's "Fix with agent". The chat may not be on screen when it is asked,
// so the message waits here until a chat takes it.

import { useEffect } from "react";

const waiting: string[] = [];
const takers = new Set<(message: string) => void>();

function hand(): void {
  const take = [...takers][0];
  if (!take) return;
  for (const message of waiting.splice(0)) take(message);
}

/** Send the agent a message: the open chat takes it, or the next one to open does. */
export function askAgent(message: string): void {
  waiting.push(message);
  hand();
}

/** Take the messages asked of the agent. Null: this chat cannot run one, and takes none. */
export function useAgentRequests(take: ((message: string) => void) | null): void {
  useEffect(() => {
    if (!take) return;
    takers.add(take);
    hand();
    return () => {
      takers.delete(take);
    };
  }, [take]);
}
