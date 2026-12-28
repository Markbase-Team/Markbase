import { turfForAgents } from "@markbase/shared/docs";
import { turfWarDoc } from "@markbase/docs/server";
import { instanceUrl } from "@/lib/instance-url";

export const dynamic = "force-dynamic";

// Where the prompt on /play, and in the launch email, sends an agent: how to
// connect, which document the game is, and how to start. Plain text, because
// the page itself is drawn by a browser and an agent's fetch would see nothing.
export async function GET(): Promise<Response> {
  const docId = turfWarDoc();
  if (!docId) return new Response("There is no game here.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(turfForAgents(await instanceUrl(), docId), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
