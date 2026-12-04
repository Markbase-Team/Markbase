import { agentJson, authenticateAgent, preflight } from "@/lib/agent-auth";
import { flagsFor } from "@markbase/server/flags";
import type { MeFlags } from "@markbase/shared/flags";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// GET /api/v1/me/flags — the feature flags on for the caller. The app hides a
// flagged surface until this names it; see @markbase/shared/flags.
export async function GET(req: Request) {
  const auth = await authenticateAgent(req, "read");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  const body: MeFlags = { flags: await flagsFor(auth.ownerId) };
  return agentJson(body);
}
