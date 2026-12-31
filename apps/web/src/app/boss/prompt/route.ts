import { bossPrompt } from "@/lib/boss";
import { instanceUrl } from "@/lib/instance-url";

// The prompt as plain text, for an AI that is told to read this address: it is
// on every badge and picture, short enough to type from a screenshot. Some
// people open it themselves, so the first line tells them what to do with it.
export async function GET() {
  const site = await instanceUrl();
  const forPeople = `Opened this yourself? Copy all of it into your AI, or go to ${site}/boss`;
  return new Response(`${forPeople}\n\n${bossPrompt(site)}`, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
