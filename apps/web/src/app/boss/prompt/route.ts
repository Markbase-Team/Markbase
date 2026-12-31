import { bossPrompt } from "@/lib/boss";
import { instanceUrl } from "@/lib/instance-url";

// The prompt as plain text, for an AI that is told to read this address: the
// one line on every picture, short enough to type from a screenshot.
export async function GET() {
  return new Response(bossPrompt(await instanceUrl()), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
