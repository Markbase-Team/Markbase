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

/**
 * What the person sends Grok Bot, once: it adds Markbase, makes the routine
 * and says where the webhook's URL and key are. It cannot read those two
 * itself, so they are the one thing the person copies. Each task says more when
 * it is opened, so the routine is short: a link can fill in 1,000 characters.
 */
export const grokBotSetup = (mcpUrl: string): string =>
  `Set yourself up to take tasks from Markbase. First, add a custom MCP server called Markbase at ${mcpUrl} and let me sign in. ` +
  `Second, create a routine named "Markbase inbox" that starts from a webhook, with this instruction: "A task waits in your Markbase inbox. Call the Markbase tool docs_openTask with the task and code from the webhook's body, or with nothing if there is no body. If it says to stop, stop. Do the task. Then always call docs_answerTask with that task and attempt, your whole answer in text, and state done, failed (say why) or question (when you must know something first; then end the run). What you write in chat does not reach Markbase." ` +
  `Third, send me the links to that routine's Webhook URL and Webhook key.`;

/** Opens the Grok Bot app with that message written. The person sends it. */
export const grokBotSetupLink = (mcpUrl: string): string => `${GROK_BOT_PROMPT}text=${encodeURIComponent(grokBotSetup(mcpUrl))}`;

/** The start of a link that writes a message in the Grok Bot app and sends nothing (https://docs.grok.com/grok-bot/deep-links). */
export const GROK_BOT_PROMPT = "grokbot://app/v1/prompt?";

/** GET /api/v1/agent/grok-bot */
export interface GrokBotConnection {
  /** When Grok Bot, as far as we can tell, signed in to Markbase. A guess until it opens a task. */
  signedIn: string | null;
  /**
   * What came of its webhook since it was pasted: "none" is pasted yet; the
   * first task is "sent", then "opened"; "silent" is that nothing came back.
   * Only "answered" shows that all of it works.
   */
  reach: "none" | "sent" | "opened" | "silent" | "answered";
}

/**
 * May this sign-in be Grok Bot's? Its connectors are kept on Cursor's servers,
 * and sign in under that name. Cursor's own editor says what it is with its
 * first call, which makes its provider known; Grok Bot's is known from the
 * first task it opens.
 */
export const maybeGrokBot = ({ name, provider }: { name: string; provider: string }): boolean => (provider === "unknown" && /^(grok|cursor)\b/i.test(name)) || (provider === "grok" && /^cursor\b/i.test(name));
