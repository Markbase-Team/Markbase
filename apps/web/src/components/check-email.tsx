"use client";

import { useState } from "react";
import { Button } from "@markbase/ui/button";
import { AuthHeading } from "@/components/auth-heading";

/**
 * The page that waits for someone to open a link we emailed: a sign-up to
 * confirm, a password to reset. It never says whether the address has an
 * account, so nobody can learn who has one.
 */
export function CheckEmail({
  email,
  subtitle,
  resend,
  backPrompt,
  onBack,
}: {
  email: string;
  subtitle: string;
  /** Send the email again: null when it went, else why it did not. */
  resend: () => Promise<string | null>;
  /** The question "Go back" answers. */
  backPrompt: string;
  onBack: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendAgain() {
    setError(null);
    setSent(false);
    setSending(true);
    const failure = await resend();
    setSending(false);
    setError(failure);
    setSent(failure === null);
  }

  return (
    <div className="w-full max-w-sm">
      <AuthHeading title="Check your email" subtitle={subtitle} />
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
          onClick={() => void sendAgain()}
        >
          {sending ? "Sending…" : "Resend email"}
        </Button>
        <div aria-live="polite" className="text-center text-sm">
          {error && <p className="text-destructive">{error}</p>}
          {sent && <p className="text-muted-foreground">Email sent.</p>}
        </div>
      </div>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {backPrompt}{" "}
        <button type="button" onClick={onBack} className="font-medium text-foreground hover:underline">
          Go back
        </button>
      </p>
    </div>
  );
}
