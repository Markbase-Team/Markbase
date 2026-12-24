"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { WEBHOOK_SOURCES, type WebhookSource } from "@markbase/shared/docs";
import { ConnectButton, ConnectionRow } from "@markbase/ui/connection-row";
import { useFlag } from "@markbase/ui/flags";
import { RelativeTime } from "@markbase/ui/relative-time";
import { connectedFirst, ConnectionList, ConnectionPage } from "./connection-page";
import { useVaultConnections } from "./use-vault-connections";
import { WEBHOOK_TOOLS, WebhookDialog, WebhookMenu } from "./vault-connections";

// The Webhooks tab: the tools that tell this vault what happened (GitHub,
// Grafana OnCall), so that an event lands on the documents it is about. Opened
// from the vault's menu. Webhooks are what runbooks are built on, and wait for
// that flag.

export function WebhooksTab({ vaultId }: { vaultId: string | null }) {
  const on = useFlag("runbooks");
  return (
    <ConnectionPage title="Webhooks">
      {on && vaultId !== null ? (
        <Webhooks vaultId={vaultId} />
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">Webhooks are not available here.</p>
      )}
    </ConnectionPage>
  );
}

function Webhooks({ vaultId }: { vaultId: string }) {
  const hooks = useVaultConnections(vaultId, true);
  const [dialog, setDialog] = useState<WebhookSource | null>(null);

  function connect(source: WebhookSource, repository?: string): void {
    setDialog(source);
    void hooks.connect(source, repository);
  }

  return (
    <>
      <ConnectionList title="Tools" scope="This vault">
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
      </ConnectionList>
      {hooks.error && <p className="mt-3 text-sm text-destructive">{hooks.error}</p>}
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
