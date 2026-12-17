import { agentJson, authenticateAgent, preflight } from "@/lib/agent-auth";
import { partnerFor } from "@markbase/server/partners";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// GET /api/v1/me/partner: the partner that sent the caller's account, and what
// it gets (@markbase/shared/partners). The dashboard shows the perk from it.
export async function GET(req: Request) {
  const auth = await authenticateAgent(req, "read");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  return agentJson(await partnerFor(auth.ownerId));
}
