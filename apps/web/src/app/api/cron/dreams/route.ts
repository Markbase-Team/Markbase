import { answerFailure, logFailure } from "@markbase/shared/failure";
import { secretsMatch } from "@markbase/server/secrets";
import { dreamSourceUrl } from "@markbase/docs/handlers";
import { forgetOldSearches, saveEndedDreams, startDueDreams } from "@markbase/docs/server";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Until when it goes on to the next dream to save, and to start: a call in progress still has a minute. */
const [SAVE_MS, START_MS] = [150_000, 240_000];

// GET — every ten minutes, from the Vercel cron (apps/web/vercel.json).
//
// Save the dreams that have ended. Markdream tells this instance when a run is
// over (POST /api/v1/dream/done), and this is for the time it could not:
// without it the run would wait for someone to open the app, and Markdream
// keeps a result for a week.
//
// Then start the ones that are due by themselves, in the vaults whose owner
// turned that on and where it is night.
//
// Vercel sends `Authorization: Bearer <CRON_SECRET>`; anything else is refused.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secretsMatch(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const now = Date.now();
  // Also deletes what agents searched for once it was kept long enough. The next call tries again.
  await forgetOldSearches().catch((e) => logFailure("cron dreams: old searches are not deleted yet", e));
  try {
    const ended = await saveEndedDreams(now + SAVE_MS);
    return Response.json({ ended, due: await startDueDreams(dreamSourceUrl(request), now + START_MS) });
  } catch (e) {
    return answerFailure("cron dreams", e, { kind: "upstream" });
  }
}
