"use client";

import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api } from "@markbase/shared/api-client";
import { GROK_BOT_ROUTINE, type GrokBotConnection } from "@markbase/shared/grok-bot";
import { Button } from "@markbase/ui/button";
import { CopyButton } from "@markbase/ui/copy-button";
import { CopyField } from "@markbase/ui/copy-field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { Input } from "@markbase/ui/input";
import { Label } from "@markbase/ui/label";
import { useSiteOrigin } from "./site-origin";

// Connecting Grok Bot, which runs in the cloud: Markbase is added to it as a
// connector, so that it can open its inbox and answer, and a webhook of one of
// its routines is given to Markbase, to tell it that a task waits.

const GROK_BOT_URL = "/api/v1/agent/grok-bot";

/** A line under the tasks: connect Grok Bot, or disconnect it. */
export function GrokBotRow() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.json<GrokBotConnection>(GROK_BOT_URL).then(
      (c) => live && setConnected(c.connected),
      () => {}
    );
    return () => {
      live = false;
    };
  }, []);
  if (connected === null) return null;

  const disconnect = async () => {
    setBusy(true);
    try {
      await api.json(GROK_BOT_URL, { method: "DELETE" });
      setConnected(false);
    } catch {
      toast.error("Grok Bot could not be disconnected. Try again.");
    }
    setBusy(false);
  };

  return (
    <div className="mt-1 flex items-center gap-3 border-t px-2 pt-3 pb-1">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">Grok Bot</span>
        <span className="block text-muted-foreground">{connected ? "Connected. It takes tasks when your Mac is closed, too." : "Let your agents give tasks to Grok Bot, which runs in the cloud."}</span>
      </span>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => (connected ? void disconnect() : setConnecting(true))}>
        {connected ? "Disconnect" : "Connect"}
      </Button>
      {connecting && (
        <ConnectGrokBot
          onClose={() => setConnecting(false)}
          onConnected={() => {
            setConnected(true);
            setConnecting(false);
            toast.success("Grok Bot took a first task. Its hello shows in the list when it answers.");
          }}
        />
      )}
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="space-y-2">
      <p className="font-medium">
        {n}. {title}
      </p>
      {children}
    </li>
  );
}

function ConnectGrokBot({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  const origin = useSiteOrigin();
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  async function connect(e: FormEvent) {
    e.preventDefault();
    if (busy || !url.trim() || !key.trim()) return;
    setBusy(true);
    setRefused(null);
    try {
      await api.json(GROK_BOT_URL, { method: "PUT", body: JSON.stringify({ url, key }) });
      onConnected();
    } catch (e) {
      setRefused(e instanceof Error ? e.message : "Grok Bot could not be connected. Try again.");
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent data-testid="connect-grok-bot">
        <form onSubmit={connect} className="contents">
          <DialogHeader className="border-b-0 pb-0">
            <DialogTitle>Connect Grok Bot</DialogTitle>
            <DialogDescription>It gets an inbox in Markbase. A webhook tells it when a task waits, and it answers there.</DialogDescription>
          </DialogHeader>
          <ol className="space-y-5 text-sm">
            <Step n={1} title="Add Markbase to Grok Bot">
              <p className="text-muted-foreground">In the Grok Bot app, open Connect apps, then Add a custom connector. Name it Markbase, choose Remote HTTPS, paste this address, and sign in.</p>
              {origin && <CopyField value={`${origin}/mcp`} copyLabel="Copy address" />}
            </Step>
            <Step n={2} title="Send Grok Bot this message">
              <p className="text-muted-foreground">It makes the routine that opens its inbox.</p>
              <div className="flex items-start gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
                <p className="quiet-scrollbar max-h-24 min-w-0 flex-1 overflow-y-auto text-xs whitespace-pre-wrap">{GROK_BOT_ROUTINE}</p>
                <CopyButton text={GROK_BOT_ROUTINE} label="Copy message" iconOnly />
              </div>
            </Step>
            <Step n={3} title="Paste the routine's webhook">
              <p className="text-muted-foreground">Open the routine in Grok Bot. Its Webhook section has both.</p>
              <div className="space-y-2">
                <Label htmlFor="grok-bot-url">URL</Label>
                <Input id="grok-bot-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" autoComplete="off" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="grok-bot-key">Key</Label>
                <Input id="grok-bot-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
              </div>
            </Step>
          </ol>
          {refused && (
            <p role="alert" className="text-sm text-destructive">
              {refused}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={busy || !url.trim() || !key.trim()}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
