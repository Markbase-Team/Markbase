"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Lock } from "lucide-react";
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

/** Signing in to Claude with the copy of it the app ships: the browser opens, and the person pastes the code it gives them. */
function ClaudeSignIn({ port, onSignedIn, onBack }: { port: AgentSignInPort; onSignedIn: () => void; onBack: () => void }) {
  const [phase, setPhase] = useState<"choose" | "browser" | "code" | "checking">("choose");
  const [code, setCode] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { links } = useDocsPorts();
  const signedIn = useRef(onSignedIn);
  useEffect(() => {
    signedIn.current = onSignedIn;
  });

  useEffect(() => {
    const off = port.onEvent((e) => {
      if (e.type === "url") setUrl(e.url);
      else if (e.type === "needs-code") setPhase("code");
      else if (e.type === "done") {
        if (e.ok) return signedIn.current();
        setPhase("choose");
        if (e.error !== "canceled") setError(e.error || "Sign-in did not finish. Try again.");
      }
    });
    return () => {
      off();
      port.cancel();
    };
  }, [port]);

  const start = (mode: "subscription" | "console") => {
    setError(null);
    setCode("");
    setPhase("browser");
    port.start(mode);
  };
  const finish = () => {
    if (!code.trim()) return;
    setPhase("checking");
    port.submitCode(code);
  };

  return (
    <div className="rounded-xl border p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <AgentLogo agent="claude" className="size-4" /> Sign in to Claude
      </div>
      {error && (
        <p role="alert" className="mb-3 text-sm break-words text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-2">
        {phase === "choose" ? (
          <>
            <Button type="button" variant="accent" onClick={() => start("subscription")}>
              Sign in with a Claude plan
            </Button>
            <Button type="button" variant="outline" onClick={() => start("console")}>
              Use Anthropic Console (API billing)
            </Button>
            <p className="mt-1 text-xs text-muted-foreground">Nothing else to install. Claude ships inside this app.</p>
          </>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">Sign in in your browser, then paste the code it gives you here.</p>
            <Input
              aria-label="Code from your browser"
              placeholder="Paste the code from your browser"
              autoComplete="off"
              spellCheck={false}
              value={code}
              disabled={phase === "checking"}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={submitKeys({ onSubmit: finish })}
            />
            <Button type="button" variant="accent" disabled={phase !== "code" || !code.trim()} onClick={finish}>
              {phase === "checking" ? "Finishing…" : "Finish"}
            </Button>
            {url && (
              <Button type="button" variant="ghost" onClick={() => links.openExternal(url)}>
                Open the sign-in page again
              </Button>
            )}
          </>
        )}
      </div>
      <Button type="button" variant="ghost" size="sm" className="mt-3" onClick={onBack}>
        Back
      </Button>
    </div>
  );
}

export function ConnectStep({ surface, onDone }: { surface: "web" | "desktop"; onDone: () => void }) {
  const origin = useSiteOrigin();
  const { links, agent } = useDocsPorts();
  // Continue opens once an agent is pressed. The page cannot see the agent
  // connect (that happens in the agent's own app), so pressing one is the step.
  const [picked, setPicked] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const pick = (id: string) => {
    setPicked(true);
    docsFunnel.track("connect_modal.click", surface, { agent: id });
  };
  const signIn = async () => {
    if (!agent) return;
    pick("claude_local");
    const { loggedIn } = await agent.signIn.status().catch(() => ({ loggedIn: false }));
    if (loggedIn) onDone();
    else setSigningIn(true);
  };

  if (signingIn && agent) return <ClaudeSignIn port={agent.signIn} onSignedIn={onDone} onBack={() => setSigningIn(false)} />;

  const locked = agent === null;
  return (
    <>
      <div className="grid items-start gap-6 md:grid-cols-[1.45fr_1fr]">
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
        <Button type="button" disabled={!picked} onClick={onDone}>
          Continue
        </Button>
      </div>
    </>
  );
}
