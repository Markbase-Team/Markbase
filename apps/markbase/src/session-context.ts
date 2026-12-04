import { CONTEXT_REQUEST_HEADER } from "@markbase/shared/analytics/user-analytics";
import { parseVaultOverviewSource, vaultOverview } from "@markbase/shared/docs/onboarding";
import type { Json } from "@markbase/shared/json";
import { loadConfig } from "./config";

// `markbase session-context --agent claude|codex|cursor`: what an agent's
// session-start hook runs, so a new session knows which vaults and documents
// the person has before it is asked about earlier work. It prints the same
// line the MCP server puts in its instructions (vaultOverview), in the shape
// each agent reads:
//
//   Claude Code, Codex  {"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"…"}}
//   Cursor              {"additional_context":"…"}
//
// A hook must never slow or break a session. So it waits a short while at
// most, prints `{}` when it has nothing to say (signed out, offline, too slow,
// no vaults), and always exits 0.

export type ContextAgent = "claude" | "codex" | "cursor";

/** How long a session start waits for the overview before going without it. */
export const SESSION_CONTEXT_WAIT_MS = 2000;

/** The agent a hook named, or Claude Code when it named none it knows. */
export function contextAgentOf(argv: string[]): ContextAgent {
  const i = argv.indexOf("--agent");
  const named = i >= 0 ? argv[i + 1] : undefined;
  return named === "codex" || named === "cursor" ? named : "claude";
}

/** What the hook prints: the line in the agent's own shape, or `{}` for nothing. */
export function sessionContextOutput(agent: ContextAgent, line: string | null): string {
  if (!line) return "{}";
  if (agent === "cursor") return JSON.stringify({ additional_context: line });
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: line } });
}

export interface SessionContextDeps {
  config: () => { appUrl: string; apiKey: string };
  fetch: (url: string, init: { headers: { [name: string]: string }; signal: AbortSignal }) => Promise<{
    ok: boolean;
    json: () => Promise<Json>;
  }>;
  write: (text: string) => void;
  waitMs: number;
}

const DEFAULT_DEPS: SessionContextDeps = {
  config: loadConfig,
  fetch: async (url, init) => {
    const res = await fetch(url, init);
    // The answer's shape is checked by parseVaultOverviewSource.
    return { ok: res.ok, json: async () => (await res.json()) as Json };
  },
  write: (text) => process.stdout.write(text),
  waitMs: SESSION_CONTEXT_WAIT_MS,
};

/** The account's overview line, or null when it cannot be had in time. */
export async function fetchOverview(deps: Pick<SessionContextDeps, "config" | "fetch" | "waitMs">): Promise<string | null> {
  try {
    const { appUrl, apiKey } = deps.config();
    if (!apiKey) return null;
    const res = await deps.fetch(`${appUrl}/api/v1/docs/start`, {
      headers: { Authorization: `Bearer ${apiKey}`, [CONTEXT_REQUEST_HEADER]: "1" },
      signal: AbortSignal.timeout(deps.waitMs),
    });
    if (!res.ok) return null;
    const source = parseVaultOverviewSource(await res.json());
    return source ? vaultOverview(source) : null;
  } catch {
    return null;
  }
}

export async function runSessionContext(argv: string[], deps: SessionContextDeps = DEFAULT_DEPS): Promise<void> {
  // How a hook installer asks whether this CLI has the command at all: an
  // older one exits non-zero on it, and must not be given the hook.
  if (argv.includes("--check")) {
    deps.write("session-context\n");
    return;
  }
  const agent = contextAgentOf(argv);
  deps.write(`${sessionContextOutput(agent, await fetchOverview(deps))}\n`);
}
