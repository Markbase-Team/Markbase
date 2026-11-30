import { CORS_HEADERS, agentJson, authenticateAgent, preflight } from "@/lib/agent-auth";
import { answerFailure } from "@markbase/shared/failure";
import { markConnectModalSeen } from "@markbase/docs/server";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// POST /api/v1/me/connect-modal — the "Connect an agent" modal has been shown
// to this account, so it is not shown again (on any device). GET
// /api/v1/me/profile reports it as `connect_modal_seen`.
export async function POST(req: Request) {
  const auth = await authenticateAgent(req, "write");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  try {
    return agentJson(await markConnectModalSeen(auth.ownerId));
  } catch (e) {
    return answerFailure("me connect-modal", e, { headers: CORS_HEADERS });
  }
}
