"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { AgentLogo } from "@markbase/ui/agent-logo";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { Input } from "@markbase/ui/input";
import { submitKeys } from "@markbase/ui/keys";
import { docsFunnel } from "../funnels";
import type { AgentPort, AgentSignInPort } from "./ports";

// Signing in to Claude on this Mac: a page of the onboarding's connect step, and
// a dialog of its own from the chat in the sidebar.

/** A row to press that leads somewhere, in the connect step and here. */
export const ROW_CARD =
  "flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left text-card-foreground transition hover:border-foreground/50 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60";

export const CLAUDE_SIGN_IN_HEADER = {
  icon: <AgentLogo agent="claude" className="size-5" />,
  title: "Sign in to Claude",
  description: "Then chat with Claude in the sidebar, beside your documents. There is nothing else to install.",
};

const BILLING = [
  { mode: "subscription", name: "Claude plan", caption: "Use your Pro, Max, Team or Enterprise plan" },
  { mode: "console", name: "Anthropic Console", caption: "Pay for what you use, billed to your API account" },
] as const;
type Billing = (typeof BILLING)[number]["mode"];

/**
 * Signing in to Claude with the copy of it the app ships. The browser opens and,
 * once they are signed in there, this goes on by itself. A code to paste is for
 * the browser that did not come back.
 */
export function ClaudeSignIn({ port, openExternal, onSignedIn, onBack }: { port: AgentSignInPort; openExternal: (url: string) => void; onSignedIn: () => void; onBack: () => void }) {
  const [mode, setMode] = useState<Billing | null>(null);
  /** The page that ends with a code; null until there is one. */
  const [codeUrl, setCodeUrl] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = useRef(onSignedIn);
  useEffect(() => {
    signedIn.current = onSignedIn;
  });

  useEffect(() => {
    const off = port.onEvent((e) => {
      if (e.type === "url") setCodeUrl(e.url);
      if (e.type === "bad-code") {
        setChecking(false);
        setCode("");
        setError(e.error);
      }
      if (e.type !== "done") return;
      if (e.ok) {
        docsFunnel.track("local_agent.connect", "desktop", { agent: "claude" });
        return signedIn.current();
      }
      // Only this page cancels one, to start another or to leave.
      if (e.error === "canceled") return;
      setMode(null);
      setError(e.error || "Sign-in did not finish. Try again.");
    });
    return () => {
      off();
      port.cancel();
    };
  }, [port]);

  const start = (billing: Billing) => {
    setError(null);
    setCode("");
    setCodeUrl(null);
    setPasting(false);
    setChecking(false);
    setMode(billing);
    port.start(billing);
  };
  const finish = () => {
    if (!code.trim() || checking) return;
    setError(null);
    setChecking(true);
    port.submitCode(code);
  };

  const problem = error && (
    <p role="alert" className="text-sm break-words text-destructive">
      {error}
    </p>
  );

  if (mode === null) {
    return (
      <>
        {problem}
        <div className="grid gap-2">
          {BILLING.map((b) => (
            <button key={b.mode} type="button" onClick={() => start(b.mode)} className={ROW_CARD}>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{b.name}</span>
                <span className="block text-xs text-muted-foreground">{b.caption}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
        <div className="flex">
          <Button type="button" variant="outline" onClick={onBack}>
            Back
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex items-center gap-3 rounded-xl bg-muted px-4 py-3" role="status">
        <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
        <div>
          <p className="text-sm font-semibold">{checking ? "Checking your code" : "Finish in your browser"}</p>
          <p className="text-xs text-muted-foreground">Markbase goes on by itself once you are signed in.</p>
        </div>
      </div>
      {pasting && (
        <div className="flex gap-2">
          <Input
            aria-label="Code from your browser"
            placeholder="Paste the code"
            autoComplete="off"
            autoFocus
            spellCheck={false}
            value={code}
            disabled={checking}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={submitKeys({ onSubmit: finish })}
          />
          {code.trim() && (
            <Button type="button" variant="accent" disabled={checking} onClick={finish}>
              Finish
            </Button>
          )}
        </div>
      )}
      {problem}
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            port.cancel();
            setMode(null);
          }}
        >
          Back
        </Button>
        <div className="flex gap-1">
          {!pasting && codeUrl && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setPasting(true);
                openExternal(codeUrl);
              }}
            >
              Use a code instead
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={() => start(mode)}>
            Open the page again
          </Button>
        </div>
      </div>
    </>
  );
}

/**
 * Whether the Claude on this Mac is signed in; null until it has answered, and
 * where there is none. `lost` is for whoever is told otherwise by the host.
 */
export function useClaudeSignedIn(agent: AgentPort | null): { signedIn: boolean | null; lost: () => void } {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const port = agent?.signIn ?? null;
  useEffect(() => {
    if (!port) return;
    let live = true;
    const ask = () =>
      port.status().then(
        (s) => {
          if (live) setSignedIn(s.loggedIn);
        },
        // Not known: sending says whether it is.
        () => {}
      );
    void ask();
    const off = port.onEvent((e) => {
      if (e.type === "done" && e.ok) setSignedIn(true);
      if (e.type === "signed-out") setSignedIn(false);
    });
    return () => {
      live = false;
      off();
    };
  }, [port]);
  // Signed in somewhere else meanwhile (the terminal).
  useEffect(() => {
    if (!port || signedIn !== false) return;
    let live = true;
    const again = () => void port.status().then((s) => live && s.loggedIn && setSignedIn(true), () => {});
    window.addEventListener("focus", again);
    return () => {
      live = false;
      window.removeEventListener("focus", again);
    };
  }, [port, signedIn]);
  return { signedIn, lost: () => setSignedIn(false) };
}

/** The sign-in on its own, from the chat or the app's Settings. */
export function ClaudeSignInDialog({ port, openExternal, open, onClose }: { port: AgentSignInPort; openExternal: (url: string) => void; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {CLAUDE_SIGN_IN_HEADER.icon}
            {CLAUDE_SIGN_IN_HEADER.title}
          </DialogTitle>
          <DialogDescription>{CLAUDE_SIGN_IN_HEADER.description}</DialogDescription>
        </DialogHeader>
        <ClaudeSignIn port={port} openExternal={openExternal} onSignedIn={onClose} onBack={onClose} />
      </DialogContent>
    </Dialog>
  );
}
