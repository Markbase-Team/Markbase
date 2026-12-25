"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Loader2, Lock } from "lucide-react";
import { MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";
import { AgentLogo } from "@markbase/ui/agent-logo";
import { Badge } from "@markbase/ui/badge";
import { Button } from "@markbase/ui/button";
import { ComingSoonBadge } from "@markbase/ui/coming-soon";
import { ConnectAgents } from "@markbase/ui/connect-agents";
import { Input } from "@markbase/ui/input";
import { submitKeys } from "@markbase/ui/keys";
import { docsFunnel } from "../funnels";
import { useDocsPorts, type AgentSignInPort } from "./ports";
import { useSiteOrigin } from "./site-origin";

// The two ways to connect an agent, side by side: with MCP, from the agent app
// a person already uses, or by signing in on this Mac, to chat in the sidebar.
// The second needs the Mac app. On the website it is there and locked, with the
// app's download, so that a person knows it exists.

const CARD =
  "flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left text-card-foreground transition hover:border-foreground/50 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60";

const heading = (title: string, body: string, badge?: React.ReactNode) => (
  <>
    <div className="mb-1 flex items-center justify-between gap-2">
      <p className="text-sm font-semibold">{title}</p>
      {badge}
    </div>
    <p className="mb-3 text-xs text-muted-foreground">{body}</p>
  </>
);

/** An agent that runs on this Mac. `soon`: shown, but there is no sign-in for it yet. */
function LocalAgent({ id, name, locked, soon, onSignIn }: { id: string; name: string; locked: boolean; soon?: boolean; onSignIn: () => void }) {
  return (
    <button type="button" disabled={locked || soon} onClick={onSignIn} className={CARD}>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background">
        <AgentLogo agent={id} className={id === "codex" ? "size-8" : "size-5"} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{name}</span>
        <span className="block text-xs text-muted-foreground">Sign in</span>
      </span>
      {soon ? <ComingSoonBadge /> : locked ? <Lock className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
    </button>
  );
}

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
function ClaudeSignIn({ port, onSignedIn, onBack }: { port: AgentSignInPort; onSignedIn: () => void; onBack: () => void }) {
  const { links } = useDocsPorts();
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
      if (e.ok) return signedIn.current();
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
            <button key={b.mode} type="button" onClick={() => start(b.mode)} className={CARD}>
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
                links.openExternal(codeUrl);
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

export function ConnectStep({
  surface,
  signingIn,
  onSigningIn,
  onDone,
}: {
  surface: "web" | "desktop";
  /** The page of it that signs in to Claude is showing. */
  signingIn: boolean;
  onSigningIn: (signingIn: boolean) => void;
  onDone: () => void;
}) {
  const origin = useSiteOrigin();
  const { links, agent } = useDocsPorts();
  // Continue comes once an agent is pressed. The page cannot see the agent
  // connect (that happens in the agent's own app), so pressing one is the step.
  const [picked, setPicked] = useState(false);
  const pick = (id: string) => {
    setPicked(true);
    docsFunnel.track("connect_modal.click", surface, { agent: id });
  };
  const signIn = async () => {
    if (!agent) return;
    pick("claude_local");
    const { loggedIn } = await agent.signIn.status().catch(() => ({ loggedIn: false }));
    if (loggedIn) onDone();
    else onSigningIn(true);
  };

  const signedIn = () => {
    onSigningIn(false);
    onDone();
  };

  if (signingIn && agent) return <ClaudeSignIn port={agent.signIn} onSignedIn={signedIn} onBack={() => onSigningIn(false)} />;

  const locked = agent === null;
  return (
    <>
      <div className="grid items-start gap-6 md:grid-cols-[1.7fr_1fr]">
        <div>
          {heading("Connect with MCP", "Work from the agent app you already use.")}
          {/* The address is the instance's own: the hosted MCP server is served by
              the Markbase these vaults live on — not markbase://app on desktop. */}
          {origin && (
            <ConnectAgents
              mcpUrl={`${origin}/mcp`}
              footer={false}
              // On desktop the page cannot follow cursor:// or vscode: itself; the
              // app hands those install links to macOS.
              openLink={surface === "desktop" ? links.openExternal : undefined}
              onAction={pick}
            />
          )}
        </div>
        <div className={locked ? "rounded-xl border bg-muted p-4" : undefined} data-testid="local-agents">
          {heading(
            "Sign in on your Mac",
            "Chat in the sidebar, beside your document.",
            locked && (
              <Badge variant="outline" className="bg-background">
                <Lock className="size-3" /> Mac app only
              </Badge>
            )
          )}
          <div className="grid gap-3">
            <LocalAgent id="claude" name="Claude" locked={locked} onSignIn={() => void signIn()} />
            <LocalAgent id="codex" name="Codex" locked={locked} soon={!locked} onSignIn={() => {}} />
          </div>
          {locked && (
            <Button asChild variant="outline" className="mt-3 w-full">
              <a href={MAC_DOWNLOAD_URL}>Download the Mac app</a>
            </Button>
          )}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            docsFunnel.track("connect_modal.later", surface);
            onDone();
          }}
        >
          Later
        </Button>
        {picked && (
          <Button type="button" variant="accent" onClick={onDone}>
            Continue
          </Button>
        )}
      </div>
    </>
  );
}
