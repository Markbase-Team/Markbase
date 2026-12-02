import { agentJson, authenticateAgent, preflight } from "@/lib/agent-auth";
import { connectedAgents } from "@markbase/server/api-keys";
import type { MeAgents } from "@markbase/shared/connect-links";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// GET /api/v1/me/agents — the agents connected to the caller's account, for
// the Connections tab and the rail's mark when there are none.
export async function GET(req: Request) {
  const auth = await authenticateAgent(req, "read");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  const body: MeAgents = { agents: await connectedAgents(auth.ownerId) };
  return agentJson(body);
}
