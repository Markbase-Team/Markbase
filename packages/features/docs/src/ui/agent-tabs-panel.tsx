"use client";

import { useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { CHAT_AGENT_NAMES } from "@markbase/agent/core/agents";
import { isDesktopApp } from "@markbase/shared/host";
import { cn } from "@markbase/ui/utils";
import { AgentChatDock, AgentMark } from "./agent-chat-dock";
import { closeAgentTab, openAgentTab, selectAgentTab, useAgentTabs, useTabAgent, type AgentTab } from "./agent-tabs";
import { chatAgentName, useDocsPorts } from "./ports";
import { NewTabButton, TAB_ROW, TabRow, TabStrip, noDragOn } from "./tab-strip";

type DockProps = Omit<ComponentProps<typeof AgentChatDock>, "tabId" | "shown" | "bar">;

/**
 * The agent panel: a tab for each conversation, and a + for another with the
 * same agent. The same on the website, where the agent is Markbase's own and
 * answers one request of an account at a time: what is sent from another tab
 * meanwhile waits in it (AgentChatDock). Where no agent can chat there are no
 * tabs, and the panel says so.
 */
export function AgentTabsPanel(
  props: DockProps & {
    /** Where its top line goes, when that is not in the panel: the workspace's top strip. Null until it is there. */
    strip?: HTMLElement | null;
  }
) {
  const { agent } = useDocsPorts();
  return agent ? <Tabs {...props} /> : <NoChat {...props} />;
}

function NoChat({ strip, ...dock }: ComponentProps<typeof AgentTabsPanel>) {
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
  const { agent } = useDocsPorts();
  const shown = useTabAgent(agent, vaultId, active);
  const nameOf = (tab: AgentTab) => chatAgentName(agent, tab.agent);
  const isDesktop = isDesktopApp();
  // Where the conversation shown puts what belongs beside the tabs.
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const line = (
    <>
      <div className={TAB_ROW}>
        <TabRow
          tabs={tabs.map((tab) => ({
            tabId: tab.id,
            // Short, for a narrow tab: whose Claude it is, the full name says.
            title: tab.title ?? CHAT_AGENT_NAMES[tab.agent],
            label: labelOf(nameOf(tab), tab),
            icon: tab.running ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <AgentMark agent={tab.agent} />,
            pinned: false,
            fixed: tabs.length === 1,
          }))}
          activeTabId={active}
          onSelect={(id) => selectAgentTab(vaultId, id)}
          onClose={(id) => closeAgentTab(vaultId, id)}
          isDesktop={isDesktop}
        />
        {/* Another with the agent shown. A different one is chosen beside the bot button (AgentMenu). */}
        <NewTabButton label={`New ${chatAgentName(agent, shown)} tab`} isDesktop={isDesktop} onClick={() => openAgentTab(vaultId, shown)} />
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
          <div key={tab.id} role="group" aria-label={labelOf(nameOf(tab), tab)} className={cn("absolute inset-0", tab.id !== active && "invisible")}>
            <AgentChatDock {...dock} embedded tabId={tab.id} shown={tab.id === active} bar={bar} selection={tab.id === active ? selection : null} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** What a tab is called in full: who it is with, what about, and whether it is at work. */
const labelOf = (name: string, { title, running }: AgentTab): string =>
  `${name}${title ? `: ${title}` : ""}${running ? " (working)" : ""}`;
