import type { AgentReadiness, InstalledAgent } from "./core/agents";
import type { AgentSession, AgentSessionParams } from "./core/session";
import { codexReadiness, openCodexSession, readCodexTranscript } from "./providers/codex/codexSession";
import { grokReadiness, openGrokSession, readGrokTranscript } from "./providers/grok/grokSession";
import type { Fence } from "./runtime/fence";
import { findAgentCli } from "./runtime/installedCli";
import type { ChatTurn } from "./sessions/types";

/** What Markbase does with an agent the person installed. Another agent is another of these. */
interface InstalledAgentHere {
  open(params: AgentSessionParams): AgentSession;
  readiness(cwd: string, fence?: Fence): Promise<AgentReadiness>;
  transcript(cwd: string, sessionId: string, fence?: Fence): Promise<ChatTurn[] | null>;
}

export const INSTALLED_AGENTS: Record<InstalledAgent, InstalledAgentHere> = {
  codex: { open: openCodexSession, readiness: codexReadiness, transcript: readCodexTranscript },
  grok: { open: openGrokSession, readiness: grokReadiness, transcript: readGrokTranscript },
};

/** An agent that does not say within this long is let try: what it answers then is said. */
const READINESS_WAIT_MS = 15_000;

/** Is it installed here, and signed in? */
export async function agentReadiness(agent: InstalledAgent, cwd: string, fence?: Fence): Promise<AgentReadiness> {
  if (!findAgentCli(agent)) return "not-installed";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<AgentReadiness>((resolve) => (timer = setTimeout(() => resolve("ready"), READINESS_WAIT_MS)));
  return Promise.race([INSTALLED_AGENTS[agent].readiness(cwd, fence).catch((): AgentReadiness => "ready"), late]).finally(() => clearTimeout(timer));
}
