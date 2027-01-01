"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { CHAT_AGENTS, CHAT_AGENT_NAMES } from "@markbase/agent/core/agents";
import { isDesktopApp } from "@markbase/shared/host";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@markbase/ui/dropdown-menu";
import { cn } from "@markbase/ui/utils";
import { AgentChatDock, AgentMark } from "./agent-chat-dock";
import { composerButtonCls } from "./agent-chat-thread";
import { closeAgentTab, openAgentTab, selectAgentTab, useAgentTabs, type AgentTab } from "./agent-tabs";
import { localAgent, useDocsPorts } from "./ports";

type DockProps = Omit<ComponentProps<typeof AgentChatDock>, "tabId" | "shown" | "bar">;

const NO_DRAG = "[-webkit-app-region:no-drag] [&_svg]:[-webkit-app-region:no-drag]";

/**
 * The agent panel: a tab for each conversation, and a + for another. Where the
 * agent is not on this machine there is one conversation and no tabs: Markbase's
 * own answers one request of an account at a time.
 */
export function AgentTabsPanel(props: DockProps) {
  const { agent } = useDocsPorts();
  return localAgent(agent) ? <Tabs {...props} /> : <AgentChatDock {...props} />;
}

function Tabs({ embedded = false, selection, ...dock }: DockProps) {
  const { vaultId } = dock;
  const { tabs, active } = useAgentTabs(vaultId);
  // Where the conversation shown puts what belongs beside the tabs.
  const [bar, setBar] = useState<HTMLElement | null>(null);
  return (
    <div className={cn("flex h-full w-full min-w-0 flex-col bg-background text-sm", !embedded && "border-l")}>
      {/* A drag region on desktop, like the strip of documents above it: the window has no title bar. */}
      <header className={cn("flex shrink-0 items-center gap-1 px-3 py-2", isDesktopApp() && "[-webkit-app-region:drag]")}>
        <div role="tablist" aria-label="Agents" className="quiet-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => (
            <Tab key={tab.id} vaultId={vaultId} tab={tab} active={tab.id === active} closable={tabs.length > 1} />
          ))}
        </div>
        <NewTab vaultId={vaultId} />
        <div ref={setBar} className="ml-auto flex shrink-0 items-center gap-2" />
      </header>
      {/* All stay mounted, since a conversation goes on while another is shown, and
          laid out, so that each is still at its end when it is shown again. */}
      <div className="relative min-h-0 flex-1">
        {tabs.map((tab) => (
          <div key={tab.id} role="tabpanel" aria-label={labelOf(tab)} className={cn("absolute inset-0", tab.id !== active && "invisible")}>
            <AgentChatDock {...dock} embedded tabId={tab.id} shown={tab.id === active} bar={bar} selection={tab.id === active ? selection : null} />
          </div>
        ))}
      </div>
    </div>
  );
}

const labelOf = ({ agent, title }: AgentTab): string => (title ? `${CHAT_AGENT_NAMES[agent]}: ${title}` : CHAT_AGENT_NAMES[agent]);

function Tab({ vaultId, tab, active, closable }: { vaultId: string; tab: AgentTab; active: boolean; closable: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  const close = () => closeAgentTab(vaultId, tab.id);
  return (
    <div
      ref={ref}
      // Middle-click closes, as it does a document's tab.
      onMouseDown={(e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        close();
      }}
      className={cn(
        "group flex max-w-40 items-center rounded-md transition-colors",
        NO_DRAG,
        // The others give way first, down to their mark.
        active ? "min-w-24 shrink bg-muted font-medium text-foreground" : "min-w-8 shrink-[3] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        aria-label={tab.running ? `${labelOf(tab)} (working)` : labelOf(tab)}
        title={labelOf(tab)}
        onClick={() => selectAgentTab(vaultId, tab.id)}
        className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden px-2 py-1"
      >
        {tab.running ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <AgentMark agent={tab.agent} />}
        <span className="truncate">{tab.title ?? CHAT_AGENT_NAMES[tab.agent]}</span>
      </button>
      {closable && (
        <button
          type="button"
          onClick={close}
          aria-label={`Close ${labelOf(tab)}`}
          title={tab.running ? "Stop and close" : "Close"}
          className={cn("mr-1 size-5 shrink-0 place-items-center rounded hover:bg-background hover:text-foreground", active ? "grid" : "hidden group-hover:grid")}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** The + after the tabs: which agent, where there is more than one to choose. */
function NewTab({ vaultId }: { vaultId: string }) {
  const { agent } = useDocsPorts();
  const look = { type: "button" as const, "aria-label": "New agent tab", title: "New agent tab", className: cn(composerButtonCls, "shrink-0", NO_DRAG) };
  if (!agent?.installed) {
    return (
      <button {...look} onClick={() => openAgentTab(vaultId, "claude")}>
        <Plus className="size-4" />
      </button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button {...look}>
          <Plus className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40">
        {CHAT_AGENTS.map((a) => (
          <DropdownMenuItem key={a} onSelect={() => openAgentTab(vaultId, a)}>
            <AgentMark agent={a} />
            {CHAT_AGENT_NAMES[a]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
