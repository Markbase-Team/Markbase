import { agentJson, authenticateAgent, CORS_HEADERS, preflight } from "@/lib/agent-auth";
import { DESKTOP_KEY_NAME, disconnectAgent } from "@markbase/server/api-keys";
import { answerFailure } from "@markbase/shared/failure";
import { isAgentId } from "@markbase/shared/connect-links";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// DELETE /api/v1/me/agents/:agent — disconnect an agent from the caller's
// account: every key it holds stops working. Only the person does this, from
// the Connections tab (signed in, or through the desktop app's own key); an
// agent's key cannot disconnect another agent, or itself.
export async function DELETE(req: Request, { params }: { params: Promise<{ agent: string }> }) {
  const auth = await authenticateAgent(req, "write");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  if (auth.via === "api_key" && !auth.key.name.startsWith(DESKTOP_KEY_NAME)) {
    return agentJson({ error: "Disconnect agents from Markbase, under Connections." }, 403);
  }
  const { agent } = await params;
  if (!isAgentId(agent)) return agentJson({ error: "No such agent." }, 404);
  try {
    const removed = await disconnectAgent(auth.ownerId, agent);
    return agentJson({ agent, removed });
  } catch (err) {
    return answerFailure("me/agents disconnect", err, { headers: CORS_HEADERS });
  }
}
