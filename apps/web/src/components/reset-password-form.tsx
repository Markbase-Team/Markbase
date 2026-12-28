"use client";

import { type FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@markbase/ui/button";
import { Input } from "@markbase/ui/input";
import { AuthHeading } from "@/components/auth-heading";
import { SIGNED_IN_HOME } from "@/lib/routes";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

/** Choose a new password, for the account the emailed link signed in. */
export function ResetPasswordForm({ email }: { email: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { error } = await createSupabaseBrowserClient().auth.updateUser({ password });
    if (error) {
      setLoading(false);
      setError(error.message);
      return;
    }
    router.push(SIGNED_IN_HOME);
    router.refresh();
  }

  return (
    <div className="w-full max-w-sm">
      <AuthHeading title="Choose a new password" subtitle="Then you're back in" />
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
        {/* Which account this is, for the person and their password manager. */}
        <Input
          name="email"
          type="email"
          readOnly
          autoComplete="username"
          aria-label="Email"
          value={email}
          className="h-12 rounded-lg px-4 text-sm text-muted-foreground"
        />
        <Input
          name="password"
          type="password"
          required
          autoFocus
          autoComplete="new-password"
          placeholder="New password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="h-12 rounded-lg px-4 text-sm"
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="h-12 w-full rounded-lg text-sm" disabled={loading}>
          {loading ? "Saving…" : "Save password"}
        </Button>
      </form>
    </div>
  );
}
