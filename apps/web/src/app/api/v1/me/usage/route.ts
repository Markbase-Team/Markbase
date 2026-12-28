import { agentJson, authenticateAgent, CORS_HEADERS, isThePerson, preflight } from "@/lib/agent-auth";
import { apiUsage } from "@markbase/server/api-usage";
import { answerFailure } from "@markbase/shared/failure";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// GET /api/v1/me/usage — how many API requests the account's keys made, for
// the Developer tab.
export async function GET(req: Request) {
  const auth = await authenticateAgent(req, "read");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  if (!isThePerson(auth)) return agentJson({ error: "See API usage in Markbase, under Developer." }, 403);
  try {
    return agentJson(await apiUsage(auth.ownerId));
  } catch (err) {
    return answerFailure("me/usage", err, { headers: CORS_HEADERS });
  }
}
