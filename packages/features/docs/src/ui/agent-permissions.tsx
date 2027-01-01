"use client";

import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { CHAT_AGENTS, CHAT_AGENT_NAMES, isChatAgent, type ChatAgent } from "@markbase/agent/core/agents";
import { PERMISSIONS, PERMISSION_WORDS, type Permission } from "@markbase/agent/core/permissions";
import { Button } from "@markbase/ui/button";
import { useNavigation } from "@markbase/ui/navigation";
import { Switch } from "@markbase/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@markbase/ui/tabs";
import { ConnectionPage } from "./connection-page";
import { useDocsPorts, type AgentPermissionsPort } from "./ports";

// What each agent may reach on this Mac: the tab with its switches, and the
// request in a conversation when a step was refused. Both are kept by the host,
// which holds the agents to them.

type Kept = Record<ChatAgent, Permission[]>;

/** What an agent may do, as against where. */
const ACTIONS: readonly Permission[] = ["edit", "control"];
const PLACES = PERMISSIONS.filter((p) => !ACTIONS.includes(p));

const failed = (error?: string) => toast.error(error ?? "That could not be changed.");

// Permissions change in two places that can stand side by side, the tab and a
// conversation beside it, so each hears what the other changed.
type Change = { agent: ChatAgent; permission: Permission; on: boolean };
const heard = new Set<(change: Change) => void>();
const onChange = (cb: (change: Change) => void) => {
  heard.add(cb);
  return () => void heard.delete(cb);
};
async function change(port: AgentPermissionsPort, { agent, permission, on }: Change): Promise<void> {
  const { ok, error } = await port.set(agent, permission, on).catch((): { ok: boolean; error?: string } => ({ ok: false }));
  if (ok) heard.forEach((cb) => cb({ agent, permission, on }));
  else failed(error);
}

// The agent whose permissions the tab shows: the last one asked for.
let shownAgent: ChatAgent = "claude";
const watching = new Set<() => void>();
const watchShown = (cb: () => void) => {
  watching.add(cb);
  return () => void watching.delete(cb);
};
function showPermissionsOf(agent: ChatAgent): void {
  shownAgent = agent;
  watching.forEach((cb) => cb());
}

/** To the Permissions tab, at this agent's. */
export function PermissionsLink({ agent, children, ...rest }: { agent: ChatAgent; children: ReactNode; className?: string; title?: string; "aria-label"?: string }) {
  const { Link, routes } = useNavigation();
  return (
    <Link href={routes.permissions()} onClick={() => showPermissionsOf(agent)} {...rest}>
      {children}
    </Link>
  );
}

/** The Permissions tab: what each agent may reach. */
export function PermissionsTab() {
  const port = useDocsPorts().agent?.permissions;
  return (
    <ConnectionPage title="Permissions">
      {port ? (
        <>
          <p className="mt-2 mb-6 text-sm text-muted-foreground">What each agent can reach on this Mac when it works in Markbase.</p>
          <div className="pb-8 text-sm">
            <Switches port={port} />
          </div>
        </>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">Permissions are set in the Mac app, where your agents run.</p>
      )}
    </ConnectionPage>
  );
}

function Switches({ port }: { port: AgentPermissionsPort }) {
  const agent = useSyncExternalStore(watchShown, () => shownAgent, () => shownAgent);
  const [kept, setKept] = useState<Kept | null>(null);
  const [setting, setSetting] = useState(false);
  const read = useCallback(() => port.get().then(setKept, () => failed("The permissions could not be read.")), [port]);
  useEffect(() => {
    void read();
    return onChange(() => void read());
  }, [read]);

  if (!kept) return <Loader2 className="mx-auto my-8 size-4 animate-spin text-muted-foreground" />;

  const set = async (permission: Permission, on: boolean) => {
    setSetting(true);
    await change(port, { agent, permission, on });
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
    <Tabs value={agent} onValueChange={(v) => isChatAgent(v) && showPermissionsOf(v)}>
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
}: {
  port: AgentPermissionsPort;
  agent: ChatAgent;
  asks: readonly Permission[];
  /** One is answered: allowed, here or in the Permissions tab, or kept off. */
  onAnswer: (permission: Permission, allowed: boolean) => void;
}) {
  const [setting, setSetting] = useState(false);
  const name = CHAT_AGENT_NAMES[agent];
  const answered = useEffectEvent((c: Change) => {
    if (c.on && c.agent === agent && asks.includes(c.permission)) onAnswer(c.permission, true);
  });
  useEffect(() => onChange((c) => answered(c)), []);
  const allow = async (permission: Permission) => {
    setSetting(true);
    await change(port, { agent, permission, on: true });
    setSetting(false);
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
        <PermissionsLink agent={agent} className="underline underline-offset-2 hover:text-foreground">
          {name}’s permissions
        </PermissionsLink>
        .
      </p>
    </div>
  );
}

/** What is said for the person when they have allowed something, for the agent to go on. */
export const allowedMessage = (allowed: readonly Permission[]): string =>
  `I turned this on for you: ${allowed.map((p) => PERMISSION_WORDS[p].name).join(", ")}. Go on.`;
