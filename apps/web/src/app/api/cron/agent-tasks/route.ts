import { answerFailure } from "@markbase/shared/failure";
import { secretsMatch } from "@markbase/server/secrets";
import { lookAfterCalled } from "@markbase/docs/server";

export const runtime = "nodejs";
export const maxDuration = 300;

// GET — every five minutes, from the Vercel cron (apps/web/vercel.json).
//
// An agent that is started by a webhook (Grok Bot) tells us itself when it has
// begun and when it is done. This is for when it does not: the task then says
// so, and whoever sent it is told.
//
// Vercel sends `Authorization: Bearer <CRON_SECRET>`; anything else is refused.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secretsMatch(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return Response.json({ changed: await lookAfterCalled() });
  } catch (e) {
    return answerFailure("cron agent tasks", e, { kind: "upstream" });
  }
}
