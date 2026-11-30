"use client";

import { useState } from "react";
import { GitMerge, Loader2, Plug, RefreshCw, Siren } from "lucide-react";
import { WEBHOOK_SOURCES, type WebhookSource } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { CopyButton } from "@markbase/ui/copy-button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { RelativeTime } from "@markbase/ui/relative-time";
import { cn } from "@markbase/ui/utils";
import type { VaultMeta } from "./new-vault-modal";
import { useVaultConnections, type Connection, type FreshSecret } from "./use-vault-connections";

// The Connections section of a vault's settings: where its owner connects
// GitHub and Grafana OnCall, so merged pull requests and incidents land on
// the timelines of the documents they are about. One card per tool. Connect
// makes the webhook and shows its URL and secret once, with the tool's own
// setup steps; connected, the card shows the URL, when the last delivery
// arrived, and Rotate secret. Nothing here calls GitHub or Grafana: the owner
// pastes what the card shows into the tool.

/** What each tool is called and does, for its card. */
const TOOLS: Record<WebhookSource, { name: string; Icon: typeof GitMerge; does: string; setUp: string }> = {
  github: {
    name: "GitHub",
    Icon: GitMerge,
    does: "Merged pull requests and pushed commits land on the timelines of the documents whose covers name their files.",
    setUp: "Set it up in GitHub",
  },
  grafana: {
    name: "Grafana OnCall",
    Icon: Siren,
    does: "Alert groups created and resolved land on the timelines of the documents whose service they name.",
    setUp: "Set it up in Grafana OnCall",
  },
};

/** The Connections dialog for one vault, opened from the vault switcher's settings. */
export function VaultConnectionsDialog({ vault, open, onOpenChange }: { vault: VaultMeta | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plug className="size-5" />
            Connections
          </DialogTitle>
          <DialogDescription>{vault ? `Tell “${vault.name}” what happens in your tools. Events reach documents through their properties.` : ""}</DialogDescription>
        </DialogHeader>
        {open && vault && <VaultConnections vaultId={vault.id} />}
      </DialogContent>
    </Dialog>
  );
}

/** The two cards, fed by the vault's webhooks. */
export function VaultConnections({ vaultId }: { vaultId: string }) {
  const { connections, fresh, loading, busy, error, connect } = useVaultConnections(vaultId, true);
  return (
    <div className="space-y-3" data-testid="vault-connections">
      {WEBHOOK_SOURCES.map((source) => (
        <ConnectionCard
          key={source}
          source={source}
          connection={connections[source]}
          fresh={fresh[source] ?? null}
          loading={loading}
          busy={busy === source}
          onConnect={(repository) => void connect(source, repository)}
        />
      ))}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

const ROTATE_WARNING = "The old secret stops working the moment the new one is made, so the tool stops delivering until it has the new one. Rotate?";

export function ConnectionCard({
  source,
  connection,
  fresh,
  loading,
  busy,
  onConnect,
}: {
  source: WebhookSource;
  connection: Connection | null;
  fresh: FreshSecret | null;
  loading: boolean;
  busy: boolean;
  /** Connect (with the repository for GitHub), or rotate when connected. */
  onConnect: (repository?: string) => void;
}) {
  const tool = TOOLS[source];
  const [repository, setRepository] = useState("");
  const connected = connection !== null;
  const needsRepository = source === "github" && !connected;

  function rotate(): void {
    if (confirm(ROTATE_WARNING)) onConnect();
  }

  return (
    <section className="rounded-lg border p-4" data-testid={`connection-${source}`}>
      <div className="flex items-center gap-2">
        <tool.Icon className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{tool.name}</h3>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", connected ? "bg-[#e5ff6e] text-zinc-900" : "border text-muted-foreground")}>
          {loading ? "Checking…" : connected ? "Connected" : "Not connected"}
        </span>
      </div>
      <p className="mt-1.5 text-sm text-muted-foreground">{tool.does}</p>

      {connected ? (
        <dl className="mt-3 space-y-1.5 text-sm">
          {source === "github" && <Row label="Repository">{connection.repository ?? <span className="text-muted-foreground">Not named</span>}</Row>}
          <Row label="URL">
            <span className="flex min-w-0 items-center gap-1">
              <code className="min-w-0 truncate text-xs">{connection.url}</code>
              <CopyButton text={connection.url} label={`Copy the ${tool.name} URL`} iconOnly />
            </span>
          </Row>
          <Row label="Last delivery">{connection.last_received_at ? <RelativeTime value={connection.last_received_at} /> : "never"}</Row>
        </dl>
      ) : (
        !loading &&
        needsRepository && (
          <label className="mt-3 block text-sm">
            <span className="text-muted-foreground">Repository</span>
            <input
              value={repository}
              onChange={(e) => setRepository(e.target.value)}
              placeholder="owner/name"
              className="mt-1 w-full rounded-lg border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-foreground"
            />
          </label>
        )
      )}

      {!loading && (
        <div className="mt-3 flex justify-end">
          {connected ? (
            <Button type="button" variant="outline" size="sm" onClick={rotate} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Rotate secret
            </Button>
          ) : (
            <button
              type="button"
              onClick={() => onConnect(needsRepository ? repository.trim() : undefined)}
              disabled={busy || (needsRepository && repository.trim() === "")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#e5ff6e] px-4 py-2 text-[13px] font-semibold text-zinc-900 hover:shadow-[0_0_24px_rgba(229,255,110,0.6)] disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
              Connect
            </button>
          )}
        </div>
      )}

      {fresh && <FreshSecretBlock tool={tool} fresh={fresh} />}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 truncate">{children}</dd>
    </div>
  );
}

/** The URL and the secret, shown once, with the tool's own setup steps. */
function FreshSecretBlock({ tool, fresh }: { tool: (typeof TOOLS)[WebhookSource]; fresh: FreshSecret }) {
  return (
    <div className="mt-3 rounded-lg border border-l-[3px] border-l-[#c7e600] bg-[#fbffe9] p-3 text-sm dark:bg-[#e5ff6e]/10" data-testid="fresh-secret">
      <p className="font-semibold">{tool.setUp}</p>
      <p className="mt-1 text-muted-foreground">{fresh.how}</p>
      {!fresh.created && <p className="mt-1 text-muted-foreground">The old secret has stopped working. Paste the new one into the tool.</p>}
      <dl className="mt-2 space-y-1.5">
        <Row label="URL">
          <span className="flex min-w-0 items-center gap-1">
            <code className="min-w-0 truncate text-xs">{fresh.url}</code>
            <CopyButton text={fresh.url} label={`Copy the ${tool.name} URL`} iconOnly />
          </span>
        </Row>
        <Row label="Secret">
          <span className="flex min-w-0 items-center gap-1">
            <code className="min-w-0 truncate text-xs" data-testid="secret">
              {fresh.secret}
            </code>
            <CopyButton text={fresh.secret} label={`Copy the ${tool.name} secret`} iconOnly />
          </span>
        </Row>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">Shown once. Copy it now; Rotate secret makes a new one.</p>
    </div>
  );
}
