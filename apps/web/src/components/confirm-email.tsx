"use client";

import { CheckEmail } from "@/components/check-email";
import { emailLinkRedirect } from "@/lib/email-link";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/**
 * The page after an email sign-up, until the address is confirmed. A log-in to
 * an unconfirmed account shows it too.
 */
export function ConfirmEmail({ email, next, onBack }: { email: string; next: string; onBack: () => void }) {
  async function resend(): Promise<string | null> {
    const { error } = await createSupabaseBrowserClient().auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: emailLinkRedirect(next) },
    });
    return error?.message ?? null;
  }

  return (
    <CheckEmail
      email={email}
      subtitle="Confirm it to continue"
      resend={resend}
      backPrompt="Wrong address or already signed up?"
      onBack={onBack}
    />
  );
}
