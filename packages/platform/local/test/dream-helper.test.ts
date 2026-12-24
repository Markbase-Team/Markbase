import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DreamAnswer, DreamQuestion, DreamWork, DreamWorkAsk, LocalAgent } from "@markbase/shared/agents";
import type { Json } from "@markbase/shared/json";
import type { NudgeKind } from "@markbase/shared/sync-nudges";
import { AgentError, startDreamHelper, type DreamHelper, type LocalAgents } from "../src/agents";

// The helper takes a dream's questions from the server, puts them to an
// agent, and sends the answers back. The server and the agents are stand-ins.

const CODEX: LocalAgent = { agent: "codex", version: "0.180.0", problem: null };
const question = (id: string): DreamQuestion => ({ id, vault: "v1", agent: "codex", system: "s", prompt: `ask ${id}`, schema: {}, effort: "low" });

let waiting: DreamQuestion[];
let active: boolean;
let available: boolean;
let asks: DreamWorkAsk[];
let answers: { id: string; body: DreamAnswer }[];
let refuse: (id: string, tries: number) => number;
let find: ReturnType<typeof vi.fn<() => Promise<LocalAgent[]>>>;
let ask: ReturnType<typeof vi.fn<(agent: string, q: { prompt: string }) => Promise<Json>>>;
let nudge: (kind: NudgeKind) => void;
let connected: (on: boolean) => void;
let listening = true;
let key: string | null;
/** Questions given beyond what was asked for. */
let extra = 0;
let helper: DreamHelper | null = null;
const logged: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  [waiting, active, available, asks, answers, key] = [[], false, true, [], [], "jsk_1"];
  logged.length = 0;
  extra = 0;
  listening = true;
  refuse = () => 0;
  find = vi.fn(async () => [CODEX]);
  ask = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer jsk_1");
    const body = JSON.parse(init.body as string);
    const id = /\/work\/(.+)$/.exec(url)?.[1];
    if (!id) {
      asks.push(body);
      return Response.json({ available, active, questions: waiting.splice(0, body.take + extra) } satisfies DreamWork);
    }
    const status = refuse(id, answers.filter((a) => a.id === id).length);
    answers.push({ id, body });
    return status ? Response.json({ error: "answer.x is missing." }, { status }) : Response.json({ ok: true });
  });
});
afterEach(() => {
  helper?.stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function start(agents: Partial<LocalAgents> = {}) {
  helper = startDreamHelper({
    appUrl: "https://markbase.so/",
    apiKey: () => key,
    nudges: { get connected() { return listening; }, onNudge: (l) => ((nudge = l), () => {}), onConnection: (l) => ((connected = l), () => {}) },
    log: (m) => logged.push(m),
    agents: { find, ask, ...agents } as LocalAgents,
  });
  return tick();
}

describe("with no dream going", () => {
  it("says which agents are here, then hardly asks", async () => {
    await start();
    expect(asks).toEqual([{ agents: [CODEX], fresh: true, holding: [], take: 2 }]);
    await tick(9 * 60_000);
    expect(asks).toHaveLength(1);
    await tick(60_000);
    expect(asks).toHaveLength(2);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("asks at once when nudged about agents or connected, and not for a document's change", async () => {
    await start();
    nudge("content");
    connected(false);
    await tick();
    expect(asks).toHaveLength(1);
    nudge("agents");
    // While it is asking, once more is enough.
    nudge("agents");
    nudge("agents");
    await tick();
    expect(asks).toHaveLength(3);
    connected(true);
    await tick();
    expect(asks).toHaveLength(4);
  });

  it("asks more often while no nudge would arrive, and looks for the agents no more often", async () => {
    listening = false;
    await start();
    await tick(9 * 60_000);
    expect(asks).toHaveLength(10);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("leaves an instance with no dream alone, and asks nothing signed out", async () => {
    available = false;
    await start();
    await tick(5 * 60 * 60_000);
    expect(asks).toHaveLength(1);
    key = null;
    await tick(2 * 60 * 60_000);
    expect(asks).toHaveLength(1);
  });
});

describe("with a dream going", () => {
  beforeEach(() => {
    active = true;
  });

  it("answers two questions at a time, holds what it is on, and takes the next as one ends", async () => {
    waiting = [question("a"), question("b"), question("c")];
    const ends: (() => void)[] = [];
    ask.mockImplementation(() => new Promise((r) => ends.push(() => r({ ok: 1 }))));
    await start();
    expect(ask).toHaveBeenCalledTimes(2);
    await tick(30_000);
    expect(asks.at(-1)).toMatchObject({ take: 0, holding: [{ id: "a", vault: "v1" }, { id: "b", vault: "v1" }] });
    ends[0]!();
    await tick();
    expect(answers).toEqual([{ id: "a", body: { vault: "v1", answer: { ok: 1 } } }]);
    expect(asks.at(-1)).toMatchObject({ take: 1, holding: [{ id: "b", vault: "v1" }] });
    expect(ask).toHaveBeenCalledTimes(3);
    // The agents were looked for once, not on every ask, and told about once.
    expect(asks.map((a) => a.fresh)).toEqual(asks.map((_, i) => i === 0));
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("says it is still on during a long dream", async () => {
    await start();
    await tick(10 * 60_000);
    expect(find).toHaveBeenCalledTimes(2);
    expect(asks.filter((a) => a.fresh)).toHaveLength(2);
  });

  it("asks again, saying what was wrong, when an answer does not fit", async () => {
    waiting = [question("a")];
    refuse = (_, tries) => (tries === 0 ? 422 : 0);
    await start();
    expect(ask.mock.calls.map(([, q]) => q.prompt)).toEqual(["ask a", expect.stringMatching(/^ask a\n\nYour last answer could not be used\. answer\.x is missing\./)]);
    expect(answers).toHaveLength(2);
    // One that never fits fails the step, and not the dream.
    waiting = [question("b")];
    refuse = (id, tries) => (id === "b" && tries < 3 ? 422 : 0);
    await tick(3000);
    expect(answers.at(-1)).toEqual({ id: "b", body: { vault: "v1", error: "The agent's answers did not follow what was asked for.", stop: false } });
  });

  it("lets go of an answer nobody waits for", async () => {
    waiting = [question("a")];
    refuse = () => 404;
    await start();
    expect(answers).toHaveLength(1);
    expect(logged).toEqual([]);
  });

  it("asks for none while it holds more than it wanted", async () => {
    extra = 2;
    ask.mockImplementation(() => new Promise(() => {}));
    waiting = ["a", "b", "c"].map(question);
    active = true;
    await start();
    await tick(30_000);
    expect(asks.map((a) => a.take)).toEqual([2, 0]);
  });

  it("ends the dream when the agent is signed out or keeps failing", async () => {
    ask.mockRejectedValue(new AgentError("Codex: 401"));
    find.mockResolvedValueOnce([CODEX]).mockResolvedValueOnce([{ ...CODEX, problem: "Not signed in. Run codex login" }]);
    waiting = [question("a")];
    await start();
    expect(answers.at(-1)!.body).toEqual({ vault: "v1", error: "Not signed in. Run codex login. Then start the dream again.", stop: true });

    waiting = [question("c")];
    await tick(3000);
    waiting = [question("d")];
    await tick(3000);
    waiting = [question("e")];
    await tick(3000);
    expect(answers.slice(-3).map((a) => "stop" in a.body && a.body.stop)).toEqual([false, false, true]);
  });

  it("gets a question back later when its answer could not be sent", async () => {
    waiting = [question("a")];
    refuse = () => 500;
    await start();
    expect(logged).toEqual(["dream: answer.x is missing."]);
    expect(asks.at(-1)!.holding).toEqual([]);
  });

  it("stops at once when told to, and sends nothing more", async () => {
    waiting = [question("a")];
    let stopped = false;
    await start({ ask: (_a, _q, signal) => new Promise((_, reject) => signal!.addEventListener("abort", () => ((stopped = true), reject(new AgentError("stopped"))))) });
    helper!.stop();
    await tick(60_000);
    expect(stopped).toBe(true);
    expect(answers).toEqual([]);
    expect(asks).toHaveLength(1);
  });
});

it("goes on after an ask that failed", async () => {
  vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
  await start();
  expect(logged).toEqual(["dream: could not ask for work: offline"]);
});
