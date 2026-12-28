import { agentJson, authenticateAgent, CORS_HEADERS, isThePerson, preflight } from "@/lib/agent-auth";
import { accountKeys, deleteApiKey } from "@markbase/server/api-keys";
import { answerFailure } from "@markbase/shared/failure";

export const runtime = "nodejs";

export function OPTIONS() {
  return preflight();
}

// DELETE /api/v1/me/keys/:id — remove one of the keys GET /me/keys lists. It
// stops working at once. An app's own sign-in is not in that list, so it is
// not removed here.
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateAgent(req, "write");
  if (!auth.ok) return agentJson({ error: auth.error }, auth.status);
  if (!isThePerson(auth)) return agentJson({ error: "Remove API keys from Markbase, under Developer." }, 403);
  const { id } = await params;
  try {
    const keys = await accountKeys(auth.ownerId);
    if (!keys.some((key) => key.id === id)) return agentJson({ error: "No such key." }, 404);
    await deleteApiKey(id, auth.ownerId);
    return agentJson({ id, removed: true });
  } catch (err) {
    return answerFailure("me/keys remove", err, { headers: CORS_HEADERS });
  }
}
