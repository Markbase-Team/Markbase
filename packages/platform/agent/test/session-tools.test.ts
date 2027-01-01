import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callSessionTool, sessionToolList } from "../src/sessions/session-tools";

// The lines have the shape the programs wrote: Codex 0.180.0 and Grok 1.0.122,
// run in a terminal, and Claude Code 2.1.

const CLAUDE = "11111111-1111-4111-8111-111111111111";
const CODEX = "01a2cf89-9a14-75b2-aef7-2e12f95db2f7";
const OLD_CODEX = "01a2cf89-0000-75b2-aef7-2e12f95db2f7";
const HELPER = "01a2cf89-1111-75b2-aef7-2e12f95db2f7";
const GROK = "01a2cf7e-2705-76b3-8433-eff325f4e364";

let home: string;
const ask = (tool: string, input: Record<string, unknown>) => callSessionTool(tool, input, {}, home);

function keep(path: string, lines: object[], daysAgo: number, pack?: (text: string) => Buffer): void {
  const file = join(home, path);
  mkdirSync(dirname(file), { recursive: true });
  const raw = `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`;
  writeFileSync(file, pack ? pack(raw) : raw);
  const at = new Date(Date.UTC(2027, 0, 1) - daysAgo * 86_400_000);
  utimesSync(file, at, at);
}
const item = (type: string, text: string) => ({ type: "event_msg", payload: { type: "item_completed", item: { type, id: text, content: [{ type: "text", text }] } } });
const meta = (id: string, source: unknown = "cli") => ({ type: "session_meta", payload: { id, cwd: "/work/launch", source } });
const grok = (sessionUpdate: string, text: string) => ({ method: "session/update", params: { sessionId: GROK, update: { sessionUpdate, content: { type: "text", text } } } });
const unzstd = "zstdCompressSync" in zlib ? (zlib.zstdCompressSync as (b: string) => Buffer) : undefined;

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "markbase-sessions-"));
  keep(`.claude/projects/-work-site/${CLAUDE}.jsonl`, [
    { type: "summary", summary: "x" },
    { type: "user", cwd: "/work/site", message: { role: "user", content: "Write the press note" } },
    { type: "assistant", cwd: "/work/site", message: { role: "assistant", content: [{ type: "thinking", thinking: "secret" }, { type: "tool_use", id: "1", name: "Bash", input: { command: "cat budget" } }, { type: "text", text: "Done. The launch is called Aurora." }] } },
  ], 1);
  keep(`.codex/sessions/2027/01/01/rollout-2027-01-01T04-37-11-${CODEX}.jsonl`, [
    meta(CODEX),
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>Aurora" }] } },
    item("UserMessage", "When is the launch?"),
    { type: "event_msg", payload: { type: "item_completed", item: { type: "CommandExecution", id: "c", command: ["ls"], aggregated_output: "Aurora.md" } } },
    item("AgentMessage", "We decided on May 3."),
  ], 0);
  keep(`.codex/sessions/2026/05/01/rollout-2026-05-01T04-37-11-${OLD_CODEX}.jsonl${unzstd ? ".zst" : ""}`, [
    meta(OLD_CODEX),
    { type: "event_msg", payload: { type: "user_message", message: "Pick a venue" } },
    { type: "event_msg", payload: { type: "agent_message", message: "The harbour hall." } },
  ], 200, unzstd);
  keep(`.codex/sessions/2027/01/01/rollout-2027-01-01T05-00-00-${HELPER}.jsonl`, [meta(HELPER, { subagent: { thread_spawn: {} } }), item("UserMessage", "Help with the launch")], 0);
  keep(`.grok/sessions/%2Fwork%2Flaunch/${GROK}/updates.jsonl`, [grok("user_message_chunk", "Check the launch "), grok("user_message_chunk", "budget"), grok("agent_thought_chunk", "hm"), grok("agent_message_chunk", "It is "), grok("agent_message_chunk", "short by 2,000.")], 2);
  writeFileSync(join(home, `.grok/sessions/%2Fwork%2Flaunch/${GROK}/summary.json`), JSON.stringify({ info: { id: GROK, cwd: "/work/launch" } }));
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

const ids = (said: string) => [...said.matchAll(/^- (\S+) ·/gm)].map((m) => m[1]);

describe("the conversations on this computer", () => {
  it("lists those of all three, the newest first, without an agent's own helpers", async () => {
    const said = await ask("sessions_find", {});
    expect(ids(said)).toEqual([CODEX, CLAUDE, GROK, OLD_CODEX]);
    expect(said).toContain(`- ${GROK} · Grok · 2026-12-30 00:00 UTC · /work/launch\n  Check the launch budget`);
  });

  it("finds what was said, and not what was only thought, run or added by the program", async () => {
    const said = await ask("sessions_find", { query: "LAUNCH aurora" });
    expect(ids(said)).toEqual([CLAUDE]);
    expect(said).toContain("Claude: Done. The launch is called Aurora.");
    expect(ids(await ask("sessions_find", { query: "secret" }))).toEqual([]);
    expect(ids(await ask("sessions_find", { query: "harbour" }))).toEqual([OLD_CODEX]);
  });

  it("looks in one folder or with one agent when asked", async () => {
    expect(ids(await ask("sessions_find", { query: "launch", folder: "/work/launch" }))).toEqual([CODEX, GROK]);
    expect(ids(await ask("sessions_find", { agent: "Codex" }))).toEqual([CODEX, OLD_CODEX]);
    await expect(ask("sessions_find", { agent: "cursor" })).rejects.toThrow("claude, codex, grok");
  });

  it("reads one from its end, and the part before", async () => {
    expect(await ask("sessions_read", { session: CODEX })).toMatch(/1\. Person:\nWhen is the launch\?\n\n2\. Codex:\nWe decided on May 3\.$/);
    expect(await ask("sessions_read", { session: GROK, before: 2 })).toMatch(/1\. Person:\nCheck the launch budget$/);
    await expect(ask("sessions_read", { session: "../../etc" })).rejects.toThrow("no such conversation");
  });

  it("is empty on a computer with none", async () => {
    expect(await callSessionTool("sessions_find", {}, {}, join(home, "nobody"))).toBe("No conversation on this computer fits.");
    expect(sessionToolList().map((t) => [t.name, t.annotations.readOnlyHint])).toEqual([["sessions_find", true], ["sessions_read", true]]);
  });
});
