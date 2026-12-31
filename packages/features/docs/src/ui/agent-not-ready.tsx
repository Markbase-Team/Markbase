"use client";

import { CHAT_AGENT_NAMES, INSTALL_COMMANDS, type AgentReadiness, type InstalledAgent } from "@markbase/agent/core/agents";
import { Button } from "@markbase/ui/button";
import { CopyButton } from "@markbase/ui/copy-button";

/** What stands in the panel for an agent that is not installed here, or not signed in. */
export function AgentNotReady({ agent, readiness, onOpen }: { agent: InstalledAgent; readiness: Exclude<AgentReadiness, "ready">; onOpen: () => void }) {
  const name = CHAT_AGENT_NAMES[agent];
  if (readiness === "signed-out") {
    return (
      <div className="flex flex-col items-center gap-3 text-center text-balance text-muted-foreground">
        <p>{name} isn’t signed in on this Mac. It opens in Terminal, where you sign in once.</p>
        <Button type="button" variant="accent" onClick={onOpen}>
          Sign in to {name}
        </Button>
      </div>
    );
  }
  const command = INSTALL_COMMANDS[agent];
  return (
    <div className="flex flex-col items-center gap-3 text-center text-balance text-muted-foreground">
      <p>{name} isn’t installed on this Mac. Run this in Terminal, then come back here.</p>
      <div className="flex max-w-full items-center gap-1 rounded-lg bg-muted py-1 pr-1 pl-3 text-foreground">
        <code className="truncate text-xs">{command}</code>
        <CopyButton text={command} label="Copy command" iconOnly />
      </div>
    </div>
  );
}
