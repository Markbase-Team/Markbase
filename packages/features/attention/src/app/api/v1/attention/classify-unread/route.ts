import { answerFailure } from "@markbase/shared/failure";
import { callerFromHeaders } from "@markbase/shared/auth";
import { classifyUnreadEmails } from "../../../../../server";

// POST — classify every unread email across all connected accounts and link the
// results into Attention boards. Emails already linked to a board are skipped.
// The manifest gives this route `maxDuration: 300`; the sweep is slow.
export async function POST(req: Request) {
  const caller = callerFromHeaders(req.headers);
  if (!caller) {
    return Response.json({ error: "Missing credentials." }, { status: 401 });
  }

  try {
    const result = await classifyUnreadEmails();
    return Response.json(result);
  } catch (e) {
    return answerFailure("attention classify-unread", e, { kind: "upstream" });
  }
}
