"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ComponentType,
  type ReactNode,
} from "react";
import { MessageSquare, SquareMousePointer } from "lucide-react";
import type { ChatAgent } from "@markbase/agent/core/agents";
import { AgentLogo } from "@markbase/ui/agent-logo";
import { cn } from "@markbase/ui/utils";
import { ClaudeMark } from "./claude-mark";
import { localAgent, useDocsPorts } from "./ports";

// "Open in agent" — one interface, two implementations. The UI (DocActionSet)
// only ever calls `AgentLauncher.open()`; it never branches on desktop vs web.
//
//   • Claude Code, Codex and Grok open a NATIVE chat docked in the workspace (the
//     agent runs in the vault's local folder on desktop; web shows a desktop-only
//     notice until the cloud transport lands).
//   • The other agents (Cursor / Claude Desktop) still hand off to the host's
//     AgentPort to open the external app in the vault folder.

export type AgentId = "claude-code" | "codex" | "grok" | "cursor" | "claude-desktop";

export type AgentInfo = {
  id: AgentId;
  name: string;
  icon: ComponentType<{ className?: string }>;
  /** Set for one that chats in the panel. */
  chat?: ChatAgent;
  /**
   * Listed, but not yet offered: the menu shows it disabled with a "Coming
   * soon" tag. The row stays so the menu reads the same everywhere and the
   * plan is visible; turning the agent on is deleting this flag.
   */
  comingSoon?: boolean;
};

/** OpenAI's file keeps clear space around the mark, half its width: drawn larger, the mark is the size of the icons beside it. */
const CodexMark = ({ className }: { className?: string }) => <AgentLogo agent="codex" className={cn(className, "scale-[1.9]")} />;
const GrokMark = ({ className }: { className?: string }) => <AgentLogo agent="grok" className={className} />;

// The agents shown in the menu. Same list everywhere; availability + behaviour
// come from the active launcher.
export const AGENTS: AgentInfo[] = [
  { id: "claude-code", name: "Claude Code", icon: ClaudeMark, chat: "claude" },
  { id: "codex", name: "Codex", icon: CodexMark, chat: "codex" },
  { id: "grok", name: "Grok", icon: GrokMark, chat: "grok" },
  { id: "cursor", name: "Cursor", icon: SquareMousePointer, comingSoon: true },
  { id: "claude-desktop", name: "Claude Desktop", icon: MessageSquare, comingSoon: true },
];

/** Agents that render as a native in-app chat rather than opening an external
 *  app — those are launched by the panel, not here. */
const chatOf = (id: AgentId): ChatAgent | undefined => AGENTS.find((a) => a.id === id)?.chat;

/** The mark of an agent that chats in the panel. */
export const chatAgentIcon = (agent: ChatAgent) => AGENTS.find((a) => a.chat === agent)?.icon ?? ClaudeMark;

export type AgentContext = { vaultId: string; docId?: string; docPath?: string };

export interface AgentLauncher {
  /** How this environment opens agents — for a hint in the menu header. "hosted": Markbase's own answers in the panel, and there is nothing else to open. */
  mode: "local" | "cloud" | "hosted";
  /** Whether this environment can open `id` (for disabling menu items). */
  available(id: AgentId): boolean;
  /** Open an EXTERNAL agent (Cursor / Claude Desktop) in the vault folder.
   *  Native chat is opened by the doc panel, not through here. */
  open(id: AgentId, ctx: AgentContext): void;
}

const Ctx = createContext<AgentLauncher | null>(null);

/** The active launcher, or null where none is provided (e.g. the guest page). */
export function useAgentLauncher(): AgentLauncher | null {
  return useContext(Ctx);
}

export function AgentLauncherProvider({ children }: { children: ReactNode }) {
  // A host with an agent port can open agents in the vault's folder; a browser
  // (no port) cannot, and that is the whole local/cloud distinction here.
  const ports = useDocsPorts();
  const agent = localAgent(ports.agent);
  const hosted = !!ports.agent?.hosted;

  const open = useCallback(
    (id: AgentId, ctx: AgentContext) => {
      if (chatOf(id)) return; // handled by the panel
      // External app, on a host that has one.
      if (agent) {
        void agent.open(id, ctx.vaultId, ctx.docId);
        return;
      }
      console.info(
        `[agent] open ${id} on doc ${ctx.docId ?? "?"} (vault ${ctx.vaultId}) — web cloud-session endpoint not wired yet`
      );
    },
    [agent]
  );

  const launcher = useMemo<AgentLauncher>(
    () => ({
      mode: hosted ? "hosted" : agent ? "local" : "cloud",
      // Claude's chat is offered everywhere; Codex and Grok where the host runs
      // them, and external apps where it opens them.
      available: (id) => {
        const chat = chatOf(id);
        if (chat) return chat === "claude" || !!agent?.installed;
        return agent !== null;
      },
      open,
    }),
    [agent, hosted, open]
  );

  return <Ctx.Provider value={launcher}>{children}</Ctx.Provider>;
}
