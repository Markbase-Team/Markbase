"use client";

import { useState } from "react";
import { CHAT_AGENT_NAMES, INSTALL_COMMANDS, type AgentReadiness, type InstalledAgent } from "@markbase/agent/core/agents";
import { Button } from "@markbase/ui/button";
import { CopyButton } from "@markbase/ui/copy-button";
import type { InstalledAgentsPort } from "./ports";

const COLUMN = "flex flex-col items-center gap-3 text-center text-balance text-muted-foreground";

function InTerminal({ command }: { command: string }) {
  return (
    <div className="flex max-w-full items-center gap-1 rounded-lg bg-muted py-1 pr-1 pl-3 text-foreground">
      <code className="truncate text-xs">{command}</code>
      <CopyButton text={command} label="Copy command" iconOnly />
    </div>
  );
}

/** Updating an agent from here: whether it is under way, and why it did not work. */
export function useAgentUpdate(agent: InstalledAgent, update: InstalledAgentsPort["update"] | undefined, onUpdated: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (!update) return;
    setBusy(true);
    setError(null);
    const { ok, error: why } = await update(agent).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    setBusy(false);
    if (ok) onUpdated();
    else setError(why ?? "The update did not finish.");
  };
  return { busy, error, run: () => void run() };
}

/** Why the update did not work, and the command that does it by hand. */
export function UpdateFailed({ agent, error }: { agent: InstalledAgent; error: string }) {
  return (
    <>
      <p role="alert">{error} You can run this in Terminal instead, then come back here.</p>
      <InTerminal command={INSTALL_COMMANDS[agent]} />
    </>
  );
}

function Outdated({ agent, update, onUpdated }: { agent: InstalledAgent; update?: InstalledAgentsPort["update"]; onUpdated: () => void }) {
  const { busy, error, run } = useAgentUpdate(agent, update, onUpdated);
  const name = CHAT_AGENT_NAMES[agent];
  return (
    <div className={COLUMN}>
      <p>The {name} on this Mac is too old to work here.</p>
      {error && <UpdateFailed agent={agent} error={error} />}
      <Button type="button" variant="accent" disabled={busy} onClick={run}>
        {busy ? `Updating ${name}…` : error ? "Try again" : `Update ${name}`}
      </Button>
    </div>
  );
}

/** What stands in the panel for an agent that is not installed here, too old, or not signed in. */
export function AgentNotReady({
  agent,
  readiness,
  onOpen,
  update,
  onUpdated,
}: {
  agent: InstalledAgent;
  readiness: Exclude<AgentReadiness, "ready">;
  onOpen: () => void;
  update?: InstalledAgentsPort["update"];
  onUpdated: () => void;
}) {
  const name = CHAT_AGENT_NAMES[agent];
  if (readiness === "outdated") return <Outdated agent={agent} update={update} onUpdated={onUpdated} />;
  if (readiness === "signed-out") {
    return (
      <div className={COLUMN}>
        <p>{name} isn’t signed in on this Mac. It opens in Terminal, where you sign in once.</p>
        <Button type="button" variant="accent" onClick={onOpen}>
          Sign in to {name}
        </Button>
      </div>
    );
  }
  return (
    <div className={COLUMN}>
      <p>{name} isn’t installed on this Mac. Run this in Terminal, then come back here.</p>
      <InTerminal command={INSTALL_COMMANDS[agent]} />
    </div>
  );
}
