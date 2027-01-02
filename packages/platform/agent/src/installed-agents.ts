import type { AgentReadiness, InstalledAgent } from "./core/agents";
import type { AgentModels } from "./core/models";
import type { AgentSession, AgentSessionParams } from "./core/session";
import { updateCodex } from "./providers/codex/codexCli";
import { codexReadiness, openCodexSession, readCodexModels, readCodexTranscript } from "./providers/codex/codexSession";
import { grokReadiness, openGrokSession, readGrokModels, readGrokTranscript } from "./providers/grok/grokSession";
import type { ChatTurn } from "./sessions/types";

/** What Markbase does with an agent the person installed. Another agent is another of these. */
interface InstalledAgentHere {
  open(params: AgentSessionParams): AgentSession | Promise<AgentSession>;
  readiness(cwd: string): Promise<AgentReadiness>;
  /** The models it offers, as it lists them itself. */
  models(cwd: string): Promise<AgentModels>;
  transcript(cwd: string, sessionId: string): Promise<ChatTurn[] | null>;
  /** For one that can be "outdated". Throws with what to tell the person. */
  update?(): Promise<void>;
}

export const INSTALLED_AGENTS: Record<InstalledAgent, InstalledAgentHere> = {
  codex: { open: openCodexSession, readiness: codexReadiness, models: readCodexModels, transcript: readCodexTranscript, update: updateCodex },
  grok: { open: openGrokSession, readiness: grokReadiness, models: readGrokModels, transcript: readGrokTranscript },
};

/** An agent that does not say within this long is let try: what it answers then is said. */
const READINESS_WAIT_MS = 15_000;

/** Is it installed here, new enough, and signed in? */
export async function agentReadiness(agent: InstalledAgent, cwd: string): Promise<AgentReadiness> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<AgentReadiness>((resolve) => (timer = setTimeout(() => resolve("ready"), READINESS_WAIT_MS)));
  return Promise.race([INSTALLED_AGENTS[agent].readiness(cwd).catch((): AgentReadiness => "ready"), late]).finally(() => clearTimeout(timer));
}
