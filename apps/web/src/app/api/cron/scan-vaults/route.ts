import { answerFailure, logFailure } from "@markbase/shared/failure";
import { runDocFlagsScan } from "@markbase/docs/server";

export const runtime = "nodejs";
export const maxDuration = 300;

// GET — the hourly flags scan (docs/doc-flags-pipeline.md): every vault's
// changed documents are read for what they claim, compared with what the
// vault's other documents say, and labelled where they conflict, are outdated
// or are unchecked. One run does a bounded amount and leaves the rest for the
// next; a vault with nothing new costs a query. Vercel calls it every hour
// (`crons` in apps/web/vercel.json).
//
// A run that stopped because the model could not be asked still answers its
// report, and says so in the log and to the error tracker: nothing was lost,
// but nothing is read until the key works again.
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
    const report = await runDocFlagsScan();
    if (report.modelDown) {
      const why = report.modelDown === "refused" ? "the model refused its key (OPENROUTER_API_KEY)" : "the model could not be reached";
      logFailure("cron scan-vaults", new Error(`The scan stopped: ${why}. Vaults not reached: ${report.left}.`), "upstream");
    }
    return Response.json(report);
  } catch (e) {
    return answerFailure("cron scan-vaults", e, { kind: "upstream" });
  }
}
