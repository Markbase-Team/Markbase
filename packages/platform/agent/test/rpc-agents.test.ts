import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import type { Look } from "../src/core/files";
import type { AgentSession, SessionEvent } from "../src/core/session";
import { asTyped } from "../src/core/turns";
import { codexModelsOver, codexSessionOver, codexTurns } from "../src/providers/codex/codexSession";
import { grokModelsOver, grokSessionOver, grokTurns } from "../src/providers/grok/grokSession";
import { JsonRpc, type Json } from "../src/runtime/jsonRpc";

// Codex and Grok, run over JSON-RPC. What the stand-ins say has the shape the
// real programs sent (Codex 0.180.0, Grok 1.0.122).

type Answer = (params: Json, tell: (method: string, params: Json) => void) => Json | Promise<Json>;

function standIn(answers: Record<string, Answer>) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const asked: { method: string; params: Json }[] = [];
  let exit: (i: { code: number | null; signal: null }) => void = () => {};
  const write = (m: Json) => void stdout.write(`${JSON.stringify(m)}\n`);
  const tell = (method: string, params: Json) => write({ method, params });
  createInterface({ input: stdin }).on("line", (line) => {
    const { id, method, params } = JSON.parse(line) as { id?: number; method?: string; params: Json };
    if (!method) return void asked.push({ method: "(answer)", params: JSON.parse(line) as Json });
    asked.push({ method, params });
    void Promise.resolve()
      .then(() => answers[method]?.(params, tell) ?? {})
      .then(
        (result) => id !== undefined && write({ id, result }),
        (e: Error) => write({ id, error: { code: -32000, message: e.message } })
      );
  });
  const rpc = new JsonRpc({ stdin, stdout, onExit: (cb) => (exit = cb), kill: () => {} });
  return { rpc, tell, write, asked, die: () => exit({ code: 1, signal: null }), said: (m: string) => asked.filter((a) => a.method === m) };
}

/** Everything until `turns` turns have ended. */
async function hear(session: AgentSession, turns = 1): Promise<SessionEvent[]> {
  const heard: SessionEvent[] = [];
  let ended = 0;
  for await (const e of session.events()) {
    heard.push(e);
    if (e.kind === "turn-end" && ++ended === turns) break;
  }
  return heard;
}
const chunks = (events: SessionEvent[]) => events.flatMap((e) => (e.kind === "chunk" ? [e.chunk] : []));
const text = (events: SessionEvent[]) => chunks(events).map((c) => (c.type === "text" ? c.content : "")).join("");
const until = async (ok: () => boolean) => {
  while (!ok()) await new Promise((r) => setTimeout(r, 1));
};

const T = { threadId: "t1", turnId: "u1" };
const codexDone = (status = "completed", error: Json | null = null) => ({ ...T, turn: { id: "u1", status, error } });

const looks: Look[] = [
  { mediaType: "image/png", data: "iVBORw0KGgo=", path: "/v/.chat/files/a/shown-1.png" },
  { mediaType: "application/pdf", data: "JVBERi0=" },
];

describe("Codex", () => {
  const base: Record<string, Answer> = { "thread/start": () => ({ thread: { id: "t1" } }), "thread/resume": () => ({ thread: { id: "t1" } }) };

  it("may write in the vault only, and its steps are named as the panel knows them", async () => {
    const s = standIn({
      ...base,
      "turn/start": (_p, tell) => {
        setTimeout(() => {
          const read = { type: "commandExecution", id: "c1", command: "cat Plan.md", commandActions: [{ type: "read", path: "/v/Plan.md" }] };
          tell("item/started", { ...T, item: { ...read, status: "inProgress" } });
          tell("item/completed", { ...T, item: { ...read, status: "completed", exitCode: 0, aggregatedOutput: "# Plan" } });
          const search = { type: "commandExecution", id: "c2", command: "rg x", commandActions: [{ type: "search", query: "x" }] };
          tell("item/completed", { ...T, item: { ...search, status: "failed", exitCode: 1, aggregatedOutput: "" } });
          const changes = [
            { path: "/v/New.md", kind: { type: "add" }, diff: "# New" },
            { path: "/v/Plan.md", kind: { type: "update", move_path: null }, diff: "@@" },
            { path: "/v/Old.md", kind: { type: "delete" }, diff: "" },
          ];
          tell("item/completed", { ...T, item: { type: "fileChange", id: "f1", changes, status: "completed" } });
          tell("item/agentMessage/delta", { ...T, itemId: "m1", delta: "Do" });
          tell("item/agentMessage/delta", { ...T, itemId: "m1", delta: "ne." });
          tell("item/completed", { ...T, item: { type: "agentMessage", id: "m1", text: "Done." } });
          tell("item/agentMessage/delta", { ...T, itemId: "m2", delta: "Look." });
          tell("item/agentMessage/delta", { threadId: "another", itemId: "m3", delta: "Not ours." });
          tell("thread/tokenUsage/updated", { ...T, tokenUsage: { last: { totalTokens: 50, inputTokens: 40 }, modelContextWindow: 200 } });
          tell("turn/completed", codexDone());
        });
        return { turn: { id: "u1" } };
      },
    });
    const session = codexSessionOver(s.rpc, { cwd: "/v" });
    session.send("Go");
    const heard = await hear(session);
    expect(s.said("thread/start")[0].params).toEqual({ cwd: "/v", approvalPolicy: "never", sandbox: "workspace-write" });
    expect(chunks(heard)[0]).toEqual({ type: "session", sessionId: "t1" });
    const names = new Map(chunks(heard).flatMap((c) => (c.type === "tool_use" ? [[c.id, c.name] as const] : [])));
    expect([...names.values()]).toEqual(["Read", "Grep", "Write", "Edit", "Bash"]);
    // A search that found nothing did not fail.
    expect(chunks(heard).some((c) => c.type === "tool_result" && c.isError)).toBe(false);
    expect(text(heard)).toBe("Done.\n\nLook.");
    expect(chunks(heard).find((c) => c.type === "usage")).toMatchObject({ usage: { percentage: 25 } });
  });

  it("is given a tool server for the conversation, new or gone on with", async () => {
    const tools = { name: "net", url: "http://127.0.0.1:1/mcp", token: "t" };
    const config = { "mcp_servers.net": { url: tools.url, http_headers: { Authorization: "Bearer t" }, default_tools_approval_mode: "approve" } };
    for (const [resume, method] of [[undefined, "thread/start"], ["t1", "thread/resume"]] as const) {
      const s = standIn(base);
      const session = codexSessionOver(s.rpc, { cwd: "/v", resume, tools });
      session.send("Go");
      await until(() => s.said(method).length === 1);
      expect(s.said(method)[0].params).toMatchObject({ config });
      session.close();
    }
  });

  it("goes on from an earlier conversation, and says what failed", async () => {
    const s = standIn({
      ...base,
      "turn/start": (_p, tell) => {
        setTimeout(() => tell("turn/completed", codexDone("failed", { message: "You are out of requests." })));
        return { turn: { id: "u1" } };
      },
    });
    const session = codexSessionOver(s.rpc, { cwd: "/v", resume: "t1" });
    session.send("Go");
    expect(chunks(await hear(session)).at(-1)).toEqual({ type: "error", content: "You are out of requests." });
    expect(s.said("thread/resume")[0].params).toMatchObject({ threadId: "t1", sandbox: "workspace-write" });
    expect(s.said("thread/start")).toEqual([]);
  });

  it("is given pictures by their path", async () => {
    const s = standIn({ ...base, "turn/start": (_p, tell) => (setTimeout(() => tell("turn/completed", codexDone())), { turn: { id: "u1" } }) });
    const session = codexSessionOver(s.rpc, { cwd: "/v" });
    session.send("Look", looks);
    await hear(session);
    expect(s.said("turn/start")[0].params.input).toEqual([{ type: "text", text: "Look", text_elements: [] }, { type: "localImage", path: "/v/.chat/files/a/shown-1.png" }]);
  });

  it("a stop is no failure, and only what was sent after it is answered", async () => {
    let n = 0;
    const s = standIn({
      ...base,
      "turn/start": (_p, tell) => {
        n += 1;
        if (n === 2) setTimeout(() => (tell("item/agentMessage/delta", { ...T, itemId: "m2", delta: "Second." }), tell("turn/completed", codexDone())));
        return { turn: { id: "u1" } };
      },
      "turn/interrupt": (_p, tell) => {
        tell("item/agentMessage/delta", { ...T, itemId: "m1", delta: "On its way down." });
        tell("turn/completed", codexDone("interrupted"));
        return {};
      },
    });
    const session = codexSessionOver(s.rpc, { cwd: "/v" });
    session.send("One");
    session.send("Dropped");
    const heard = hear(session);
    await until(() => s.said("turn/start").length === 1);
    void session.interrupt();
    session.send("Two");
    const events = await heard;
    expect(text(events)).toBe("Second.");
    expect(chunks(events).some((c) => c.type === "error")).toBe(false);
    expect(s.said("turn/start").map((a) => (a.params.input as Json[])[0].text)).toEqual(["One", "Two"]);
    expect(s.said("turn/interrupt")).toHaveLength(1);
  });

  it("says that it died, but not that it was closed", async () => {
    const never: Record<string, Answer> = { ...base, "turn/start": () => ({ turn: { id: "u1" } }) };
    const dead = standIn(never);
    const session = codexSessionOver(dead.rpc, { cwd: "/v" });
    session.send("Go");
    const heard = hear(session);
    await until(() => dead.said("turn/start").length === 1);
    dead.die();
    await expect(heard).rejects.toThrow("The Codex CLI exited (exit code 1) without ending the run.");

    const closed = standIn(never);
    const other = codexSessionOver(closed.rpc, { cwd: "/v" });
    other.send("Go");
    const quiet = hear(other);
    await until(() => closed.said("turn/start").length === 1);
    other.close();
    closed.die();
    expect(text(await quiet)).toBe("");
  });

  it("reads a past conversation back, without what we told it", () => {
    const said = (id: string, t: string) => ({ type: "userMessage", id, content: [{ type: "text", text: t }] });
    const turns = codexTurns([said("1", "[Context] You are here.\n\nHi"), { type: "agentMessage", id: "2", text: "Hello." }, said("3", "Bye")]);
    expect(turns.map((t) => [t.role, t.blocks.map((b) => (b.kind === "text" ? b.text : b.kind))])).toEqual([
      ["user", ["Hi"]],
      ["assistant", ["Hello."]],
      ["user", ["Bye"]],
      ["assistant", []],
    ]);
  });
});

const step = (id: string, name: string, more: Json) => ({ toolCallId: id, _meta: { "x.ai/tool": { name } }, ...more });
const update = (u: Json, meta: Json = {}) => ["session/update", { sessionId: "s1", update: u, _meta: meta }] as const;

describe("Grok", () => {
  const base: Record<string, Answer> = {
    initialize: () => ({ authMethods: [{ id: "grok.com" }, { id: "cached_token" }] }),
    "session/new": () => ({ sessionId: "s1", models: { currentModelId: "g", availableModels: [{ modelId: "g", _meta: { totalContextTokens: 1000 } }] } }),
  };

  it("uses the sign-in it has, and its steps are named as the panel knows them", async () => {
    const s = standIn({
      ...base,
      "session/prompt": (_p, tell) => {
        tell(...update({ sessionUpdate: "tool_call", ...step("1", "read_file", { rawInput: { target_file: "Plan.md" } }) }));
        tell(...update({ sessionUpdate: "tool_call_update", ...step("1", "read_file", { status: "completed", content: [{ type: "content", content: { type: "text", text: "# Plan" } }] }) }));
        tell(...update({ sessionUpdate: "tool_call", ...step("2", "search_replace", { rawInput: { file_path: "/v/Plan.md" } }) }));
        tell(...update({ sessionUpdate: "tool_call_update", ...step("2", "search_replace", { status: "failed" }) }));
        tell(...update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } }));
        tell("_x.ai/session_notification", { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Not an answer" } } });
        return { stopReason: "end_turn", _meta: { totalTokens: 100 } };
      },
    });
    const session = grokSessionOver(s.rpc, { cwd: "/v" });
    session.send("Go");
    const heard = await hear(session);
    expect(s.said("authenticate")[0].params.methodId).toBe("cached_token");
    expect(chunks(heard)).toEqual([
      { type: "session", sessionId: "s1" },
      { type: "tool_use", id: "1", name: "Read", input: { file_path: "Plan.md" } },
      { type: "tool_result", id: "1", content: "# Plan", isError: false },
      { type: "tool_use", id: "2", name: "Edit", input: { file_path: "/v/Plan.md", old_string: "", new_string: "" } },
      { type: "tool_result", id: "2", content: "", isError: true },
      { type: "text", content: "Done." },
      { type: "usage", usage: { inputTokens: 100, contextWindow: 1000, contextTokens: 100, percentage: 10 } },
    ]);
  });

  it("is given a tool server for the conversation, new or gone on with, and its tools have Claude's names", async () => {
    const tools = { name: "net", url: "http://127.0.0.1:1/mcp", token: "t" };
    const mcpServers = [{ type: "http", name: "net", url: tools.url, headers: [{ name: "Authorization", value: "Bearer t" }] }];
    for (const [resume, method] of [[undefined, "session/new"], ["s1", "session/load"]] as const) {
      const s = standIn({
        ...base,
        "session/prompt": (_p, tell) => {
          tell(...update({ sessionUpdate: "tool_call", ...step("1", "use_tool", { rawInput: { tool_name: "net__send", tool_input: { to: "codex" } } }) }));
          return { stopReason: "end_turn" };
        },
      });
      const session = grokSessionOver(s.rpc, { cwd: "/v", resume, tools });
      session.send("Go");
      expect(chunks(await hear(session))).toContainEqual({ type: "tool_use", id: "1", name: "mcp__net__send", input: { to: "codex" } });
      expect(s.said(method)[0].params).toMatchObject({ mcpServers });
    }
  });

  it("does not answer again what an earlier conversation said", async () => {
    const s = standIn({
      ...base,
      "session/load": (_p, tell) => {
        tell(...update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Old." } }, { isReplay: true }));
        return {};
      },
      "session/prompt": (_p, tell) => {
        tell(...update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "New." } }));
        return { stopReason: "end_turn" };
      },
    });
    const session = grokSessionOver(s.rpc, { cwd: "/v", resume: "s1" });
    session.send("Go");
    expect(text(await hear(session))).toBe("New.");
  });

  it("stops, and says no to a step it asks about", async () => {
    let finish: (r: Json) => void = () => {};
    const s = standIn({ ...base, "session/prompt": () => new Promise<Json>((r) => (finish = r)), "session/cancel": () => (finish({ stopReason: "cancelled" }), {}) });
    const session = grokSessionOver(s.rpc, { cwd: "/v" });
    session.send("Go");
    const heard = hear(session);
    await until(() => s.said("session/prompt").length === 1);
    s.write({ id: 9, method: "session/request_permission", params: { options: [{ optionId: "y", kind: "allow_once" }, { optionId: "n", kind: "reject_once" }] } });
    await until(() => s.said("(answer)").length === 1);
    expect(s.said("(answer)")[0].params).toMatchObject({ id: 9, result: { outcome: { outcome: "selected", optionId: "n" } } });
    await session.interrupt();
    expect(chunks(await heard)).toEqual([{ type: "session", sessionId: "s1" }]);
  });

  it("is given pictures when it says that it takes them", async () => {
    for (const image of [true, false]) {
      const s = standIn({ ...base, initialize: () => ({ authMethods: [{ id: "cached_token" }], agentCapabilities: { promptCapabilities: { image } } }) });
      const session = grokSessionOver(s.rpc, { cwd: "/v" });
      session.send("Look", looks);
      await hear(session);
      const picture = { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" };
      expect(s.said("session/prompt")[0].params.prompt).toEqual([{ type: "text", text: "Look" }, ...(image ? [picture] : [])]);
    }
  });

  it("signed out, the run fails with that", async () => {
    const s = standIn({ ...base, initialize: () => ({ authMethods: [{ id: "grok.com" }] }) });
    const session = grokSessionOver(s.rpc, { cwd: "/v" });
    session.send("Go");
    await expect(hear(session)).rejects.toThrow("Authentication required");
  });

  it("reads a past conversation back", () => {
    const say = (sessionUpdate: string, t: string) => ({ sessionUpdate, content: { type: "text", text: t } });
    const turns = grokTurns([say("user_message_chunk", "[Context] Here.\n\n"), say("user_message_chunk", "Hi"), say("agent_message_chunk", "Hel"), say("agent_message_chunk", "lo.")]);
    expect(turns.map((t) => t.blocks)).toEqual([[{ kind: "text", text: "Hi" }], [{ kind: "text", text: "Hello." }]]);
  });
});

it("only our own words are taken off a message", () => {
  expect(asTyped("[Context] Here.\n\nOne\n\nTwo")).toBe("One\n\nTwo");
  expect(asTyped("One\n\nTwo")).toBe("One\n\nTwo");
});

describe("the model", () => {
  const efforts = (...e: string[]) => e.map((reasoningEffort) => ({ reasoningEffort }));
  const codexModels = [
    { model: "big", displayName: "Big", description: "Most capable.", isDefault: true, supportedReasoningEfforts: efforts("low", "ultra"), defaultReasoningEffort: "low" },
    { model: "small", displayName: "Small", description: "Fast.", supportedReasoningEfforts: efforts("low", "medium"), defaultReasoningEffort: "medium" },
    { model: "secret", displayName: "Secret", hidden: true },
  ];
  /** Two pages, as a long list comes. */
  const pages: Answer = (p) => (p.cursor ? { data: codexModels.slice(1), nextCursor: null } : { data: codexModels.slice(0, 1), nextCursor: "2" });

  it("is one of those Codex lists, and its standard one is the person's own setting", async () => {
    const named = [{ id: "big", name: "Big", about: "Most capable." }, { id: "small", name: "Small", about: "Fast." }];
    expect(await codexModelsOver(standIn({ "model/list": pages }).rpc, "/v")).toEqual({ models: named, standard: "big" });
    expect(await codexModelsOver(standIn({ "model/list": pages, "config/read": () => ({ config: { model: "small" } }) }).rpc, "/v")).toMatchObject({ standard: "small" });
    const own = await codexModelsOver(standIn({ "model/list": pages, "config/read": () => ({ config: { model: "mine" } }) }).rpc, "/v");
    expect(own).toEqual({ models: [{ id: "mine", name: "mine" }, ...named], standard: "mine" });
  });

  it("is changed for Codex with the next message, once, with an effort the model has", async () => {
    const s = standIn({
      "model/list": pages,
      "thread/start": () => ({ thread: { id: "t1" }, model: "big", reasoningEffort: "ultra" }),
      "turn/start": (_p, tell) => (setTimeout(() => tell("turn/completed", codexDone())), { turn: { id: "u1" } }),
    });
    const session = codexSessionOver(s.rpc, { cwd: "/v" });
    for (const model of ["big", "small", "small", "big"]) {
      await session.setModel(model);
      session.send("Go");
      await hear(session);
    }
    expect(s.said("turn/start").map(({ params }) => [params.model, params.effort])).toEqual([
      [undefined, undefined],
      ["small", "medium"],
      [undefined, undefined],
      ["big", "low"],
    ]);
  });

  const modelState = {
    currentModelId: "g1",
    availableModels: [{ modelId: "g1", name: "Grok One", description: "Latest", _meta: { totalContextTokens: 1000 } }, { modelId: "g2", name: "Grok Two", _meta: { totalContextTokens: 200 } }],
  };
  const grok: Record<string, Answer> = {
    initialize: () => ({ authMethods: [{ id: "cached_token" }], _meta: { modelState } }),
    "session/new": () => ({ sessionId: "s1", models: modelState }),
    "session/prompt": () => ({ stopReason: "end_turn", _meta: { totalTokens: 100 } }),
  };

  it("is one of those Grok says it has as it is greeted, with no conversation begun", async () => {
    const s = standIn(grok);
    expect(await grokModelsOver(s.rpc)).toEqual({ models: [{ id: "g1", name: "Grok One", about: "Latest" }, { id: "g2", name: "Grok Two", about: "" }], standard: "g1" });
    expect(s.asked.map((a) => a.method)).toEqual(["initialize"]);
  });

  it("is changed for Grok before the next message, and how full it is goes by the new one", async () => {
    const s = standIn(grok);
    const session = grokSessionOver(s.rpc, { cwd: "/v" });
    const full: number[] = [];
    for (const model of ["g1", "g2", "g2"]) {
      await session.setModel(model);
      session.send("Go");
      full.push(...chunks(await hear(session)).flatMap((c) => (c.type === "usage" ? [c.usage.percentage] : [])));
    }
    expect(s.said("session/set_model").map((a) => a.params)).toEqual([{ sessionId: "s1", modelId: "g2" }]);
    expect(full).toEqual([10, 50, 50]);
  });

  it("refused by Grok is said, and the message is not answered by another", async () => {
    const s = standIn({ ...grok, "session/set_model": () => Promise.reject(new Error("unknown model")) });
    const session = grokSessionOver(s.rpc, { cwd: "/v" });
    await session.setModel("gone");
    session.send("Go");
    expect(chunks(await hear(session)).at(-1)).toEqual({ type: "error", content: "unknown model" });
    expect(s.said("session/prompt")).toEqual([]);
  });
});
