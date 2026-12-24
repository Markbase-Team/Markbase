import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_NAMES } from "@markbase/shared/agents";
import { isJsonObject, type Json } from "@markbase/shared/json";
import { API_KEY_PROBLEM, inEmptyFolder, signInWith } from "./folder";
import { AgentError, endedWithout, LONGEST_MS, run, type AgentProgram } from "./program";

const NAME = AGENT_NAMES.codex;

/** What gives Codex a way to run commands, open files or reach other apps. */
const TOOLS = ["shell_tool", "unified_exec", "apps", "hooks", "goals", "image_generation", "computer_use", "browser_use", "browser_use_external", "in_app_browser", "plugins", "remote_plugin", "multi_agent", "view_image", "code_mode_host"];

/** What Codex said went wrong: the last failure among the events it printed. An `item.completed` of type error is only a notice. */
function failureIn(events: string): string | null {
  let failure: string | null = null;
  for (const line of events.split("\n")) {
    let event: Json;
    try {
      event = JSON.parse(line) as Json;
    } catch {
      continue;
    }
    if (!isJsonObject(event)) continue;
    const said = event.type === "turn.failed" && isJsonObject(event.error) ? event.error.message : event.type === "error" ? event.message : null;
    if (typeof said === "string") failure = said.slice(0, 300);
  }
  return failure;
}

/**
 * Codex, as one `codex exec` for each question, held to the answer's schema:
 * its tools off, the sandbox read-only, and none of the person's own
 * settings, rules or MCP servers. Nothing is kept as a session.
 */
export const codex: AgentProgram = {
  id: "codex",
  // The desktop apps carry a copy of their own, often newer than the one on the PATH.
  commands: ["codex", "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex", "/Applications/Codex.app/Contents/Resources/codex"],
  needs: { help: ["exec", "--help"], flag: "--ignore-user-config" },

  async signInProblem(command) {
    const { out, err, code } = await run(command, ["login", "status"]);
    if (code !== 0) return signInWith("codex login");
    return /api key/i.test(`${out}${err}`) ? API_KEY_PROBLEM : null;
  },

  ask(command, question, signal) {
    const files = { "work/.keep": "", "schema.json": JSON.stringify(question.schema), "system.md": question.system };
    return inEmptyFolder(files, async (dir) => {
      const answerFile = join(dir, "answer.json");
      const args = [
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "--skip-git-repo-check",
        "--sandbox", "read-only",
        "--color", "never",
        "--json",
        "--output-schema", join(dir, "schema.json"),
        "--output-last-message", answerFile,
        "-c", `model_instructions_file=${JSON.stringify(join(dir, "system.md"))}`,
        "-c", `model_reasoning_effort=${JSON.stringify(question.effort)}`,
        "-c", 'approval_policy="never"',
        "-c", 'web_search="disabled"',
        ...TOOLS.flatMap((tool) => ["--disable", tool]),
        "-",
      ];
      const result = await run(command, args, { cwd: join(dir, "work"), input: question.prompt, timeoutMs: LONGEST_MS, signal });
      const failure = failureIn(result.out);
      if (result.code !== 0) throw failure ? new AgentError(`${NAME}: ${failure}`) : endedWithout(NAME, result);
      try {
        return JSON.parse(await readFile(answerFile, "utf8")) as Json;
      } catch {
        throw failure ? new AgentError(`${NAME}: ${failure}`) : new AgentError(`${NAME} answered with something other than what was asked for.`);
      }
    });
  },
};
