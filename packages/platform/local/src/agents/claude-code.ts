import { AGENT_NAMES, type AgentQuestion } from "@markbase/shared/agents";
import { isJsonObject, type Json, type JsonObject } from "@markbase/shared/json";
import { API_KEY_PROBLEM, inEmptyFolder, signInWith } from "./folder";
import { AgentError, endedWithout, LONGEST_MS, run, type AgentProgram } from "./program";

const NAME = AGENT_NAMES["claude-code"];

/**
 * Claude Code, as one `claude -p` for each question: no tools, no MCP
 * servers, and none of the person's own instructions or hooks. It can read
 * the question and answer, and nothing else.
 */
export const claudeCode: AgentProgram = {
  id: "claude-code",
  commands: ["claude"],
  needs: { help: ["--help"], flag: "--safe-mode" },

  async signInProblem(command) {
    const { out } = await run(command, ["auth", "status", "--json"]);
    let status: Json;
    try {
      status = JSON.parse(out) as Json;
    } catch {
      return signInWith("claude auth login");
    }
    if (!isJsonObject(status) || status.loggedIn !== true) return signInWith("claude auth login");
    return status.authMethod === "claude.ai" ? null : API_KEY_PROBLEM;
  },

  async ask(command, question: AgentQuestion, signal) {
    const args = [
      "-p",
      "--output-format", "json",
      "--json-schema", JSON.stringify(question.schema),
      "--system-prompt", question.system,
      "--model", "opus",
      "--effort", question.effort,
      "--tools", "",
      "--safe-mode",
      "--strict-mcp-config",
      "--no-session-persistence",
    ];
    const result = await inEmptyFolder({}, (cwd) => run(command, args, { cwd, input: question.prompt, timeoutMs: LONGEST_MS, signal }));
    let answer: Json;
    try {
      answer = JSON.parse(result.out) as Json;
    } catch {
      throw endedWithout(NAME, result);
    }
    const said: JsonObject = isJsonObject(answer) ? answer : {};
    if (said.is_error) throw new AgentError(`${NAME}: ${typeof said.result === "string" ? said.result : "the request failed."}`);
    if (said.structured_output === undefined) throw new AgentError(`${NAME} answered with something other than what was asked for.`);
    return said.structured_output;
  },
};
