import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/supabase/server";
import { SIGNUP_SOURCE_COOKIE } from "@markbase/shared/analytics/funnel/signup-source";
import { recordSignupSource } from "@markbase/server/analytics/funnel/signup-source-store";
import { recordPartnerSignup } from "@markbase/server/partners";
import { recordSignUp } from "@markbase/server/analytics/funnel/signup";
import { signupSource } from "@/lib/funnels";
import { gaVisitor, reportSignUp } from "@markbase/server/analytics/ga";
import { afterResponse } from "@/lib/after-response";

export const runtime = "nodejs";

// POST /api/signup-source — "I just signed up; here is where I came from."
//
// The browser calls this after a sign-up that is signed in on the spot (an
// email sign-up with confirmation off, an invite-code join), since those never
// pass through /auth/callback, which records the same thing for OAuth. The
// source is the mb_source cookie; the account is the session cookie's. The
// cookie is cleared once read, recorded or not: a browser that later signs up
// a second account has a new first visit to report.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const jar = await cookies();
  const sourceCookie = jar.get(SIGNUP_SOURCE_COOKIE)?.value;
  // A partner's link (utm_source=hirey) marks the new account as theirs.
  const [outcome] = await Promise.all([recordSignupSource(user, sourceCookie), recordPartnerSignup(user, sourceCookie)]);
  // Where the person was headed says whether this account is for a connector.
  const url = new URL(req.url);
  if (await recordSignUp(user, signupSource(url.searchParams.get("next")))) {
    // A new account, to Google Analytics, against this browser's visit.
    const visitor = gaVisitor(jar, user.id);
    const method = user.app_metadata?.provider ?? "email";
    afterResponse(() => reportSignUp(visitor, method));
  }
  jar.delete(SIGNUP_SOURCE_COOKIE);
  return NextResponse.json({ outcome });
}
