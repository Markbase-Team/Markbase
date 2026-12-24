import { existsSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { delimiter, dirname } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentQuestion } from "@markbase/shared/agents";
import type { JsonObject } from "@markbase/shared/json";
import { localAgents } from "../src/agents";
import { claudeCode } from "../src/agents/claude-code";
import { codex } from "../src/agents/codex";
import { cursor, jsonIn } from "../src/agents/cursor";
import { agentEnv, findProgram, run, type AgentProgram } from "../src/agents/program";
import { fakeProgram } from "./agents-fake";

// The agents are small programs here that say what they were asked, or fail
// the way the real ones do (their output was recorded from Claude Code
// 2.1.284, Codex 0.169 and 0.180, and Cursor 2026.12.02).

const QUESTION: AgentQuestion = { system: "Be exact.", prompt: "What does it say?", schema: { type: "object" }, effort: "high" };
afterEach(() => vi.unstubAllEnvs());

describe("the environment an agent runs in", () => {
  it("has nothing that would bill an API key in place of the plan", async () => {
    for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "OPENAI_API_KEY", "CODEX_API_KEY", "CURSOR_API_KEY"]) vi.stubEnv(name, "x");
    vi.stubEnv("HTTPS_PROXY", "http://proxy");
    const env = agentEnv();
    expect(Object.keys(env).filter((n) => /ANTHROPIC|OPENAI|CODEX_API|CURSOR|CLAUDE_CODE_USE/.test(n))).toEqual([]);
    expect(env.HTTPS_PROXY).toBe("http://proxy");
    const seen = await run(await fakeProgram("x", "say(String(env.ANTHROPIC_API_KEY))"), []);
    expect(seen.out).toBe("undefined");
  });
});

describe("finding a program", () => {
  const agent = (commands: string[]): AgentProgram => ({ ...codex, commands });
  const NEW = `if (args[0] === "--version") say("codex-cli 0.180.0\\n"); else say("--ignore-user-config")`;

  it("passes over a copy that is too old for one that is not", async () => {
    const old = await fakeProgram("codex", `say("Usage: codex exec")`);
    const current = await fakeProgram("codex", NEW);
    vi.stubEnv("PATH", `${dirname(old)}${delimiter}${dirname(current)}`);
    expect(await findProgram(agent(["codex"]))).toEqual({ command: current, version: "codex-cli 0.180.0" });
    expect(await findProgram(agent([old]))).toBe("old");
    expect(await findProgram(agent([old, current]))).toMatchObject({ command: current });
    expect(await findProgram(agent(["/nowhere/codex"]))).toBeNull();
  });

  it("reports each agent with what is wrong with it", async () => {
    const claude = await fakeProgram("claude", `if (args[0] === "--version") say("2.1.284 (Claude Code)"); else if (args[0] === "auth") say({ loggedIn: true, authMethod: "claude.ai", email: "a@b.c" }); else say("--safe-mode")`);
    const out = await fakeProgram("codex", `${NEW}; if (args[0] === "login") process.exitCode = 1`);
    const old = await fakeProgram("cursor-agent", `say("nothing")`);
    const agents = localAgents([{ ...claudeCode, commands: [claude] }, { ...codex, commands: [out] }, { ...cursor, commands: [old] }]);
    expect(await agents.find()).toEqual([
      { agent: "claude-code", version: "2.1.284 (Claude Code)", problem: null },
      { agent: "codex", version: "codex-cli 0.180.0", problem: "Not signed in. Run codex login" },
      { agent: "cursor", version: null, problem: "Needs an update" },
    ]);
    await expect(agents.ask("cursor", QUESTION)).rejects.toThrow("not on this computer");
    await chmod(claude, 0o644);
    await expect(agents.ask("claude-code", QUESTION)).rejects.toThrow(/Claude Code did not start.*EACCES/);
  });
});

describe("how each is signed in", () => {
  const problem = async (agent: AgentProgram, body: string) => agent.signInProblem(await fakeProgram("x", body));
  it("Claude Code: a plan, and not an API key", async () => {
    expect(await problem(claudeCode, `say({ loggedIn: true, authMethod: "claude.ai" })`)).toBeNull();
    expect(await problem(claudeCode, `say({ loggedIn: true, authMethod: "console" })`)).toMatch(/API key/);
    expect(await problem(claudeCode, `say({ loggedIn: false }); process.exitCode = 1`)).toMatch(/claude auth login/);
    expect(await problem(claudeCode, `say("what?")`)).toMatch(/claude auth login/);
  });
  it("Codex: a plan, and not an API key", async () => {
    expect(await problem(codex, `console.error("Logged in using ChatGPT")`)).toBeNull();
    expect(await problem(codex, `console.error("API key configured - ***")`)).toMatch(/API key/);
    expect(await problem(codex, `console.error("Not logged in"); process.exitCode = 1`)).toMatch(/codex login/);
  });
  it("Cursor: signed in", async () => {
    expect(await problem(cursor, `say("Logged in as a@b.c")`)).toBeNull();
    expect(await problem(cursor, `say("Not logged in")`)).toMatch(/cursor-agent login/);
  });
});

describe("asking Claude Code", () => {
  const ask = async (body: string) => (await claudeCode.ask(await fakeProgram("claude", body), QUESTION)) as JsonObject;
  it("gives it no tools and an empty folder, and the documents on stdin", async () => {
    const got = (await ask(`say({ is_error: false, structured_output: { args, input, cwd: process.cwd(), files: fs.readdirSync(".") } })`)) as { args: string[]; input: string; cwd: string; files: string[] };
    expect(got).toMatchObject({ input: "What does it say?", files: [] });
    expect(got.args[got.args.indexOf("--tools") + 1]).toBe("");
    for (const flag of ["--safe-mode", "--strict-mcp-config", "--no-session-persistence"]) expect(got.args).toContain(flag);
    expect(got.args.join(" ")).not.toContain("What does it say?");
    expect(existsSync(got.cwd)).toBe(false);
  });
  it("says why there is no answer", async () => {
    await expect(ask(`say({ is_error: true, result: "Usage limit reached" })`)).rejects.toThrow("Claude Code: Usage limit reached");
    await expect(ask(`say({ is_error: true })`)).rejects.toThrow("the request failed");
    await expect(ask(`say({ is_error: false })`)).rejects.toThrow("something other than what was asked for");
    await expect(ask(`console.error("unknown option"); process.exitCode = 1`)).rejects.toThrow("Claude Code gave no answer. unknown option");
  });
});

describe("asking Codex", () => {
  const ask = async (body: string) => codex.ask(await fakeProgram("codex", body), QUESTION);
  it("turns its tools off, holds it to the schema, and shows it nothing beside the question", async () => {
    const got = (await ask(`fs.writeFileSync(after("--output-last-message"), JSON.stringify({ args, input, schema: fs.readFileSync(after("--output-schema"), "utf8"), system: fs.readFileSync("../system.md", "utf8") }));
      say('{"type":"item.completed","item":{"type":"error","message":"Code Mode is unavailable"}}\\n')`)) as { args: string[]; input: string; schema: string; system: string };
    expect(got).toMatchObject({ input: "What does it say?", schema: '{"type":"object"}', system: "Be exact." });
    for (const flag of ["--ephemeral", "--ignore-user-config", "--ignore-rules", "read-only", "shell_tool", "unified_exec", "view_image", "code_mode_host", 'model_reasoning_effort="high"', 'approval_policy="never"']) expect(got.args).toContain(flag);
  });
  it("says why there is no answer", async () => {
    await expect(ask(`say('{"type":"error","message":"retrying"}\\n{"type":"turn.failed","error":{"message":"You hit your usage limit."}}\\n'); process.exitCode = 1`)).rejects.toThrow("Codex: You hit your usage limit.");
    await expect(ask(`console.error("unexpected argument"); process.exitCode = 2`)).rejects.toThrow("Codex gave no answer. unexpected argument");
    await expect(ask(`fs.writeFileSync(after("--output-last-message"), "Sure!")`)).rejects.toThrow("something other than what was asked for");
    await expect(ask(`say('{"type":"error","message":"stream lost"}')`)).rejects.toThrow("Codex: stream lost");
  });
});

describe("asking Cursor", () => {
  /** A Cursor that keeps to the project's rules, and answers a question with `body`. */
  const cursorThat = (body: string, obeys = true) =>
    fakeProgram("cursor-agent", `const rules = JSON.parse(fs.readFileSync(".cursor/cli.json", "utf8")).permissions.deny;
      const file = /Open the file (\\S+) with/.exec(input);
      if (file) say({ is_error: false, result: ${obeys} && rules.includes("Read(**)") ? "CANNOT" : fs.readFileSync(file[1], "utf8") });
      else { ${body} }`);

  it("is tried once before it is given a document, then asked with its tools denied", async () => {
    const command = await cursorThat(`fs.appendFileSync(path.join(path.dirname(process.argv[1]), "asked"), "x"); say({ is_error: false, result: "Here:\\n" + JSON.stringify({ args, input }) })`);
    const got = (await cursor.ask(command, QUESTION)) as { args: string[]; input: string };
    expect(got.args).toEqual(["-p", "--mode", "ask", "--output-format", "json", "--trust"]);
    expect(got.input).toMatch(/^Be exact\.\n\nWhat does it say\?\n\n.*JSON schema:\n\{"type":"object"\}$/s);
    await cursor.ask(command, QUESTION);
  });

  it("gets no document when it can open files", async () => {
    const command = await cursorThat(`throw new Error("asked")`, false);
    await expect(cursor.ask(command, QUESTION)).rejects.toMatchObject({ message: expect.stringMatching(/can open files/), useless: true });
  });

  it("says why there is no answer", async () => {
    await expect(cursor.ask(await cursorThat(`say({ is_error: false, result: "No idea" })`), QUESTION)).rejects.toThrow("something other");
    await expect(cursor.ask(await cursorThat(`say({ is_error: true, result: "Out of requests" })`), QUESTION)).rejects.toThrow("Cursor: Out of requests");
    await expect(cursor.ask(await cursorThat(`say({})`), QUESTION)).rejects.toThrow("Cursor gave no answer");
    await expect(cursor.ask(await fakeProgram("cursor-agent", `console.error("offline")`), QUESTION)).rejects.toThrow("Cursor gave no answer. offline");
  });

  it("takes the last whole object of an answer", () => {
    expect(jsonIn('{"type":"object"}\n\nWait, here it is:\n\n{"answer": {"a": "}"}}\n```')).toEqual({ answer: { a: "}" } });
    expect(jsonIn("none")).toBeUndefined();
    expect(jsonIn("{not json}")).toBeUndefined();
  });
});

it("stops a program that takes too long, or is told to", async () => {
  const slow = await fakeProgram("x", "setTimeout(() => {}, 60000)");
  expect((await run(slow, [], { timeoutMs: 200 })).code).toBeNull();
  const stop = new AbortController();
  const running = run(slow, [], { signal: stop.signal });
  stop.abort();
  expect((await running).code).toBeNull();
});
