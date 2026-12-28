import { createServerClient } from "@supabase/ssr";
import { serverEmbedCookieOptions } from "@markbase/shared/embed-cookies";
import { NextResponse, type NextRequest } from "next/server";
import { emailLinkType } from "@/lib/email-link";
import { safeNext } from "@/lib/routes";
import { SIGNUP_SOURCE_COOKIE, sourceOfSignup } from "@markbase/shared/analytics/funnel/signup-source";
import { recordSignupSource } from "@markbase/server/analytics/funnel/signup-source-store";
import { recordPartnerSignup } from "@markbase/server/partners";
import { recordFunnelEvent } from "@markbase/server/analytics/funnel/events-store";
import { recordSignUp } from "@markbase/server/analytics/funnel/signup";
import { signupSource } from "@/lib/funnels";
import { gaVisitor, reportSignUp } from "@markbase/server/analytics/ga";
import { afterResponse } from "@/lib/after-response";

export const runtime = "nodejs";

// Session-establishing redirect. Three ways in, one job (write the session cookie):
//   • OAuth (Google) sends a `code` → exchangeCodeForSession.
//   • The desktop app sends a magic-link `token_hash` → verifyOtp. Its window
//     loads this after the system browser authorized it (roadmap C4), so no login
//     page is ever shown inside Electron.
//   • The sign-up confirmation email sends a `token_hash` with `type=email`. A
//     hash works in any browser, where a `code` needs the verifier cookie of the
//     one that signed up, so the link can be opened on a phone. The template's
//     link is `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email`.
//     The reset password email is the same with `type=recovery`, and its `next`
//     is /reset-password.
// Supabase must list this URL under Auth → URL Configuration → Redirect URLs.
//
// The session cookies are written directly onto the redirect response (not via
// the next/headers cookie store) — Set-Cookie headers from that store are not
// reliably merged onto a fresh NextResponse.redirect(), which would drop the
// session and bounce the user straight back to /login.
export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const nextParam = searchParams.get("next");
  const next = safeNext(nextParam);
  // The provider can refuse before we ever see a code, and it says why.
  const providerError = searchParams.get("error_description") ?? searchParams.get("error");

  let failed: string | null = null;
  if (code || tokenHash) {
    const response = NextResponse.redirect(`${origin}${next}`);
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        cookieOptions: serverEmbedCookieOptions(process.env.MARKBASE_EMBED_PROOF, req.cookies),
        cookies: {
          getAll() {
            return req.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) =>
              response.cookies.set(name, value, options)
            );
          },
        },
      }
    );
    const { data, error } = tokenHash
      ? await supabase.auth.verifyOtp({ type: emailLinkType(searchParams.get("type")), token_hash: tokenHash })
      : await supabase.auth.exchangeCodeForSession(code as string);
    if (error) failed = error.message;
    // No onboarding here any more. The Welcome document is created in the
    // account's first vault when that vault is created (POST /api/v1/vaults),
    // which is the first moment there is somewhere for it to live — and which
    // every client reaches, where this callback was only ever one way in.
    //
    // What does happen here: if this browser is turning into a NEW account,
    // where it came from (the source an email sign-up kept with the account, or
    // this browser's cookie; see sourceOfSignup in
    // @markbase/shared/analytics/funnel/signup-source) is written down against that account. A sign-in by
    // an older account records nothing; the cookie goes either way.
    if (!error) {
      if (data.user) {
        const sourceValue = sourceOfSignup(data.user, req.cookies.get(SIGNUP_SOURCE_COOKIE)?.value);
        // A partner's link (utm_source=hirey) marks the new account as theirs.
        await Promise.all([recordSignupSource(data.user, sourceValue), recordPartnerSignup(data.user, sourceValue)]);
        // Funnel events: a sign-in every time, and a sign-up the first time.
        // Headed for a connector's authorize page, this account is being made
        // for an AI app, so its source is "mcp".
        const source = signupSource(next);
        const [signedUp] = await Promise.all([
          recordSignUp(data.user, source),
          recordFunnelEvent(data.user.id, {
            name: "account.sign_in",
            source: "web",
            props: { method: data.user.app_metadata?.provider ?? "unknown" },
          }),
        ]);
        // A new account, to Google Analytics, against this browser's visit.
        if (signedUp) {
          const visitor = gaVisitor(req.cookies, data.user.id);
          const method = data.user.app_metadata?.provider ?? "unknown";
          afterResponse(() => reportSignUp(visitor, method));
        }
      }
      response.cookies.delete(SIGNUP_SOURCE_COOKIE);
      return response;
    }
  }

  // Carry the reason. "Could not sign in" was all anyone ever saw, while the
  // actual answer — "Unable to exchange external code", which means the PKCE
  // verifier did not match because a second OAuth flow had overwritten it — sat
  // in a query parameter we dropped on the floor. A sign-in that fails should say
  // what failed, both to the user and to the server log.
  const reason = providerError ?? failed ?? "Could not sign in";
  console.warn(`[auth/callback] sign-in failed: ${reason}`);
  return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(reason)}`);
}
