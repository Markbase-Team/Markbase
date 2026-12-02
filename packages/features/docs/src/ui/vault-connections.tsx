"use client";

import { useState } from "react";
import { Copy, GitMerge, Loader2, MoreHorizontal, RefreshCw, Siren } from "lucide-react";
import { type NewWebhookSecret, type WebhookConnection, type WebhookSource } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { CopyField } from "@markbase/ui/copy-field";
import { copyText } from "@markbase/ui/clipboard";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@markbase/ui/dropdown-menu";

// A vault's webhooks: GitHub and Grafana OnCall, so merged pull requests and
// incidents land on the timelines of the documents they are about. The
// Connections tab lists them; this is what each is, the menu on a connected
// one (Copy URL, Rotate secret), and the dialog Connect opens: the repository
// to name for GitHub, then the URL and the secret, shown once, with the tool's
// own setup steps. A rotation lands in the same dialog. Nothing here calls
// GitHub or Grafana: the owner pastes what it shows into the tool.

/** What each tool is called and does. */
export const WEBHOOK_TOOLS: Record<WebhookSource, { name: string; Icon: typeof GitMerge; brief: string; does: string; setUp: string }> = {
  github: {
    name: "GitHub",
    Icon: GitMerge,
    brief: "Pull requests and commits",
    does: "Merged pull requests and pushed commits land on the timelines of the documents whose covers name their files.",
    setUp: "Set it up in GitHub",
  },
  grafana: {
    name: "Grafana OnCall",
    Icon: Siren,
    brief: "Incidents",
    does: "Alert groups created and resolved land on the timelines of the documents whose service they name.",
    setUp: "Set it up in Grafana OnCall",
  },
};
const TOOLS = WEBHOOK_TOOLS;

const ROTATE_WARNING = "The old secret stops working the moment the new one is made, so the tool stops delivering until it has the new one. Rotate?";

/** A connected webhook's ⋯: copy its URL, or rotate its secret (after the warning). */
export function WebhookMenu({
  source,
  connection,
  onRotate,
}: {
  source: WebhookSource;
  connection: WebhookConnection;
  onRotate: () => void;
}) {
  const tool = TOOLS[source];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${tool.name} options`}
        className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem onSelect={() => void copyText(connection.url, { copied: "URL copied." })}>
          <Copy className="size-4" />
          Copy URL
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTimeout(() => confirm(ROTATE_WARNING) && onRotate(), 0)}>
          <RefreshCw className="size-4" />
          Rotate secret
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Connecting a webhook, or what a connect or rotation made: for GitHub the
 * repository to name first, then the URL and the secret, shown once, with
 * the tool's own setup steps.
 */
export function WebhookDialog({
  source,
  fresh,
  busy,
  onConnect,
  onClose,
}: {
  source: WebhookSource;
  fresh: NewWebhookSecret | null;
  busy: boolean;
  onConnect: (repository?: string) => void;
  onClose: () => void;
}) {
  const tool = TOOLS[source];
  const [repository, setRepository] = useState("");
  const needsRepository = source === "github";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-5" data-testid={`dialog-${source}`}>
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle className="flex items-center gap-2.5 text-lg">
            <tool.Icon className="size-5" />
            {fresh ? tool.setUp : `Connect ${tool.name}`}
          </DialogTitle>
          {fresh && <DialogDescription>{fresh.how}</DialogDescription>}
        </DialogHeader>
        {fresh ? (
          <FreshSecret tool={tool} fresh={fresh} />
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              onConnect(needsRepository ? repository.trim() : undefined);
            }}
          >
            {needsRepository && (
              <label className="block text-sm">
                <span className="text-muted-foreground">Repository</span>
                <input
                  autoFocus
                  value={repository}
                  onChange={(e) => setRepository(e.target.value)}
                  placeholder="owner/name"
                  className="mt-1 w-full rounded-lg border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-foreground"
                />
              </label>
            )}
            <Button type="submit" variant="accent" size="cta" className="w-full" disabled={busy || (needsRepository && repository.trim() === "")}>
              {busy && <Loader2 className="animate-spin" />}
              Connect
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The URL and the secret, shown once. */
function FreshSecret({ tool, fresh }: { tool: (typeof TOOLS)[WebhookSource]; fresh: NewWebhookSecret }) {
  return (
    <div className="space-y-3 text-sm" data-testid="fresh-secret">
      {!fresh.created && <p className="text-muted-foreground">The old secret has stopped working. Paste the new one into the tool.</p>}
      <CopyField label="URL" value={fresh.url} copyLabel={`Copy the ${tool.name} URL`} />
      <CopyField label="Secret" value={fresh.secret} copyLabel={`Copy the ${tool.name} secret`} testId="secret" />
      <p className="text-xs text-muted-foreground">Shown once. Copy it now; Rotate secret makes a new one.</p>
    </div>
  );
}
