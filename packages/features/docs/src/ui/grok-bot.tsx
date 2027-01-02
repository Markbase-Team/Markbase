"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Circle, CircleCheck, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@markbase/shared/api-client";
import { grokBotSetup, grokBotSetupLink, type GrokBotConnection } from "@markbase/shared/grok-bot";
import { isDesktopApp } from "@markbase/shared/host";
import { AgentLogo } from "@markbase/ui/agent-logo";
import { Button } from "@markbase/ui/button";
import { ConnectionRow } from "@markbase/ui/connection-row";
import { CopyButton } from "@markbase/ui/copy-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { useFlag } from "@markbase/ui/flags";
import { Input } from "@markbase/ui/input";
import { Label } from "@markbase/ui/label";
import { RelativeTime } from "@markbase/ui/relative-time";
import { cn } from "@markbase/ui/utils";
import { useDocsPorts } from "./ports";
import { useSiteOrigin } from "./site-origin";

// Connecting Grok Bot, which runs in the cloud: Markbase is added to it as a
// connector, so that it can open its inbox and answer, and a webhook of one of
// its routines is given to Markbase, to tell it that a task waits. One message
// has Grok Bot do all of it but the last: only the person can see the webhook's key.

const GROK_BOT_URL = "/api/v1/agent/grok-bot";
/** How often to look whether the next step has happened. */
const AGAIN_MS = 3_000;

/** What came of its webhook, in words. Only an answer shows that it is connected. */
const REACH: Record<Exclude<GrokBotConnection["reach"], "none">, string> = {
  sent: "A hello was sent. Waiting for Grok Bot to open it. If it stays like this, look at the routine's last run in Grok Bot.",
  opened: "Grok Bot opened the hello. Waiting for its answer.",
  silent: "No answer came. Look at the routine's last run in Grok Bot, then press Try again on the hello in the list of tasks.",
  answered: "Connected. Grok Bot answered.",
};

function lineOf({ signedIn, reach }: GrokBotConnection): string {
  if (reach === "answered") return "Connected. It takes tasks when your Mac is closed, too.";
  if (reach === "silent") return "Not connected: no answer came.";
  if (reach !== "none") return "Not connected yet: waiting for its answer.";
  return signedIn ? "Signed in. Its webhook is missing." : "Let your agents give tasks to Grok Bot, which runs in the cloud.";
}

/** How Grok Bot stands, looked at again while something is awaited, and the window that connects it. Null until known, and where there is none. */
function useGrokBot() {
  const [status, setStatus] = useState<GrokBotConnection | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const answered = status?.reach === "answered";
  const awaited = !answered && (connecting || (status !== null && status.reach !== "none"));
  useEffect(() => {
    if (answered) return;
    let live = true;
    const ask = () =>
      api.json<GrokBotConnection>(GROK_BOT_URL).then(
        (s) => live && setStatus(s),
        () => {}
      );
    void ask();
    const again = awaited ? setInterval(() => void ask(), AGAIN_MS) : undefined;
    return () => {
      live = false;
      clearInterval(again);
    };
  }, [answered, awaited]);
  if (!status) return null;

  const disconnect = async () => {
    setBusy(true);
    try {
      setStatus(await api.json<GrokBotConnection>(GROK_BOT_URL, { method: "DELETE" }));
    } catch {
      toast.error("Grok Bot could not be disconnected. Try again.");
    }
    setBusy(false);
  };
  return {
    line: lineOf(status),
    answered,
    /** What its button says, and does. */
    action: answered ? "Disconnect" : status.reach !== "none" ? "See steps" : status.signedIn ? "Continue" : "Connect",
    act: () => (answered ? void disconnect() : setConnecting(true)),
    busy,
    dialog: connecting && <ConnectGrokBot status={status} onStatus={setStatus} onDisconnect={disconnect} onClose={() => setConnecting(false)} />,
  };
}

/** A line under the tasks: how Grok Bot stands, and connecting or disconnecting it. */
export function GrokBotRow() {
  const bot = useGrokBot();
  if (!bot) return null;
  return (
    <div className="mt-1 flex items-center gap-3 border-t px-2 pt-3 pb-1">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">Grok Bot</span>
        <span className="block text-muted-foreground">{bot.line}</span>
      </span>
      <Button size="sm" variant="outline" disabled={bot.busy} onClick={bot.act}>
        {bot.action}
      </Button>
      {bot.dialog}
    </div>
  );
}

/** The same among the agents of the Connections tab. Nothing where Marknet is off. */
export function GrokBotAgent() {
  return useFlag("marknet") ? <GrokBotAgentRow /> : null;
}

function GrokBotAgentRow() {
  const bot = useGrokBot();
  if (!bot) return null;
  return (
    <>
      <ConnectionRow
        testId="grok-bot"
        mark={<AgentLogo agent="grok" className="size-7" />}
        name="Grok Bot"
        meta={bot.line}
        trailing={
          <Button size="sm" variant={bot.answered ? "outline" : "accent"} className="shrink-0" disabled={bot.busy} onClick={bot.act} aria-label={`${bot.action}: Grok Bot`}>
            {bot.action}
          </Button>
        }
      />
      {bot.dialog}
    </>
  );
}

/** One step, ticked once it was seen to happen. */
function Step({ title, done = false, waiting = false, children }: { title: string; done?: boolean; waiting?: boolean; children?: React.ReactNode }) {
  const Mark = done ? CircleCheck : waiting ? Loader2 : Circle;
  return (
    <li className="flex gap-2.5" aria-label={`${title}: ${done ? "done" : waiting ? "waiting" : "to do"}`}>
      <Mark className={cn("mt-0.5 size-4 shrink-0", !done && "text-muted-foreground", waiting && !done && "animate-spin")} />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}

function ConnectGrokBot({ status, onStatus, onDisconnect, onClose }: { status: GrokBotConnection; onStatus: (status: GrokBotConnection) => void; onDisconnect: () => Promise<void>; onClose: () => void }) {
  const { signedIn, reach } = status;
  const saved = reach !== "none";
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
    if (busy || saved || !url.trim() || !key.trim()) return;
    setBusy(true);
    setRefused(null);
    try {
      onStatus(await api.json<GrokBotConnection>(GROK_BOT_URL, { method: "PUT", body: JSON.stringify({ url, key }) }));
      setUrl("");
      setKey("");
    } catch (e) {
      setRefused(e instanceof Error ? e.message : "Grok Bot could not be connected. Try again.");
    }
    setBusy(false);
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
            <Step title="Send Grok Bot one message" done={!!signedIn || reach === "answered"}>
              {signedIn ? (
                <p className="text-muted-foreground">
                  It signed in to Markbase <RelativeTime value={signedIn} />.
                </p>
              ) : (
                <p className="text-muted-foreground">It is written for you. Press Send in Grok Bot, then Add it and Authorize when it asks. This is ticked once it has signed in.</p>
              )}
              {!saved && (
                <>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" className="flex-1" disabled={!origin} onClick={openGrokBot}>
                      Open Grok Bot <ExternalLink />
                    </Button>
                    {origin && <CopyButton text={grokBotSetup(mcpUrl)} label="Copy message" />}
                  </div>
                  {!signedIn && <p className="text-xs text-muted-foreground">Nothing opened, or the message is not there? Markbase cannot see that. Open the Grok Bot app yourself and paste the message.</p>}
                </>
              )}
            </Step>
            <Step title="Paste its webhook" done={saved}>
              {!saved && (
                <>
                  <p className="text-muted-foreground">Grok Bot answers with two links, Webhook URL and Webhook key. Open each and copy what it shows. Use its desktop app: the phone app does not show them.</p>
                  <div className="space-y-2">
                    <Label htmlFor="grok-bot-url">URL</Label>
                    <Input id="grok-bot-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" autoComplete="off" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="grok-bot-key">Key</Label>
                    <Input id="grok-bot-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
                  </div>
                </>
              )}
            </Step>
            <Step title="Grok Bot says hello" done={reach === "answered"} waiting={reach === "sent" || reach === "opened"}>
              <p className="text-muted-foreground" aria-live="polite">
                {reach === "none" ? "Markbase sends it a first task. It is connected when the answer comes back." : REACH[reach]}
              </p>
              {saved && reach !== "answered" && (
                <p className="text-muted-foreground">
                  A routine runs with nobody there to approve it. In Grok Bot, open Connect apps, then Markbase, and set <code className="text-xs">docs_openTask</code> and <code className="text-xs">docs_answerTask</code> to Always allow.
                </p>
              )}
            </Step>
          </ol>
          {refused && (
            <p role="alert" className="text-sm text-destructive">
              {refused}
            </p>
          )}
          <DialogFooter>
            {saved && reach !== "answered" && (
              <Button type="button" variant="outline" onClick={() => void onDisconnect()}>
                Use another webhook
              </Button>
            )}
            {saved ? (
              <Button type="button" variant={reach === "answered" ? "accent" : "outline"} onClick={onClose}>
                {reach === "answered" ? "Done" : "Close"}
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                  Cancel
                </Button>
                <Button type="submit" variant="accent" disabled={busy || !url.trim() || !key.trim()}>
                  {busy ? "Connecting…" : "Connect"}
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
