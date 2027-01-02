"use client";

import { useState } from "react";
import { Bot, Loader2 } from "lucide-react";
import { connectOptions, optionsFor, type ConnectOption } from "@markbase/shared/connect-links";
import { usePhone } from "@markbase/ui/use-phone";
import { isDesktopApp } from "@markbase/shared/host";
import { AgentLogo, hasAgentLogo } from "@markbase/ui/agent-logo";
import { useConnectedAgents } from "@markbase/ui/agents";
import { ConnectAgentDialog } from "@markbase/ui/connect-agent-dialog";
import { openAgentPage } from "@markbase/ui/connect-agent-steps";
import { ConnectButton, Connected, ConnectionRow } from "@markbase/ui/connection-row";
import { RelativeTime } from "@markbase/ui/relative-time";
import { connectedFirst, ConnectionList, ConnectionPage } from "./connection-page";
import { DisconnectAgent } from "./disconnect-agent";
import { GrokBotAgent } from "./grok-bot";
import { useDocsPorts } from "./ports";
import { useSiteOrigin } from "./site-origin";

// The Connections tab, shown in the workspace like a document, in the shape
// of an app's plugins page: the agents, which belong to the account and reach
// every vault, with the connected ones at the top. One that is not connected
// carries a highlighted Connect, which opens a dialog: how to add Markbase to
// that agent. A vault's webhooks have a tab of their own (webhooks-tab.tsx).

export function ConnectionsTab() {
  return (
    <ConnectionPage title="Connections">
      <Agents />
    </ConnectionPage>
  );
}

function AgentMark({ option }: { option: ConnectOption }) {
  return hasAgentLogo(option.id) ? (
    <AgentLogo agent={option.id} className={option.id === "codex" ? "size-9" : "size-7"} />
  ) : (
    <Bot className="size-6" />
  );
}

function Agents() {
  const agents = useConnectedAgents();
  const origin = useSiteOrigin();
  const { links } = useDocsPorts();
  // On a phone, the agents that can only be connected from a computer are left out.
  const phone = usePhone();
  const [agentDialog, setAgentDialog] = useState<ConnectOption | null>(null);

  if (agents === null || !origin) {
    return <Loader2 className="mt-8 size-4 animate-spin text-muted-foreground" aria-label="Loading" />;
  }

  const used = new Map(agents.map((a) => [a.agent, a.last_used_at]));
  const unsure = new Set(agents.filter((a) => a.maybeGrokBot).map((a) => a.agent));
  const options = connectedFirst(
    optionsFor(connectOptions(`${origin}/mcp`), { phone, connected: (id) => used.has(id) }),
    (o) => used.has(o.id),
  );

  return (
    <>
      <ConnectionList title="Agents" scope="Your account">
        {options.map((option) => {
          const connected = used.has(option.id);
          const last = used.get(option.id);
          return (
            <ConnectionRow
              key={option.id}
              testId={`agent-${option.id}`}
              mark={<AgentMark option={option} />}
              name={option.name}
              meta={unsure.has(option.id) ? "This may be Grok Bot: it uses the same name" : connected && last ? <>Used <RelativeTime value={last} /></> : option.caption}
              trailing={
                connected ? (
                  <span className="flex shrink-0 items-center gap-3">
                    <Connected />
                    <DisconnectAgent option={option} maybeGrokBot={unsure.has(option.id)} />
                  </span>
                ) : (
                  <ConnectButton
                    name={option.name}
                    onClick={() => {
                      setAgentDialog(option);
                      openAgentPage(option);
                    }}
                  />
                )
              }
            />
          );
        })}
        <GrokBotAgent />
      </ConnectionList>


      {agentDialog && (
        <ConnectAgentDialog
          option={agentDialog}
          onClose={() => setAgentDialog(null)}
          openLink={isDesktopApp() ? links.openExternal : undefined}
        />
      )}
    </>
  );
}
