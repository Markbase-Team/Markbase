import { agentJson, authenticateAgent, CORS_HEADERS, isThePerson, preflight } from "@/lib/agent-auth";
import { accountKeys } from "@markbase/server/api-keys";
import type { MeKeys } from "@markbase/shared/account-keys";
import { answerFailure } from "@markbase/shared/failure";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// GET /api/v1/me/keys — the account's API keys, for the Developer tab: never
// a key itself. Making one is /api/admin/api-keys, which takes only a
// signed-in browser.
export async function GET(req: Request) {
  const auth = await authenticateAgent(req, "read");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  if (!isThePerson(auth)) return agentJson({ error: "See API keys in Markbase, under Developer." }, 403);
  try {
    const body: MeKeys = { keys: await accountKeys(auth.ownerId) };
    return agentJson(body);
  } catch (err) {
    return answerFailure("me/keys", err, { headers: CORS_HEADERS });
  }
}
