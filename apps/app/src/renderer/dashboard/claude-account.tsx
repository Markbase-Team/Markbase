import { useCallback, useEffect, useState } from "react";
import { ClaudeSignInDialog } from "@markbase/docs/ui/claude-sign-in";
import { Button } from "@markbase/ui/button";
import type { ClaudeAuthStatus, ClaudeBridge } from "../../preload";

// Settings › Claude: which account the Claude in the sidebar is signed in to,
// and signing in or out of it. It is the same Claude as the terminal's on this
// Mac, so signing out here signs out there, and the page says so.

function account(s: ClaudeAuthStatus): string {
  const billing = s.authMethod === "console" ? "Anthropic Console" : s.subscriptionType ? `Claude ${s.subscriptionType} plan` : "";
  return [s.email, billing].filter(Boolean).join(", ") || "your account";
}

export function ClaudeAccount({ claude, openExternal }: { claude: ClaudeBridge; openExternal: (url: string) => void }) {
  const [status, setStatus] = useState<ClaudeAuthStatus | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(() => claude.status().then(setStatus), [claude]);
  useEffect(() => {
    void read();
  }, [read]);

  async function signOut() {
    setBusy(true);
    setError(null);
    const res = await claude.logout();
    if (!res.ok) setError(res.error || "Could not sign out of Claude.");
    await read();
    setBusy(false);
  }

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Claude</h3>
      <p className="text-sm text-muted-foreground">
        {status === null
          ? "…"
          : status.loggedIn
            ? `Signed in as ${account(status)}. Signing out also signs out Claude Code on this Mac.`
            : (status.error ?? "Sign in to chat with Claude beside your documents.")}
      </p>
      {status && (
        <Button variant="outline" disabled={busy} onClick={() => (status.loggedIn ? void signOut() : setSigningIn(true))} className="w-full justify-start">
          {status.loggedIn ? "Sign out of Claude" : "Sign in to Claude"}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <ClaudeSignInDialog
        port={claude}
        openExternal={openExternal}
        open={signingIn}
        onClose={() => {
          setSigningIn(false);
          void read();
        }}
      />
    </section>
  );
}
