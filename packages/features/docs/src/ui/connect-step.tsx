"use client";

import { useState } from "react";
import { Check, ChevronRight, Lock } from "lucide-react";
import { MAC_DOWNLOAD_URL } from "@markbase/shared/downloads";
import { AgentLogo } from "@markbase/ui/agent-logo";
import { Badge } from "@markbase/ui/badge";
import { Button } from "@markbase/ui/button";
import { ComingSoonBadge } from "@markbase/ui/coming-soon";
import { ConnectAgents } from "@markbase/ui/connect-agents";
import { docsFunnel } from "../funnels";
import { ClaudeSignIn, ROW_CARD, useClaudeSignedIn } from "./claude-sign-in";
import { localAgent, useDocsPorts } from "./ports";
import { useSiteOrigin } from "./site-origin";

// The two ways to connect an agent, side by side: with MCP, from the agent app
// a person already uses, or by signing in on this Mac, to chat in the sidebar.
// The second needs the Mac app. On the website it is there and locked, with the
// app's download, so that a person knows it exists.

const heading = (title: string, body: string, badge?: React.ReactNode) => (
  <>
    <div className="mb-1 flex items-center justify-between gap-2">
      <p className="text-sm font-semibold">{title}</p>
      {badge}
    </div>
    <p className="mb-3 text-xs text-muted-foreground">{body}</p>
  </>
);

/** An agent that runs on this Mac. `soon`: shown, but there is no sign-in for it yet. `ready`: signed in, with nothing left to do. */
function LocalAgent({ id, name, locked, soon, ready, onSignIn }: { id: string; name: string; locked: boolean; soon?: boolean; ready?: boolean; onSignIn: () => void }) {
  const end = "size-4 shrink-0 text-muted-foreground";
  return (
    <button type="button" disabled={locked || soon} onClick={onSignIn} className={ROW_CARD}>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background">
        <AgentLogo agent={id} className={id === "codex" ? "size-8" : "size-5"} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{name}</span>
        <span className="block text-xs text-muted-foreground">{ready ? "Signed in" : "Sign in"}</span>
      </span>
      {soon ? <ComingSoonBadge /> : locked ? <Lock className={end} /> : ready ? <Check className={end} /> : <ChevronRight className={end} />}
    </button>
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
  const { links, agent: any } = useDocsPorts();
  const agent = localAgent(any);
  const { signedIn: ready } = useClaudeSignedIn(agent);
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
    if (!loggedIn) return onSigningIn(true);
    // Signed in already: nothing to sign in to, and it can chat all the same.
    docsFunnel.track("local_agent.connect", surface, { agent: "claude" });
    onDone();
  };

  const signedIn = () => {
    onSigningIn(false);
    onDone();
  };

  if (signingIn && agent) return <ClaudeSignIn port={agent.signIn} openExternal={links.openExternal} onSignedIn={signedIn} onBack={() => onSigningIn(false)} />;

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
            <LocalAgent id="claude" name="Claude" locked={locked} ready={ready === true} onSignIn={() => void signIn()} />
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
