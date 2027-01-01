"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { CHAT_AGENTS, CHAT_AGENT_NAMES, isChatAgent, type ChatAgent } from "@markbase/agent/core/agents";
import { PERMISSIONS, PERMISSION_WORDS, type Permission } from "@markbase/agent/core/permissions";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { Switch } from "@markbase/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@markbase/ui/tabs";
import type { AgentPermissionsPort } from "./ports";

// What each agent may reach on this Mac: the page with its switches, and the
// request in a conversation when a step was refused. Both are kept by the host,
// which holds the agents to them.

type Kept = Record<ChatAgent, Permission[]>;

/** What an agent may do, as against where. */
const ACTIONS: readonly Permission[] = ["edit", "control"];
const PLACES = PERMISSIONS.filter((p) => !ACTIONS.includes(p));

const failed = (error?: string) => toast.error(error ?? "That could not be changed.");

/** The permissions of every agent, opened on one of them. */
export function AgentPermissionsDialog({ port, agent, open, onOpenChange }: { port: AgentPermissionsPort; agent: ChatAgent; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="quiet-scrollbar sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Agent permissions</DialogTitle>
          <DialogDescription>What each agent can reach on this Mac when it works in Markbase.</DialogDescription>
        </DialogHeader>
        <Switches port={port} agent={agent} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the dialog's content, so it asks afresh each time it is opened. */
function Switches({ port, agent: first }: { port: AgentPermissionsPort; agent: ChatAgent }) {
  const [agent, setAgent] = useState(first);
  const [kept, setKept] = useState<Kept | null>(null);
  const [setting, setSetting] = useState(false);
  const read = useCallback(() => port.get().then(setKept, () => failed("The permissions could not be read.")), [port]);
  useEffect(() => void read(), [read]);

  if (!kept) return <Loader2 className="mx-auto my-8 size-4 animate-spin text-muted-foreground" />;

  const set = async (permission: Permission, on: boolean) => {
    setSetting(true);
    const { ok, error } = await port.set(agent, permission, on).catch((): { ok: boolean; error?: string } => ({ ok: false }));
    if (!ok) failed(error);
    await read();
    setSetting(false);
  };
  const row = (permission: Permission) => {
    const { name, about } = PERMISSION_WORDS[permission];
    return (
      <label key={permission} className="flex items-center gap-3 py-2">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{name}</span>
          <span className="block text-muted-foreground">{about}</span>
        </span>
        <Switch checked={kept[agent].includes(permission)} disabled={setting} onCheckedChange={(on) => void set(permission, on)} aria-label={name} />
      </label>
    );
  };

  return (
    <Tabs value={agent} onValueChange={(v) => isChatAgent(v) && setAgent(v)}>
      <TabsList className="grid w-full grid-cols-3">
        {CHAT_AGENTS.map((a) => (
          <TabsTrigger key={a} value={a}>
            {CHAT_AGENT_NAMES[a]}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={agent} className="space-y-4">
        <section>
          <h3 className="pt-2 text-xs text-muted-foreground">Places it can open</h3>
          <div className="divide-y">
            <div className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Your vaults</span>
                <span className="block text-muted-foreground">It reads and writes your documents there.</span>
              </span>
              <span className="text-muted-foreground">Always on</span>
            </div>
            {PLACES.map(row)}
          </div>
        </section>
        <section>
          <h3 className="text-xs text-muted-foreground">What it can do</h3>
          <div className="divide-y">{ACTIONS.map(row)}</div>
        </section>
        <p className="text-muted-foreground">
          macOS enforces these for {CHAT_AGENT_NAMES[agent]} and every command it runs. Turning one off interrupts it, though a command already running may finish. They don’t cover the internet, connected services, or agents you start outside Markbase.
        </p>
      </TabsContent>
    </Tabs>
  );
}

/** In the conversation: what the agent was refused, for the person to allow or keep off. */
export function AgentAsks({
  port,
  agent,
  asks,
  onAnswer,
  onOpenPermissions,
}: {
  port: AgentPermissionsPort;
  agent: ChatAgent;
  asks: readonly Permission[];
  /** One is answered: allowed, or kept off. */
  onAnswer: (permission: Permission, allowed: boolean) => void;
  onOpenPermissions: () => void;
}) {
  const [setting, setSetting] = useState(false);
  const name = CHAT_AGENT_NAMES[agent];
  const allow = async (permission: Permission) => {
    setSetting(true);
    const { ok, error } = await port.set(agent, permission, true).catch((): { ok: boolean; error?: string } => ({ ok: false }));
    setSetting(false);
    if (ok) onAnswer(permission, true);
    else failed(error);
  };
  return (
    <div role="group" aria-label={`${name} needs your permission`} className="space-y-3 rounded-xl border bg-background p-3">
      {asks.map((permission) => (
        <div key={permission} className="space-y-2">
          <p className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>
              {name} tried to {PERMISSION_WORDS[permission].reach}. That’s off for {name}.
            </span>
          </p>
          <div className="flex gap-2 pl-6">
            <Button type="button" size="sm" variant="accent" disabled={setting} onClick={() => void allow(permission)} aria-label={`Allow: ${PERMISSION_WORDS[permission].name}`}>
              Allow
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={setting} onClick={() => onAnswer(permission, false)} aria-label={`Keep off: ${PERMISSION_WORDS[permission].name}`}>
              Keep off
            </Button>
          </div>
        </div>
      ))}
      <p className="pl-6 text-xs text-muted-foreground">
        Allowed stays on until you turn it off in{" "}
        <button type="button" onClick={onOpenPermissions} className="underline underline-offset-2 hover:text-foreground">
          {name}’s permissions
        </button>
        .
      </p>
    </div>
  );
}

/** What is said for the person when they have allowed something, for the agent to go on. */
export const allowedMessage = (allowed: readonly Permission[]): string =>
  `I turned this on for you: ${allowed.map((p) => PERMISSION_WORDS[p].name).join(", ")}. Go on.`;
