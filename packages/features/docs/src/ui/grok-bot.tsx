"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { api } from "@markbase/shared/api-client";
import { grokBotSetup, grokBotSetupLink, type GrokBotConnection } from "@markbase/shared/grok-bot";
import { isDesktopApp } from "@markbase/shared/host";
import { Button } from "@markbase/ui/button";
import { CopyButton } from "@markbase/ui/copy-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { Input } from "@markbase/ui/input";
import { Label } from "@markbase/ui/label";
import { useDocsPorts } from "./ports";
import { useSiteOrigin } from "./site-origin";

// Connecting Grok Bot, which runs in the cloud: Markbase is added to it as a
// connector, so that it can open its inbox and answer, and a webhook of one of
// its routines is given to Markbase, to tell it that a task waits. One message
// has Grok Bot do all of it but the last: only the person can see the webhook's key.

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
  const { links } = useDocsPorts();
  const mcpUrl = `${origin}/mcp`;
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  function openGrokBot() {
    const link = grokBotSetupLink(mcpUrl);
    if (isDesktopApp()) links.openExternal(link);
    else window.location.href = link;
  }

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
            <Step n={1} title="Send Grok Bot one message">
              <p className="text-muted-foreground">It is written for you. Press Send in Grok Bot, then Add it and Authorize when it asks.</p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" className="flex-1" disabled={!origin} onClick={openGrokBot}>
                  Open Grok Bot <ExternalLink />
                </Button>
                {origin && <CopyButton text={grokBotSetup(mcpUrl)} label="Copy message" />}
              </div>
              <p className="text-xs text-muted-foreground">If it opens without the message, copy it and paste it there.</p>
            </Step>
            <Step n={2} title="Paste its webhook">
              <p className="text-muted-foreground">Grok Bot answers with a link to both. Use its desktop app: the phone app does not show them.</p>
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
