// Grok Bot, xAI's agent that runs in the cloud. Its tasks wait in its inbox in
// Markbase. A webhook of one of its routines tells it that there is one, and it
// opens and answers it with Markbase added to it as a connector. Safe to import
// from a page.

/** Its id on Marknet, and its name to a person. */
export const GROK_BOT = { id: "grok-bot", name: "Grok Bot" } as const;

/** Whose servers a routine's webhook may be on. We send the key there, and nowhere else. */
const HOSTS = ["cursor.sh", "cursor.com", "grok.com", "x.ai"];

/** Is this the address of a Grok Bot webhook? */
export function isGrokBotHook(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return url.protocol === "https:" && !url.port && !url.username && !url.password && HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
}

/** What the person sends Grok Bot, so that it makes the routine. */
export const GROK_BOT_ROUTINE = `Create a routine named "Markbase inbox" that starts from a webhook. Each call means that a task waits in your Markbase inbox. In every run:
1. Call the Markbase tool docs_openTask with \`task\` and \`code\` from the webhook's body. If there is no body, call it with nothing. It gives you the task and marks it as begun. If it says to stop, stop.
2. Do the task. Open the Markbase documents it links to with the Markbase tools.
3. Call docs_answerTask with that \`task\` and the \`attempt\` it gave you, your whole answer in \`text\`, and \`state\` "done". If you could not do it, use "failed" and say why. If you need to know something first, use "question" and end the run.
Always finish with step 3: what you write in this chat does not reach Markbase. Then tell me where to copy the webhook's URL and key.`;

/** GET /api/v1/agent/grok-bot */
export interface GrokBotConnection {
  connected: boolean;
}
