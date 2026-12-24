import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { AgentQuestion, LocalAgentId } from "@markbase/shared/agents";
import type { Json } from "@markbase/shared/json";
import { withToolPath } from "../mcp-install";

// What every agent's file here is made of: how a program is found and run,
// and the shape each agent fills in.

/** An agent's program, found on this computer and ready to be asked. */
export interface FoundProgram {
  command: string;
  version: string | null;
}

/** One agent, as this computer runs it. Each agent has a file of its own that says how. */
export interface AgentProgram {
  id: LocalAgentId;
  /** Where its program may be, best first: names for the PATH, or full paths. */
  commands: readonly string[];
  /** Asks a program whether it is new enough: these arguments print help that mentions `flag`. */
  needs: { help: readonly string[]; flag: string };
  /** Why it cannot be used as it is signed in, or null when it can. Never reads or returns the sign-in itself. */
  signInProblem(command: string): Promise<string | null>;
  /** Ask one question. Throws an AgentError when there is no answer. */
  ask(command: string, question: AgentQuestion, signal?: AbortSignal): Promise<Json>;
}

/** An agent gave no answer. The message is for a person. */
export class AgentError extends Error {
  /** It will not answer another question either. */
  readonly useless: boolean;
  constructor(message: string, useless = false) {
    super(message);
    this.useless = useless;
  }
}

/** How long one question may take. */
export const LONGEST_MS = 20 * 60_000;
const QUICK_MS = 20_000;

/**
 * Settings that would send an agent to an API key, or to another company's
 * servers, in place of the plan the person signed in with. A shell or a login
 * script may have set them for something else. Markbase's own key is no agent's to have.
 */
const BILLED_ELSEWHERE = /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_USE_\w+|OPENAI_(API_KEY|BASE_URL)|CODEX_API_KEY|CURSOR_API_KEY|MARKBASE_API_KEY)$/;

/** The environment an agent runs in: the person's, able to find their tools, with nothing that bills an API key. */
export function agentEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return withToolPath(Object.fromEntries(Object.entries(env).filter(([name]) => !BILLED_ELSEWHERE.test(name))));
}

export interface RunResult {
  out: string;
  err: string;
  /** Null when it was stopped. */
  code: number | null;
}

/** Run a program with `input` on its stdin. Documents go there, never in the arguments, where other programs could read them. */
export function run(command: string, args: readonly string[], options: { cwd?: string; input?: string; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: agentEnv() });
    const stop = () => void child.kill();
    const timer = setTimeout(stop, options.timeoutMs ?? QUICK_MS);
    options.signal?.addEventListener("abort", stop, { once: true });
    if (options.signal?.aborted) stop();
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (out += text));
    child.stderr.setEncoding("utf8").on("data", (text: string) => (err += text));
    const done = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
    };
    child.on("error", (error) => {
      done();
      reject(error);
    });
    child.on("close", (code) => {
      done();
      resolve({ out, err, code });
    });
    // A program that ends before it reads everything closes the pipe; what it printed says why.
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}

/** Every place a program could be: each folder of the PATH for a name, itself for a full path. */
async function places(command: string): Promise<string[]> {
  const paths = command.includes("/") ? [command] : (agentEnv().PATH ?? "").split(delimiter).map((dir) => join(dir, command));
  const found = await Promise.all(paths.map((path) => access(path, constants.X_OK).then(() => path, () => null)));
  return found.filter((path) => path !== null);
}

/**
 * The first copy of an agent's program that is new enough. A computer often
 * has several, and the first on the PATH may be an old one. "old" when there
 * are only old ones, null when there is none.
 */
export async function findProgram(agent: AgentProgram): Promise<FoundProgram | "old" | null> {
  let old = false;
  for (const name of agent.commands) {
    for (const command of await places(name)) {
      const help = await run(command, agent.needs.help).catch(() => null);
      if (!help || !`${help.out}${help.err}`.includes(agent.needs.flag)) {
        old = true;
        continue;
      }
      const version = await run(command, ["--version"]).catch(() => null);
      return { command, version: version?.out.trim().split("\n")[0]?.slice(0, 100) || null };
    }
  }
  return old ? "old" : null;
}

/** Why a program ended without an answer, from what it printed. */
export function endedWithout(name: string, result: RunResult): AgentError {
  const why = result.code === null ? "It took too long, or was stopped." : (result.err.trim() || result.out.trim()).slice(-300);
  return new AgentError(`${name} gave no answer. ${why}`.trim());
}
