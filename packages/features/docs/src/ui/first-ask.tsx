"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, LockKeyhole } from "lucide-react";
import { HOSTED_AGENT_NAME, markdownToDoc, type DocJSON, type HostedAllowance } from "@markbase/shared/docs";
import { AgentLogo } from "@markbase/ui/agent-logo";
import { Button } from "@markbase/ui/button";
import { submitKeys } from "@markbase/ui/keys";
import { cn } from "@markbase/ui/utils";
import { docsFunnel } from "../funnels";
import { ClaudeSignInDialog, useClaudeSignedIn } from "./claude-sign-in";
import { DocClientProvider } from "./doc-client";
import { DocView, type TabDoc } from "./doc-view";
import { askForDocument, dropFirstDocument, fileTitle, useFirstDocument } from "./first-document";
import { draftDocId } from "./first-draft-doc";
import { HostedClosed, useHostedAllowance } from "./hosted-agent";
import { requestConnect } from "./onboarding-flow";
import { shown } from "./onboarding-tour";
import { useDocsPorts } from "./ports";
import { isDesktopApp } from "@markbase/shared/host";

// What a new account sees first where an agent can chat: one
// question, and the agent writes its first document while they watch. The
// canvas shows the first screen, then the text as it is written; the agent
// panel shows the ways to go on from it. What they share is ./first-document.

/** Starts of an ask. One that ends in a space is for them to finish. */
const STARTS = [
  { label: "Plan a launch", text: "Plan a beta launch for March" },
  { label: "Write a product spec", text: "Write a product spec for " },
  { label: "Research a topic", text: "Research " },
  { label: "Tidy up my notes", text: "Tidy up these notes into one document: " },
] as const;

const surface = () => (isDesktopApp() ? "desktop" : "web");

const CHIP = "rounded-full border bg-background px-3.5 py-1.5 text-sm transition hover:border-foreground/50 hover:bg-muted";

/** The first screen: what are you working on? */
export function FirstAsk({ vaultId, onAsk, onEmptyPage }: { vaultId: string; onAsk: (prompt: string) => void; onEmptyPage: () => void }) {
  const { agent, links } = useDocsPorts();
  const { signedIn } = useClaudeSignedIn(agent);
  const allowance = useHostedAllowance(agent, vaultId);
  const name = agent?.hosted ? HOSTED_AGENT_NAME : "Claude";
  const [text, setText] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  /** They asked while signed out: it goes on by itself once they are signed in. */
  const [waiting, setWaiting] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const prompt = text.trim();

  const counted = useRef(false);
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    docsFunnel.track("first_ask.show", surface());
  }, []);

  function send() {
    docsFunnel.track("first_ask.send", surface(), { agent: agent?.hosted ? "markbase" : "claude" });
    onAsk(prompt);
  }

  function ask() {
    if (!prompt) return box.current?.focus();
    // Not known yet counts as signed in: sending says whether it is, and gives the words back.
    if (signedIn === false) {
      setWaiting(true);
      return setSigningIn(true);
    }
    send();
  }

  // The dialog closes both ways, signed in or given up. Given up, a sign-in
  // elsewhere later must not send what they have left in the box.
  function closeSignIn() {
    setSigningIn(false);
    agent?.signIn.status().then(
      (s) => !s.loggedIn && setWaiting(false),
      () => setWaiting(false)
    );
  }

  useEffect(() => {
    if (!waiting || !signedIn) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWaiting(false);
    if (prompt) send();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, signedIn]);

  function startWith(start: string) {
    setText(start);
    const el = box.current;
    if (!el) return;
    el.focus();
    // After the text is in the box.
    requestAnimationFrame(() => el.setSelectionRange(start.length, start.length));
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-6 py-8" data-testid="first-ask">
      <div className="m-auto w-full max-w-2xl">
        <h1 className="text-center text-3xl font-bold tracking-tight text-balance">What are you working on?</h1>
        <p className="mt-2 text-center text-balance text-muted-foreground">Describe it, and {name} writes the first document while you watch.</p>
        {allowance?.closed ? (
          <div className="mt-7">
            <HostedClosed closed={allowance.closed} />
          </div>
        ) : (
        <form
          className="mt-7 rounded-2xl border bg-background p-3 shadow-sm transition focus-within:border-foreground/40"
          onSubmit={(e) => {
            e.preventDefault();
            ask();
          }}
        >
          <textarea
            ref={box}
            autoFocus
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={submitKeys({ onSubmit: ask, multiline: true })}
            aria-label="What are you working on?"
            placeholder="A launch plan, a product spec, notes from today's call"
            className="max-h-72 w-full resize-none bg-transparent px-1.5 py-1 text-base outline-none placeholder:text-muted-foreground"
          />
          <div className="mt-1 flex items-center gap-3">
            <p className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 text-xs text-muted-foreground">
              {agent?.hosted ? (
                allowance && (
                  <>
                    <AgentLogo agent="markbase" className="size-3.5 shrink-0" />
                    <span className="text-pretty">
                      {allowance.limit - allowance.used} free requests with {HOSTED_AGENT_NAME}
                    </span>
                  </>
                )
              ) : signedIn === null ? null : signedIn ? (
                <>
                  <AgentLogo agent="claude" className="size-3.5 shrink-0" />
                  Claude is signed in on this Mac
                </>
              ) : (
                <>
                  <LockKeyhole className="size-3.5 shrink-0" />
                  You sign in to Claude once, then it starts writing
                </>
              )}
            </p>
            <Button type="submit" variant="accent" size="cta" disabled={!prompt}>
              Ask {name}
              <ArrowUp />
            </Button>
          </div>
        </form>
        )}
        <div className={cn("mt-4 flex flex-wrap justify-center gap-2", allowance?.closed && "hidden")}>
          {STARTS.map((s) => (
            <button key={s.label} type="button" onClick={() => startWith(s.text)} className={CHIP}>
              {s.label}
            </button>
          ))}
        </div>
        <p className="mt-8 text-center">
          <button
            type="button"
            onClick={() => {
              docsFunnel.track("first_ask.empty_page", surface());
              onEmptyPage();
            }}
            className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Start with an empty page
          </button>
        </p>
      </div>
      {agent && <ClaudeSignInDialog port={agent.signIn} openExternal={links.openExternal} open={signingIn} onClose={closeSignIn} />}
    </div>
  );
}

const noChange = (): void => {};

/**
 * The document as it is written, in the view every document opens in: the
 * agent's cursor, its ink and what it is doing are the ones it has anywhere
 * (first-draft-doc.ts). Only to read, until it is saved and opens by itself.
 */
export function FirstDraft({ userName, isDesktop }: { userName: string; isDesktop: boolean }) {
  const docId = useFirstDocument((d) => d && draftDocId(d));
  const title = useFirstDocument((d) => (d?.path ? fileTitle(d.path) : ""));
  const tabDocs = useMemo<TabDoc[]>(
    () => (docId ? [{ id: docId, title, doc_json: markdownToDoc("").toJSON() as DocJSON, version: 0, seedMarkdown: "" }] : []),
    [docId, title]
  );
  if (!docId) return null;
  return (
    <div className="h-full min-h-0 min-w-0 flex-1" data-testid="first-draft">
      <DocClientProvider docId={docId}>
        <DocView
          docId={docId}
          capability="viewer"
          provisional
          tabDocs={tabDocs}
          userName={userName}
          panelOpen={false}
          panelTab="claude"
          onPanelTabChange={noChange}
          onOpenShare={noChange}
          isDesktop={isDesktop}
          chromeInHeader
          agentHosted
          follow
        />
      </DocClientProvider>
    </div>
  );
}

/**
 * The first change to that document, brought into view when it comes: it can
 * be anywhere in it, and a page that stays at its top looks as if nothing
 * happened. Once, and not when the change is on the screen already.
 */
export function FirstChangeInView() {
  useEffect(() => {
    let frame = 0;
    const look = (): void => {
      frame = 0;
      const mark = shown(".ProseMirror .doc-change, .ProseMirror .doc-change-removed");
      if (!mark) return;
      changes.disconnect();
      const { top, bottom } = mark.getBoundingClientRect();
      if (top < 0 || bottom > window.innerHeight) mark.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    // Many a second while the agent answers: one look at each frame is enough.
    const changes = new MutationObserver(() => (frame ||= requestAnimationFrame(look)));
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    return () => {
      changes.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}

/** Changes worth asking for in any first document: each one shows up marked, to accept or reject. */
const CHANGES = ["Make it shorter", "Add the main risks", "Say what is still missing"] as const;

/** Under the agent's first answer: a change to ask for next. */
export function FirstChanges({ onPick }: { onPick: (change: string) => void }) {
  return (
    <div className="space-y-3 rounded-lg border bg-muted/40 p-3" data-testid="first-changes">
      <div>
        <p className="text-sm font-semibold">Now ask for a change</p>
        <p className="text-xs text-muted-foreground">It is marked in the document, and you decide what stays.</p>
      </div>
      <div className="flex flex-col items-start gap-1.5">
        {CHANGES.map((change) => (
          <button
            key={change}
            type="button"
            onClick={() => {
              docsFunnel.track("first_ask.change", surface());
              onPick(change);
            }}
            className={CHIP}
          >
            {change}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The agent could not write it: what they asked is kept, to try again or go on without. */
export function FirstFailed({ onEmptyPage }: { onEmptyPage: () => void }) {
  const doc = useFirstDocument((d) => d);
  const { agent } = useDocsPorts();
  const allowance = useHostedAllowance(agent, doc?.vaultId ?? null);
  if (!doc) return null;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-6 py-8" data-testid="first-failed">
      <div className="m-auto w-full max-w-lg space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-balance">The document wasn&apos;t written</h1>
        {allowance?.closed ? <HostedClosed closed={allowance.closed} /> : <p className="text-muted-foreground">{doc.failed}</p>}
        <p className="max-h-60 overflow-y-auto rounded-lg border bg-muted/40 p-3 text-sm whitespace-pre-wrap">{doc.asked}</p>
        <div className="flex flex-wrap gap-2">
          {!allowance?.closed && (
            <Button type="button" variant="accent" onClick={() => askForDocument(doc.vaultId, doc.asked, doc.writer)}>
              Try again
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              dropFirstDocument();
              onEmptyPage();
            }}
          >
            Start with an empty page
          </Button>
        </div>
      </div>
    </div>
  );
}

/** After that change: the other agents they use, or their own in place of Markbase's. Not in the way, and gone once answered. */
export function OtherAgents({ allowance }: { allowance: HostedAllowance | null }) {
  return (
    <div className="space-y-3 rounded-lg border bg-muted/40 p-3" data-testid="other-agents">
      <div>
        <p className="text-sm font-semibold">{allowance ? "Keep going with your own agent" : "Bring your other agents too"}</p>
        <p className="text-xs text-muted-foreground">
          {allowance
            ? `${allowance.used} of ${allowance.limit} free requests used. Connect Claude, ChatGPT, Codex or Cursor to carry on without this limit.`
            : "Connect ChatGPT or Cursor, and they can read and write in this vault as well."}
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="accent"
          size="sm"
          onClick={() => {
            dropFirstDocument();
            requestConnect();
          }}
        >
          Connect an agent
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={dropFirstDocument}>
          Later
        </Button>
      </div>
    </div>
  );
}
