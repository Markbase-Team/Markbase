import { answerFailure } from "@markbase/shared/failure";
import { runFindingsScan } from "@markbase/docs/server";

export const runtime = "nodejs";
export const maxDuration = 300;

// GET — the hourly findings scan (docs/findings-pipeline.md): every vault's
// changed documents are read for what they claim, compared with what the
// vault's other documents say, and labelled where they conflict, are outdated
// or are unchecked. One run does a bounded amount and leaves the rest for the
// next; a vault with nothing new costs a query.
//
// Vercel injects `Authorization: Bearer <CRON_SECRET>` on cron requests;
// reject anything else, so a stranger can't spend our model budget.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    return Response.json(await runFindingsScan());
  } catch (e) {
    return answerFailure("cron scan-vaults", e, { kind: "upstream" });
  }
}
