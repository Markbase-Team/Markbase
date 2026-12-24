import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalAgent } from "@markbase/shared/agents";
import { ZerothError, type ZerothRequest } from "../src/server/zeroth";

// A dream's questions on their way to the owner's computer and back: which
// dreams a computer is handed the work of, and what becomes of its answers.

let dreams: { vault_id: string; project_id: string; agent: string }[];
let failure: Error | null;
const asked: [string, ...(string | string[])[]][] = [];
const query: object = new Proxy({}, {
  get: (_t, name) => {
    if (name === "then") return (done: (a: object) => void) => done({ data: failure ? null : dreams, error: failure });
    if (name === "maybeSingle") return async () => ({ data: dreams[0] ?? null, error: failure });
    return (...args: string[]) => {
      asked.push([String(name), ...args]);
      return query;
    };
  },
});
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => query } }));
let computers: LocalAgent[][];
vi.mock("@markbase/server/api-keys", () => ({ computersOf: async () => computers }));
const requests = vi.fn<(project: string, holding: string[], take: number) => Promise<{ active: boolean; requests: ZerothRequest[] }>>();
const answer = vi.fn<(project: string, id: string, reply: object) => Promise<void>>();
vi.mock("../src/server/zeroth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/zeroth")>()),
  zeroth: { requests: (p: string, h: string[], t: number) => requests(p, h, t), answer: (p: string, i: string, r: object) => answer(p, i, r) },
}));
const checkDream = vi.fn();
vi.mock("../src/server/dream", () => ({ checkDream: (id: string) => checkDream(id) }));

const { answerDreamWork, dreamRunners, takeDreamWork } = await import("../src/server/dream-work");

const has = (agent: LocalAgent["agent"], problem: string | null = null): LocalAgent => ({ agent, version: "1", problem });
const request = (id: string, more: Partial<ZerothRequest> = {}): ZerothRequest => ({ id, task: "extract", system: "s", prompt: `p ${id}`, schema: {}, ...more });

beforeEach(() => {
  dreams = [{ vault_id: "v1", project_id: "p1", agent: "codex" }, { vault_id: "v2", project_id: "p2", agent: "claude-code" }];
  failure = null;
  asked.length = 0;
  computers = [];
  requests.mockReset().mockResolvedValue({ active: true, requests: [] });
  answer.mockReset().mockResolvedValue();
  checkDream.mockReset().mockResolvedValue({ state: "idle" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe("what a dream can run on", () => {
  const problems = async () => (await dreamRunners("o")).agents.map((a) => a.problem);
  it("is each agent that works on a computer that is on", async () => {
    expect(await dreamRunners("o")).toMatchObject({ server: true, computer: false });
    expect(await problems()).toEqual(Array(3).fill("Open Markbase on your computer"));
    computers = [[has("codex", "Needs an update"), has("cursor", "Not signed in")], [has("codex")]];
    expect((await dreamRunners("o")).computer).toBe(true);
    // Claude Code, Codex, Cursor.
    expect(await problems()).toEqual(["Not on your computer", null, "Not signed in"]);
    vi.stubEnv("ZEROTH_LOCAL_AGENTS_ONLY", "1");
    expect((await dreamRunners("o")).server).toBe(false);
  });
});

describe("taking questions", () => {
  it("hands out what fits, from the owner's dreams on an agent that works here", async () => {
    requests.mockResolvedValueOnce({ active: true, requests: [request("a", { context: "The file." })] }).mockResolvedValueOnce({ active: true, requests: [request("b", { task: "judge" })] });
    const work = await takeDreamWork("o", [has("codex"), has("claude-code"), has("cursor", "Not signed in")], [{ id: "h", vault: "v2" }, { id: "x", vault: "elsewhere" }], 2);
    expect(work).toEqual({
      active: true,
      questions: [
        { id: "a", vault: "v1", agent: "codex", system: "s", prompt: "The file.\n\np a", schema: {}, effort: "low" },
        { id: "b", vault: "v2", agent: "claude-code", system: "s", prompt: "p b", schema: {}, effort: "high" },
      ],
    });
    expect(requests.mock.calls).toEqual([["p1", [], 2], ["p2", ["h"], 1]]);
    expect(asked).toContainEqual(["eq", "vaults.owner_id", "o"]);
    expect(asked).toContainEqual(["in", "agent", ["codex", "claude-code"]]);
  });

  it("saves a run that has ended, and is done once it is saved", async () => {
    dreams = [dreams[0]!];
    requests.mockResolvedValue({ active: false, requests: [] });
    checkDream.mockResolvedValueOnce({ state: "running" });
    expect((await takeDreamWork("o", [has("codex")], [], 2)).active).toBe(true);
    expect((await takeDreamWork("o", [has("codex")], [], 2)).active).toBe(false);
    expect(checkDream).toHaveBeenCalledTimes(2);
  });

  it("goes on to the next vault when one fails, and asks nothing with no agent that works", async () => {
    requests.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ active: true, requests: [request("b")] });
    expect((await takeDreamWork("o", [has("codex"), has("claude-code")], [], 2)).questions).toHaveLength(1);
    requests.mockClear();
    expect(await takeDreamWork("o", [has("codex", "Not signed in")], [], 2)).toEqual({ active: false, questions: [] });
    expect(requests).not.toHaveBeenCalled();
    failure = new Error("refused");
    await expect(takeDreamWork("o", [has("codex")], [], 2)).rejects.toThrow("refused");
  });
});

describe("answering one", () => {
  it("sends it on, and says what is wrong with it", async () => {
    expect(await answerDreamWork("v1", "q", { answer: 1 })).toBeNull();
    expect(answer).toHaveBeenCalledWith("p1", "q", { answer: 1 });
    for (const [status, mine] of [[422, 422], [400, 422], [404, 404]] as const) {
      answer.mockRejectedValueOnce(new ZerothError(status, "answer.x is missing.", null));
      expect(await answerDreamWork("v1", "q", { answer: 1 })).toEqual({ status: mine, error: "answer.x is missing." });
    }
    answer.mockRejectedValueOnce(new ZerothError(500, "down", null));
    await expect(answerDreamWork("v1", "q", { answer: 1 })).rejects.toThrow("down");
    dreams = [];
    expect(await answerDreamWork("v1", "q", { answer: 1 })).toMatchObject({ status: 404 });
    failure = new Error("refused");
    await expect(answerDreamWork("v1", "q", { answer: 1 })).rejects.toThrow("refused");
  });
});
