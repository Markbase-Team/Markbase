"use client";

import { type FormEvent, useState } from "react";
import Link from "next/link";
import { Button } from "@markbase/ui/button";
import { Input } from "@markbase/ui/input";
import { AuthHeading } from "@/components/auth-heading";
import { CheckEmail } from "@/components/check-email";
import { emailLinkRedirect, RESET_PASSWORD_PATH } from "@/lib/email-link";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/** Ask for the email that lets someone choose a new password. */
async function sendReset(email: string): Promise<string | null> {
  const { error } = await createSupabaseBrowserClient().auth.resetPasswordForEmail(email, {
    redirectTo: emailLinkRedirect(RESET_PASSWORD_PATH),
  });
  return error?.message ?? null;
}

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const failure = await sendReset(email);
    setLoading(false);
    setError(failure);
    setSent(failure === null);
  }

  if (sent) {
    return (
      <CheckEmail
        email={email}
        subtitle="Reset your password"
        resend={() => sendReset(email)}
        backPrompt="Wrong address?"
        onBack={() => setSent(false)}
      />
    );
  }

  return (
    <div className="w-full max-w-sm">
      <AuthHeading title="Forgot your password?" subtitle="Get a link to reset it" />
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
        <Input
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="h-12 rounded-lg px-4 text-sm"
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="h-12 w-full rounded-lg text-sm" disabled={loading}>
          {loading ? "Sending…" : "Email me a link"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Remembered it?{" "}
        <Link href="/login" className="font-medium text-foreground hover:underline">
          Log in
        </Link>
      </p>
    </div>
  );
}
