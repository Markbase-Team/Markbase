"use client";

import { useState } from "react";
import { Button } from "@markbase/ui/button";
import { AuthHeading } from "@/components/auth-heading";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/** Where the link in a confirmation email lands: signed in, on the page asked for. */
export function confirmationRedirect(next: string): string {
  return `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
}

/**
 * The page after an email sign-up, until the address is confirmed. A log-in to
 * an unconfirmed account shows it too. It says the same for an address that
 * already has an account: Supabase does not tell the two apart, so that nobody
 * can learn who has one.
 */
export function ConfirmEmail({ email, next, onBack }: { email: string; next: string; onBack: () => void }) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resend() {
    setError(null);
    setSent(false);
    setSending(true);
    const { error } = await createSupabaseBrowserClient().auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: confirmationRedirect(next) },
    });
    setSending(false);
    if (error) setError(error.message);
    else setSent(true);
  }

  return (
    <div className="w-full max-w-sm">
      <AuthHeading title="Check your email" subtitle="Confirm it to continue" />
      <p className="text-center text-sm text-muted-foreground">
        Open the link we sent to <span className="font-medium break-words text-foreground">{email}</span>
      </p>
      <p className="mt-2 text-center text-sm text-muted-foreground">Not there? Check your spam folder.</p>
      <div className="mt-6 flex flex-col gap-3">
        <Button
          type="button"
          variant="outline"
          className="h-12 w-full rounded-lg text-sm"
          disabled={sending}
          onClick={() => void resend()}
        >
          {sending ? "Sending…" : "Resend email"}
        </Button>
        <div aria-live="polite" className="text-center text-sm">
          {error && <p className="text-destructive">{error}</p>}
          {sent && <p className="text-muted-foreground">Email sent.</p>}
        </div>
      </div>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Wrong address or already signed up?{" "}
        <button type="button" onClick={onBack} className="font-medium text-foreground hover:underline">
          Go back
        </button>
      </p>
    </div>
  );
}
