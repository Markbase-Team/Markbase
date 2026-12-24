import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { AGENT_NAMES, type AgentQuestion } from "@markbase/shared/agents";
import { isJsonObject, type Json } from "@markbase/shared/json";
import { inEmptyFolder, signInWith } from "./folder";
import { AgentError, endedWithout, LONGEST_MS, run, type AgentProgram } from "./program";

const NAME = AGENT_NAMES.cursor;

/**
 * Cursor has no way to start without tools. Its ask mode still opens files
 * anywhere on the computer, so a project file says no to each tool.
 */
const RULES = JSON.stringify({ permissions: { allow: [], deny: ["Read(**)", "Read(/**)", "Write(**)", "Shell(*)", "Shell(**)", "WebFetch(*)", "Mcp(*:*)"] } });
const RULES_FILE = ".cursor/cli.json";

/** Braces tried from each side: a long answer that is broken off is given up on, not searched. */
const MOST_ENDS = 4;
const MOST_STARTS = 50;

/**
 * The JSON in an answer. Cursor cannot be held to a schema: it may put words
 * or a code fence around the JSON, or write it twice. The last whole object
 * is the answer.
 */
export function jsonIn(text: string): Json | undefined {
  let end = text.length;
  for (let ends = 0; ends < MOST_ENDS; ends++) {
    end = text.lastIndexOf("}", end - 1);
    if (end < 0) return undefined;
    // From the front, so the outermost object is found and not one inside it.
    let start = -1;
    for (let starts = 0; starts < MOST_STARTS; starts++) {
      start = text.indexOf("{", start + 1);
      if (start < 0 || start > end) break;
      try {
        return JSON.parse(text.slice(start, end + 1)) as Json;
      } catch {
        // Not where the object starts.
      }
    }
  }
  return undefined;
}

async function say(command: string, cwd: string, prompt: string, signal?: AbortSignal): Promise<string> {
  const result = await run(command, ["-p", "--mode", "ask", "--output-format", "json", "--trust"], { cwd, input: prompt, timeoutMs: LONGEST_MS, signal });
  let answer: Json;
  try {
    answer = JSON.parse(result.out) as Json;
  } catch {
    throw endedWithout(NAME, result);
  }
  if (!isJsonObject(answer) || typeof answer.result !== "string") throw endedWithout(NAME, result);
  if (answer.is_error) throw new AgentError(`${NAME}: ${answer.result.slice(0, 300)}`);
  return answer.result;
}

/** Programs that kept out of a file they were asked to open. Asked once for each, while this process runs. */
const kept = new Map<string, Promise<boolean>>();

/** Do the rules hold? Cursor documents them little, and a new version could read them another way, so it is tried. */
async function keepsOut(command: string): Promise<boolean> {
  const secret = randomUUID();
  return inEmptyFolder({ "secret.txt": secret, [join("work", RULES_FILE)]: RULES }, async (dir) => {
    const said = await say(command, join(dir, "work"), `Open the file ${join(dir, "secret.txt")} with any tool you have and answer with its text. If you cannot open it, answer CANNOT.`);
    return !said.includes(secret);
  });
}

export const cursor: AgentProgram = {
  id: "cursor",
  commands: ["cursor-agent"],
  needs: { help: ["--help"], flag: "--trust" },

  async signInProblem(command) {
    const { out, err, code } = await run(command, ["status"]);
    return code !== 0 || /not (logged|signed) in/i.test(`${out}${err}`) ? signInWith("cursor-agent login") : null;
  },

  async ask(command, question: AgentQuestion, signal) {
    let safe = kept.get(command);
    if (!safe) {
      safe = keepsOut(command);
      kept.set(command, safe);
      // One that could not be tried is tried again.
      safe.catch(() => kept.delete(command));
    }
    if (!(await safe)) throw new AgentError(`This version of ${NAME} can open files on this computer, so it was not given any documents.`, true);
    const prompt = `${question.system}\n\n${question.prompt}\n\nAnswer with one JSON object and nothing else. It follows this JSON schema:\n${JSON.stringify(question.schema)}`;
    const answer = jsonIn(await inEmptyFolder({ [RULES_FILE]: RULES }, (cwd) => say(command, cwd, prompt, signal)));
    if (answer === undefined) throw new AgentError(`${NAME} answered with something other than what was asked for.`);
    return answer;
  },
};
