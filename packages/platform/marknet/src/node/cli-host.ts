import { spawn } from "node:child_process";
import type { AgentHost, RunResult } from "./connector";
import type { ToolAccess } from "./tool-server";

// Runs Claude Code and Codex by their own command lines, as the person set them
// up: their sign-in, their settings, their permissions.

interface Invocation {
  command: string;
  args: string[];
  env: { [name: string]: string };
  read(out: string): RunResult;
}

/** The token goes in the environment, where other programs' lists of commands do not show it. */
const TOKEN = "MARKNET_TOKEN";

const lines = (out: string): { [key: string]: unknown }[] =>
  out.split("\n").flatMap((line) => {
    try {
      const value: unknown = JSON.parse(line);
      return value && typeof value === "object" ? [value as { [key: string]: unknown }] : [];
    } catch {
      return [];
    }
  });

const AGENTS: { [agent: string]: (prompt: string, resume: string | null, tools: ToolAccess) => Invocation } = {
  claude: (prompt, resume, tools) => ({
    command: "claude",
    args: [
      "-p",
      ...(resume ? ["--resume", resume] : []),
      "--output-format",
      "json",
      "--mcp-config",
      JSON.stringify({ mcpServers: { [tools.name]: { type: "http", url: tools.url, headers: { Authorization: `Bearer \${${TOKEN}}` } } } }),
      "--allowedTools",
      ["send", "read", "closing_note"].map((tool) => `mcp__${tools.name}__${tool}`).join(),
      "--",
      prompt,
    ],
    env: { [TOKEN]: tools.token },
    read(out) {
      const end = lines(out).findLast((l) => l.type === "result");
      const said = typeof end?.result === "string" ? end.result : "";
      return { said, conversation: typeof end?.session_id === "string" ? end.session_id : null, ...((!end || end.is_error === true) && { failed: said || "Claude ended without an answer." }) };
    },
  }),
  codex: (prompt, resume, tools) => ({
    command: "codex",
    args: [
      "exec",
      "--json",
      "--skip-git-repo-check",
      "-c",
      `mcp_servers.${tools.name}.url=${JSON.stringify(tools.url)}`,
      "-c",
      `mcp_servers.${tools.name}.bearer_token_env_var=${JSON.stringify(TOKEN)}`,
      "-c",
      `mcp_servers.${tools.name}.default_tools_approval_mode="approve"`,
      ...(resume ? ["resume", resume] : []),
      "--",
      prompt,
    ],
    env: { [TOKEN]: tools.token },
    read(out) {
      const events = lines(out);
      const thread = events.find((e) => e.type === "thread.started")?.thread_id;
      const said = events.flatMap((e) => {
        const item = (e.type === "item.completed" ? e.item : null) as { type?: string; text?: string } | null;
        return item?.type === "agent_message" && item.text ? [item.text] : [];
      });
      const failed = events.findLast((e) => e.type === "turn.failed") as { error?: { message?: string } } | undefined;
      const finished = events.some((e) => e.type === "turn.completed");
      return { said: said.at(-1) ?? "", conversation: typeof thread === "string" ? thread : null, ...((failed || !finished) && { failed: failed?.error?.message ?? "Codex ended without an answer." }) };
    },
  }),
};

export const CLI_AGENTS = Object.keys(AGENTS);

/** Ask an agent once, and read its answer. */
export function askAgent(agent: string, { cwd, prompt, resume, tools, signal }: { cwd: string; prompt: string; resume: string | null; tools: ToolAccess; signal?: AbortSignal }): Promise<RunResult> {
  const { command, args, env, read } = AGENTS[agent](prompt, resume, tools);
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], signal });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-2_000)));
    child.on("error", (e) => resolve({ said: "", conversation: null, failed: `${command} could not be run: ${e.message}` }));
    child.on("close", () => {
      const result = read(out);
      if (result.failed && err.trim()) console.error(`${command}: ${err.trim()}`);
      resolve(result);
    });
  });
}

/** Every agent works in `cwd`. `deliver` brings an answer to the conversation that waits for it. */
export function cliHost({ cwd, deliver }: { cwd: string; deliver: AgentHost["deliver"] }): AgentHost {
  return { run: ({ agent, prompt, resume, tools, signal }) => askAgent(agent, { cwd, prompt, resume, tools, signal }), deliver };
}
