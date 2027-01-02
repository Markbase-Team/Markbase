"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { CHAT_AGENT_NAMES, type ChatAgent } from "@markbase/agent/core/agents";
import type { AgentModels } from "@markbase/agent/core/models";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@markbase/ui/dropdown-menu";
import type { AgentPort } from "./ports";

// Which model an agent answers with. The list is the agent's own, read from the
// program itself; which one a conversation uses is its tab's (agent-tabs.ts).

/** What is known of an agent's models. Null while they have not been read. */
type Known = { models: AgentModels; at: number } | "failed" | null;

/** An account can get a new model while the app is open: a list this old is read again when the menu is opened. */
const OLD_MS = 10 * 60_000;

const known = new Map<ChatAgent, Known>();
const reading = new Set<ChatAgent>();
const listeners = new Set<() => void>();

function subscribe(heard: () => void): () => void {
  listeners.add(heard);
  return () => void listeners.delete(heard);
}

function read(port: AgentPort, agent: ChatAgent): void {
  if (!port.models || reading.has(agent)) return;
  const held = known.get(agent) ?? null;
  if (held && held !== "failed" && Date.now() - held.at < OLD_MS) return;
  reading.add(agent);
  const say = (next: Known): void => {
    reading.delete(agent);
    known.set(agent, next);
    for (const heard of listeners) heard();
  };
  port.models(agent).then(
    (models) => say({ models, at: Date.now() }),
    // An older list is better than none.
    () => say(held ?? "failed")
  );
}

/** An agent's models, read once it is `ready` to be asked. */
export function useAgentModels(port: AgentPort | null, agent: ChatAgent, ready: boolean): { models: AgentModels | null; failed: boolean; refresh: () => void } {
  const held = useSyncExternalStore(subscribe, () => known.get(agent) ?? null, () => null);
  const refresh = useCallback(() => {
    if (port && ready) read(port, agent);
  }, [port, agent, ready]);
  useEffect(() => {
    if (!known.has(agent)) refresh();
  }, [agent, refresh]);
  return { models: held && held !== "failed" ? held.models : null, failed: held === "failed", refresh };
}

/** The model to ask with. One chosen before that the agent no longer lists gives way to its standard one. */
export function modelInUse(models: AgentModels | null, chosen: string | null): string | null {
  if (!models) return chosen;
  return models.models.some((m) => m.id === chosen) ? chosen : models.standard;
}

/** The model the next message goes to, and the others to choose from. */
export function ModelMenu({ agent, models, failed, chosen, onChoose, onOpen }: {
  agent: ChatAgent;
  models: AgentModels | null;
  failed: boolean;
  chosen: string | null;
  /** Null is the agent's standard one, whichever that comes to be. */
  onChoose: (model: string | null) => void;
  onOpen: () => void;
}) {
  const name = CHAT_AGENT_NAMES[agent];
  const used = modelInUse(models, chosen);
  const label = models?.models.find((m) => m.id === used)?.name ?? used ?? "Model";
  return (
    <DropdownMenu onOpenChange={(open) => open && onOpen()}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={`Model: ${label}`}
          title={`The model ${name} answers with`}
        >
          <span className="max-w-32 truncate">{label}</span>
          <ChevronDown className="size-3 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="max-h-96 w-72 overflow-y-auto">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{name}&apos;s models</DropdownMenuLabel>
        {models ? (
          <DropdownMenuRadioGroup value={used ?? ""} onValueChange={(id) => onChoose(id === models.standard ? null : id)}>
            {models.models.map((m) => (
              <DropdownMenuRadioItem key={m.id} value={m.id} className="flex flex-col items-start gap-0.5">
                <span className="w-full truncate font-medium">
                  {m.name}
                  {m.id === models.standard && m.name !== "Default" && <span className="font-normal text-muted-foreground"> · default</span>}
                </span>
                {m.about && <span className="text-[11px] text-muted-foreground">{m.about}</span>}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        ) : failed ? (
          <>
            <p className="px-2 py-2 text-xs text-muted-foreground">{name} didn&apos;t list its models. Open this again to retry.</p>
            {chosen && <DropdownMenuItem onSelect={() => onChoose(null)}>Use {name}&apos;s default</DropdownMenuItem>}
          </>
        ) : (
          <div className="flex justify-center py-3">
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Forget every list, for a test that starts afresh. */
export function resetAgentModels(): void {
  known.clear();
  reading.clear();
}
