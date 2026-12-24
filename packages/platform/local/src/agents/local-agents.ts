import { AGENT_NAMES, type AgentQuestion, type LocalAgent, type LocalAgentId } from "@markbase/shared/agents";
import type { Json } from "@markbase/shared/json";
import { claudeCode } from "./claude-code";
import { codex } from "./codex";
import { AgentError, findProgram, type AgentProgram } from "./program";

// The agents on this computer, all asked the same way: find them, then put a
// question to one. Each is the person's own program, unchanged, on the plan
// they signed it in with; their sign-in is never read, copied or stored.
// A new agent is one file that fills in AgentProgram, and a line here.

const PROGRAMS: { readonly [id in LocalAgentId]: AgentProgram } = { "claude-code": claudeCode, codex };

export interface LocalAgents {
  /** Every agent on this computer, with what is wrong with one that cannot be used. */
  find(): Promise<LocalAgent[]>;
  /** Put a question to one. Throws an AgentError when it gives no answer. */
  ask(agent: LocalAgentId, question: AgentQuestion, signal?: AbortSignal): Promise<Json>;
}

/** Look for one agent. Null when it is not on this computer. */
async function look(program: AgentProgram): Promise<{ agent: LocalAgent; command: string | null } | null> {
  const found = await findProgram(program);
  if (!found) return null;
  if (found === "old") return { agent: { agent: program.id, version: null, problem: "Needs an update" }, command: null };
  const agent = { agent: program.id, version: found.version };
  try {
    const problem = await program.signInProblem(found.command);
    return { agent: { ...agent, problem, ...(problem && { signIn: true }) }, command: found.command };
  } catch {
    return { agent: { ...agent, problem: "Did not start" }, command: found.command };
  }
}

export function localAgents(programs: readonly AgentProgram[] = Object.values(PROGRAMS)): LocalAgents {
  const commands = new Map<LocalAgentId, string>();
  return {
    async find() {
      const found = (await Promise.all(programs.map(look))).filter((f) => f !== null);
      commands.clear();
      for (const { agent, command } of found) if (command) commands.set(agent.agent, command);
      return found.map((f) => f.agent);
    },
    async ask(id, question, signal) {
      const program = programs.find((p) => p.id === id);
      const command = commands.get(id);
      if (!program || !command) throw new AgentError("That agent is not on this computer.");
      try {
        return await program.ask(command, question, signal);
      } catch (e) {
        if (e instanceof AgentError) throw e;
        throw new AgentError(`${AGENT_NAMES[id]} did not start. ${(e as Error).message}`);
      }
    },
  };
}
