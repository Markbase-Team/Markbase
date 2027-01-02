/**
 * The agents a person can chat with beside their documents, on their own
 * machine. Each runs with the account they are signed in to there. Safe to
 * import from a page: what starts one is in ../installed-agents.ts.
 */
export const CHAT_AGENTS = ["claude", "codex", "grok"] as const;
export type ChatAgent = (typeof CHAT_AGENTS)[number];

export function isChatAgent(v: unknown): v is ChatAgent {
  return CHAT_AGENTS.some((a) => a === v);
}

export const CHAT_AGENT_NAMES: Record<ChatAgent, string> = { claude: "Claude", codex: "Codex", grok: "Grok" };

/** The agents that are the person's own installation; Claude ships with the app. */
export type InstalledAgent = Exclude<ChatAgent, "claude">;

/** What to run to install it: the makers' own npm packages. */
export const INSTALL_COMMANDS: Record<InstalledAgent, string> = {
  codex: "npm install -g @openai/codex",
  grok: "npm install -g @xai-official/grok",
};

/** Whether an agent can be asked something here, and what is missing when it cannot. */
export type AgentReadiness = "ready" | "signed-out" | "outdated" | "not-installed";
