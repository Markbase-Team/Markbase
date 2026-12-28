import { answerFailure } from "@markbase/shared/failure";
import { secretsMatch } from "@markbase/server/secrets";
import { refreshSignupDomains } from "@markbase/server/signup-domains";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET — once a week, from the Vercel cron (apps/web/vercel.json): refresh the
// list of throwaway email domains that may not sign up.
//
// Vercel sends `Authorization: Bearer <CRON_SECRET>`; anything else is refused.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secretsMatch(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return Response.json({ domains: await refreshSignupDomains() });
  } catch (e) {
    return answerFailure("cron signup-domains", e, { kind: "upstream" });
  }
}
