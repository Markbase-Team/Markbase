"use client";

import { useState } from "react";
import { ChevronRight, Code, MessageSquare, Terminal } from "lucide-react";
import { connectOptions, optionsFor, type ConnectOption } from "@markbase/shared/connect-links";
import { AgentLogo, hasAgentLogo } from "./agent-logo";
import { usePhone } from "./use-phone";
import { ConnectAgentSteps, openAgentPage } from "./connect-agent-steps";

const ICONS = { "Custom connector": MessageSquare, Plugin: MessageSquare, CLI: Terminal, IDE: Code } as const;

function iconFor(option: ConnectOption) {
  return ICONS[option.caption as keyof typeof ICONS] ?? Code;
}

// A button per agent; pressing one shows how to connect it (ConnectAgentSteps,
// the same steps as the Connections tab's dialog) under the list, and opens
// the listing of an agent that has one.
// `mcpUrl` is this instance's /mcp address. Used in the docs, the dashboard's
// API keys page and after a first vault is created.
//
// `appLinks={false}` leaves out the agents that are added by a link their own
// app opens (`cursor://…`). `openLink` opens those links where the page cannot
// navigate to them itself: the desktop app hands them to macOS.
//
// `onAction` hears which agent was pressed, for a caller that counts it.
export function ConnectAgents({
  mcpUrl,
  appLinks = true,
  onAction,
  footer = true,
  openLink,
}: {
  mcpUrl: string;
  appLinks?: boolean;
  onAction?: (agentId: string) => void;
  /** The line about the sign-in and the MCP address; off where space is short (onboarding). */
  footer?: boolean;
  /** Opens an agent's own app link; without it the page navigates to it. */
  openLink?: (url: string) => void;
}) {
  // The agent picked; its steps show under the list, the same steps the
  // Connections tab's dialog shows.
  const [picked, setPicked] = useState<ConnectOption | null>(null);
  // On a phone, the agents that can only be connected from a computer are left out.
  const phone = usePhone();

  return (
    <div className="not-prose">
      <ul className="grid gap-3 sm:grid-cols-2">
        {optionsFor(connectOptions(mcpUrl), { phone })
          .filter((option) => appLinks || option.kind !== "link")
          .map((option) => {
            const Icon = iconFor(option);
            const current = picked?.id === option.id;
            return (
              <li key={option.id}>
                <button
                  type="button"
                  aria-pressed={current}
                  onClick={() => {
                    onAction?.(option.id);
                    setPicked(option);
                    openAgentPage(option);
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left text-card-foreground transition hover:border-foreground/50 active:scale-[0.99] ${current ? "border-foreground" : ""}`}
                >
                  {hasAgentLogo(option.id) ? (
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background">
                      <AgentLogo agent={option.id} className={option.id === "codex" ? "size-8" : "size-5"} />
                    </span>
                  ) : (
                    // No mark for this one: an icon for the kind of app it is.
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                      <Icon className="size-4" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">{option.name}</span>
                    <span className="block text-xs text-muted-foreground">{option.caption}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            );
          })}
      </ul>
      {picked && (
        <div className="mt-4 rounded-xl border p-4" aria-live="polite">
          <div className="mb-3 text-sm font-semibold">Connect {picked.name}</div>
          <ConnectAgentSteps option={picked} openLink={openLink} />
        </div>
      )}
      {footer && (
        <p className="mt-3 text-xs text-muted-foreground">
          Each one ends with a sign-in in your browser, where you choose what the agent may do. Any other agent: add{" "}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] break-all">{mcpUrl}</code> as a remote
          MCP server.
        </p>
      )}
    </div>
  );
}
