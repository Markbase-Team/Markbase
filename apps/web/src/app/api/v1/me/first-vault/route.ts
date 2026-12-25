import { CORS_HEADERS, agentJson, authenticateAgent, preflight } from "@/lib/agent-auth";
import { answerFailure } from "@markbase/shared/failure";
import { ensureFirstVault } from "@markbase/docs/server";
import { recordFunnelEvent } from "@markbase/server/analytics/funnel/events-store";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// POST /api/v1/me/first-vault — make sure this account has a vault, creating
// "My Vault" with its first documents in it when it has none. The website calls
// it for a new account, which is shown what Markbase does before it is asked
// anything. An account with a vault is left as it is, so calling again is safe.
export async function POST(req: Request) {
  const auth = await authenticateAgent(req, "write");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  try {
    const { vault, created } = await ensureFirstVault(auth.ownerId);
    // For the onboarding funnel's "Has a vault": nobody pressed Create here.
    if (created) await recordFunnelEvent(auth.ownerId, { name: "vault.provision", source: "web", props: {} });
    return agentJson({ vault, created }, created ? 201 : 200);
  } catch (e) {
    return answerFailure("me first-vault", e, { headers: CORS_HEADERS });
  }
}
