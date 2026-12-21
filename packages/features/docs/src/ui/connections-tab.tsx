"use client";

import { useState, type ReactNode } from "react";
import { Bot, Loader2 } from "lucide-react";
import { connectOptions, optionsFor, type ConnectOption } from "@markbase/shared/connect-links";
import { usePhone } from "@markbase/ui/use-phone";
import { WEBHOOK_SOURCES, type WebhookSource } from "@markbase/shared/docs";
import { isDesktopApp } from "@markbase/shared/host";
import { AgentLogo, hasAgentLogo } from "@markbase/ui/agent-logo";
import { useConnectedAgents } from "@markbase/ui/agents";
import { ConnectAgentDialog } from "@markbase/ui/connect-agent-dialog";
import { ConnectButton, Connected, ConnectionRow } from "@markbase/ui/connection-row";
import { useFlag } from "@markbase/ui/flags";
import { RelativeTime } from "@markbase/ui/relative-time";
import { DisconnectAgent } from "./disconnect-agent";
import { useDocsPorts } from "./ports";
import { useSiteOrigin } from "./site-origin";
import { useVaultConnections } from "./use-vault-connections";
import { WEBHOOK_TOOLS, WebhookDialog, WebhookMenu } from "./vault-connections";

// The Connections tab, shown in the workspace like a document, in the shape
// of an app's plugins page: the agents first, then this vault's webhooks
// (behind the `runbooks` flag),
// each list with what is connected at the top. Agents belong to the account
// and reach every vault; webhooks belong to the vault in focus. What is not
// connected carries a highlighted Connect, which opens a dialog: how to add
// Markbase to that agent, or the webhook's repository and then its secret.

export function ConnectionsTab({ vaultId }: { vaultId?: string | null }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-8 py-8">
      <div className="max-w-3xl">
        <h2 className="text-2xl font-semibold tracking-tight">Connections</h2>
        <Lists vaultId={vaultId ?? null} />
      </div>
    </div>
  );
}

function Section({ title, scope, children }: { title: string; scope: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h3 className="flex items-baseline gap-2 text-base font-semibold">
        {title}
        <span className="text-sm font-normal text-muted-foreground">{scope}</span>
      </h3>
      <ul className="mt-2 grid gap-x-10 sm:grid-cols-2">{children}</ul>
    </section>
  );
}

function AgentMark({ option }: { option: ConnectOption }) {
  return hasAgentLogo(option.id) ? (
    <AgentLogo agent={option.id} className={option.id === "codex" ? "size-9" : "size-7"} />
  ) : (
    <Bot className="size-6" />
  );
}

/** Connected first, in the order given. */
function connectedFirst<T>(items: readonly T[], isConnected: (item: T) => boolean): T[] {
  return [...items.filter(isConnected), ...items.filter((i) => !isConnected(i))];
}

function Lists({ vaultId }: { vaultId: string | null }) {
  const agents = useConnectedAgents();
  const origin = useSiteOrigin();
  const { links } = useDocsPorts();
  // On a phone, the agents that can only be connected from a computer are left out.
  const phone = usePhone();
  const [agentDialog, setAgentDialog] = useState<ConnectOption | null>(null);
  // Webhooks are what runbooks are built on, and wait for that flag.
  const webhooksOn = useFlag("runbooks");
  const hooks = useVaultConnections(vaultId, webhooksOn && vaultId !== null);
  const [dialog, setDialog] = useState<WebhookSource | null>(null);

  if (agents === null || !origin) {
    return <Loader2 className="mt-8 size-4 animate-spin text-muted-foreground" aria-label="Loading" />;
  }

  const used = new Map(agents.map((a) => [a.agent, a.last_used_at]));
  const options = connectedFirst(
    optionsFor(connectOptions(`${origin}/mcp`), { phone, connected: (id) => used.has(id) }),
    (o) => used.has(o.id),
  );

  function connect(source: WebhookSource, repository?: string): void {
    setDialog(source);
    void hooks.connect(source, repository);
  }

  return (
    <>
      <Section title="Agents" scope="Your account">
        {options.map((option) => {
          const connected = used.has(option.id);
          const last = used.get(option.id);
          return (
            <ConnectionRow
              key={option.id}
              testId={`agent-${option.id}`}
              mark={<AgentMark option={option} />}
              name={option.name}
              meta={connected && last ? <>Used <RelativeTime value={last} /></> : option.caption}
              trailing={
                connected ? (
                  <span className="flex shrink-0 items-center gap-3">
                    <Connected />
                    <DisconnectAgent option={option} />
                  </span>
                ) : (
                  <ConnectButton name={option.name} onClick={() => setAgentDialog(option)} />
                )
              }
            />
          );
        })}
      </Section>

      {webhooksOn && vaultId !== null && (
        <Section title="Webhooks" scope="This vault">
          {!hooks.ready && !hooks.error ? (
            <li className="py-3.5">
              <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading webhooks" />
            </li>
          ) : (
            connectedFirst(WEBHOOK_SOURCES, (s) => hooks.connections[s] !== null).map((source) => {
              const tool = WEBHOOK_TOOLS[source];
              const connection = hooks.connections[source];
              const delivered = connection?.last_received_at;
              return (
                <ConnectionRow
                  key={source}
                  testId={`connection-${source}`}
                  mark={<tool.Icon className="size-6" />}
                  name={tool.name}
                  meta={
                    connection ? (
                      connection.repository ? (
                        <>
                          {connection.repository} · {delivered ? <RelativeTime value={delivered} /> : "no deliveries yet"}
                        </>
                      ) : delivered ? (
                        <>Delivered <RelativeTime value={delivered} /></>
                      ) : (
                        "No deliveries yet"
                      )
                    ) : (
                      tool.brief
                    )
                  }
                  trailing={
                    connection ? (
                      <WebhookMenu source={source} connection={connection} onRotate={() => connect(source)} />
                    ) : (
                      <ConnectButton name={tool.name} onClick={() => setDialog(source)} />
                    )
                  }
                />
              );
            })
          )}
        </Section>
      )}
      {hooks.error && <p className="mt-3 text-sm text-destructive">{hooks.error}</p>}

      {agentDialog && (
        <ConnectAgentDialog
          option={agentDialog}
          onClose={() => setAgentDialog(null)}
          openLink={isDesktopApp() ? links.openExternal : undefined}
        />
      )}
      {dialog && (
        <WebhookDialog
          key={dialog}
          source={dialog}
          fresh={hooks.fresh[dialog] ?? null}
          busy={hooks.busy === dialog}
          onConnect={(repository) => connect(dialog, repository)}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
