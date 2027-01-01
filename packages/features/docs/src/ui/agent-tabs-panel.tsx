"use client";

import { useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { CHAT_AGENTS, CHAT_AGENT_NAMES } from "@markbase/agent/core/agents";
import { isDesktopApp } from "@markbase/shared/host";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@markbase/ui/dropdown-menu";
import { cn } from "@markbase/ui/utils";
import { AgentChatDock, AgentMark } from "./agent-chat-dock";
import { closeAgentTab, openAgentTab, selectAgentTab, useAgentTabs, type AgentTab } from "./agent-tabs";
import { localAgent, useDocsPorts } from "./ports";
import { NewTabButton, TAB_ROW, TabRow, TabStrip, noDragOn } from "./tab-strip";

type DockProps = Omit<ComponentProps<typeof AgentChatDock>, "tabId" | "shown" | "bar">;

/**
 * The agent panel: a tab for each conversation, and a + for another. Where the
 * agent is not on this machine there is one conversation and no tabs: Markbase's
 * own answers one request of an account at a time.
 */
export function AgentTabsPanel(
  props: DockProps & {
    /** Where its top line goes, when that is not in the panel: the workspace's top strip. Null until it is there. */
    strip?: HTMLElement | null;
  }
) {
  const { agent } = useDocsPorts();
  return localAgent(agent) ? <Tabs {...props} /> : <OneChat {...props} />;
}

function OneChat({ strip, ...dock }: ComponentProps<typeof AgentTabsPanel>) {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  if (strip === undefined) return <AgentChatDock {...dock} />;
  return (
    <>
      {strip &&
        createPortal(
          <div className="flex min-w-0 flex-1 items-center gap-2 pr-2 pl-4 text-sm">
            <AgentMark agent="claude" />
            <span className="truncate font-medium">{dock.agentName}</span>
            <div ref={setBar} className="ml-auto flex shrink-0 items-center gap-2" />
          </div>,
          strip
        )}
      <AgentChatDock {...dock} bar={bar} />
    </>
  );
}

function Tabs({ embedded = false, selection, strip, ...dock }: ComponentProps<typeof AgentTabsPanel>) {
  const { vaultId } = dock;
  const { tabs, active } = useAgentTabs(vaultId);
  const isDesktop = isDesktopApp();
  // Where the conversation shown puts what belongs beside the tabs.
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const line = (
    <>
      <div className={TAB_ROW}>
        <TabRow
          tabs={tabs.map((tab) => ({
            tabId: tab.id,
            title: tab.title ?? CHAT_AGENT_NAMES[tab.agent],
            label: labelOf(tab),
            icon: tab.running ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <AgentMark agent={tab.agent} />,
            pinned: false,
            fixed: tabs.length === 1,
          }))}
          activeTabId={active}
          onSelect={(id) => selectAgentTab(vaultId, id)}
          onClose={(id) => closeAgentTab(vaultId, id)}
          isDesktop={isDesktop}
        />
        <NewAgentTab vaultId={vaultId} isDesktop={isDesktop} />
      </div>
      <div ref={setBar} className={cn("relative z-10 flex shrink-0 items-center gap-2 pr-2 empty:hidden", noDragOn(isDesktop))} />
    </>
  );
  return (
    <div className={cn("flex h-full w-full min-w-0 flex-col bg-background text-sm", !embedded && "border-l")}>
      {strip === undefined ? <TabStrip isDesktop={isDesktop}>{line}</TabStrip> : strip && createPortal(line, strip)}
      {/* All stay mounted, since a conversation goes on while another is shown, and
          laid out, so that each is still at its end when it is shown again. */}
      <div className="relative min-h-0 flex-1">
        {tabs.map((tab) => (
          <div key={tab.id} role="group" aria-label={labelOf(tab)} className={cn("absolute inset-0", tab.id !== active && "invisible")}>
            <AgentChatDock {...dock} embedded tabId={tab.id} shown={tab.id === active} bar={bar} selection={tab.id === active ? selection : null} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** What a tab is called in full: who it is with, what about, and whether it is at work. */
const labelOf = ({ agent, title, running }: AgentTab): string =>
  `${CHAT_AGENT_NAMES[agent]}${title ? `: ${title}` : ""}${running ? " (working)" : ""}`;

/** The + after the tabs: which agent, where there is more than one to choose. */
function NewAgentTab({ vaultId, isDesktop }: { vaultId: string; isDesktop: boolean }) {
  const { agent } = useDocsPorts();
  if (!agent?.installed) return <NewTabButton label="New agent tab" isDesktop={isDesktop} onClick={() => openAgentTab(vaultId, "claude")} />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <NewTabButton label="New agent tab" isDesktop={isDesktop} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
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
