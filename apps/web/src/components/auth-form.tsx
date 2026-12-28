"use client";

import { type ReactNode, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { Button } from "@markbase/ui/button";
import { Input } from "@markbase/ui/input";
import { AuthHeading } from "@/components/auth-heading";
import { ConfirmEmail } from "@/components/confirm-email";
import { GoogleSignInButton } from "@/components/google-sign-in-button";
import { reportSignupSource } from "@/components/signup-source-capture";
import { SIGNUP_SOURCE_COOKIE, readSourceCookie } from "@markbase/shared/analytics/funnel/signup-source";
import { PartnerAuthBanner } from "@/components/partner";
import { emailLinkRedirect } from "@/lib/email-link";
import { appFunnel } from "@/lib/funnels";

type Mode = "login" | "signup";

const COPY: Record<
  Mode,
  {
    title: string;
    subtitle: string;
    submit: string;
    pending: string;
    passwordAutoComplete: string;
    footerPrompt: string;
    footerCta: string;
    footerHref: string;
  }
> = {
  login: {
    title: "Welcome back",
    subtitle: "Sign in to your dashboard",
    submit: "Sign in with email",
    pending: "Signing in…",
    passwordAutoComplete: "current-password",
    footerPrompt: "Don't have an account?",
    footerCta: "Sign up",
    footerHref: "/signup",
  },
  signup: {
    title: "Create your account",
    subtitle: "Docs you and your agents edit together",
    submit: "Create account",
    pending: "Creating account…",
    passwordAutoComplete: "new-password",
    footerPrompt: "Already have an account?",
    footerCta: "Log in",
    footerHref: "/login",
  },
};

// Shared auth screen in the Amplyo style: centered single column, brand block,
// "Continue with Google" at the top, an OR divider, then the email/password
// fallback, and a footer cross-link. One component drives both /login and
// /signup via `mode`.
export function AuthForm({
  mode,
  next = "/dashboard",
  eyebrow,
  title,
  subtitle,
  initialError,
  googleEnabled = true,
  footerHref,
}: {
  mode: Mode;
  next?: string;
  /** Where the footer cross-link goes, when the page knows better than the
   *  default — a team instance's /login sends an invited person to its sign-up
   *  with the invite code. A full href; `next` is not appended. */
  footerHref?: string;
  /** Whether this instance's Supabase project has the Google provider on
   *  (`authProviders()` on the server). Off: the button shows, disabled. */
  googleEnabled?: boolean;
  /** A failure that happened before this page loaded — the OAuth callback
   *  bouncing back with a reason. Shown in the same box as a form error. */
  initialError?: string;
  // Optional brand-block overrides — used by the share landing page to show the
  // doc invite ("<owner> invited you", the doc title) above the same sign-in UI.
  eyebrow?: string;
  title?: ReactNode;
  subtitle?: ReactNode;
}) {
  const router = useRouter();
  const copy = COPY[mode];
  const [error, setError] = useState<string | null>(initialError ?? null);
  // The address waiting to be confirmed; set, the confirm page replaces the form.
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get("email") ?? "");
    const password = String(fd.get("password") ?? "");

    setLoading(true);
    const supabase = createSupabaseBrowserClient();

    if (mode === "signup") {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: emailLinkRedirect(next),
          // Kept with the account: the confirmation email may be opened in a
          // browser that does not have this one's cookie.
          data: { [SIGNUP_SOURCE_COOKIE]: readSourceCookie(document.cookie) ?? undefined },
        },
      });
      setLoading(false);
      if (error) {
        setError(error.message);
        return;
      }
      // With email confirmation on, there's no session yet — ask them to
      // confirm. Otherwise they're signed in and we can continue.
      if (!data.session) {
        setUnconfirmed(email);
        return;
      }
      // Signed in right here, without the /auth/callback round trip — so tell
      // the server where this sign-up came from ourselves.
      reportSignupSource(next);
      appFunnel.track("account.sign_in", "web", { method: "email" });
      router.push(next);
      router.refresh();
      return;
    }

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    setLoading(false);
    if (error?.code === "email_not_confirmed") {
      setUnconfirmed(email);
      return;
    }
    if (error) {
      setError(error.message);
      return;
    }
    // Same as signup above: this path never touches /auth/callback.
    appFunnel.track("account.sign_in", "web", { method: "email" });
    router.push(next);
    router.refresh();
  }

  if (unconfirmed) return <ConfirmEmail email={unconfirmed} next={next} onBack={() => setUnconfirmed(null)} />;

  return (
    <div className="w-full max-w-sm">
      {/* A partner's link brought this browser: say what the account gets. */}
      <PartnerAuthBanner />
      <AuthHeading eyebrow={eyebrow} title={title ?? copy.title} subtitle={subtitle ?? copy.subtitle} />

      {/* Google — primary, at the top */}
      <GoogleSignInButton next={next} enabled={googleEnabled} />

      {/* OR divider */}
      <div className="my-6 flex items-center gap-3">
        <div className="h-px flex-1 bg-border" />
        <span className="text-xs font-medium text-muted-foreground">OR</span>
        <div className="h-px flex-1 bg-border" />
      </div>

      {/* Email/password fallback */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <Input
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          className="h-12 rounded-lg px-4 text-sm"
        />
        <Input
          name="password"
          type="password"
          required
          autoComplete={copy.passwordAutoComplete}
          placeholder="Your password"
          className="h-12 rounded-lg px-4 text-sm"
        />
        {mode === "login" && (
          <Link href="/forgot-password" className="self-end text-sm text-muted-foreground hover:text-foreground hover:underline">
            Forgot password?
          </Link>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button
          type="submit"
          variant="outline"
          className="h-12 w-full rounded-lg text-sm"
          disabled={loading}
        >
          {loading ? copy.pending : copy.submit}
        </Button>
      </form>

      {/* Footer cross-link */}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {copy.footerPrompt}{" "}
        <Link
          href={footerHref ?? `${copy.footerHref}?next=${encodeURIComponent(next)}`}
          className="font-medium text-foreground hover:underline"
        >
          {copy.footerCta}
        </Link>
      </p>
    </div>
  );
}
