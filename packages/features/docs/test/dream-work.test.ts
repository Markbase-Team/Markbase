import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalAgent } from "@markbase/shared/agents";
import { ZerothError, type ZerothRequest } from "../src/server/zeroth";

// A dream's questions on their way to the owner's computer and back: which
// dreams a computer is handed the work of, and what becomes of its answers.

type Going = { vaultId: string; project: string; agent: LocalAgent["agent"] };
let dreams: Going[];
const running = vi.fn<(agents: string[], owner: string) => Promise<Going[]>>();
const checkDream = vi.fn();
vi.mock("../src/server/dream", () => ({
  checkDream: (id: string) => checkDream(id),
  dreamsRunningOn: (agents: string[], owner: string) => running(agents, owner),
  dreamProject: async () => dreams[0]?.project ?? null,
}));
let computers: LocalAgent[][];
vi.mock("@markbase/server/api-keys", () => ({ computersOf: async () => computers }));
const requests = vi.fn<(project: string, holding: string[], take: number) => Promise<{ active: boolean; requests: ZerothRequest[] }>>();
const answer = vi.fn<(project: string, id: string, reply: object) => Promise<void>>();
vi.mock("../src/server/zeroth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/zeroth")>()),
  zeroth: { requests: (p: string, h: string[], t: number) => requests(p, h, t), answer: (p: string, i: string, r: object) => answer(p, i, r) },
}));

const { answerDreamWork, dreamRunners, takeDreamWork } = await import("../src/server/dream-work");

const has = (agent: LocalAgent["agent"], problem: string | null = null): LocalAgent => ({ agent, version: "1", problem });
const request = (id: string, more: Partial<ZerothRequest> = {}): ZerothRequest => ({ id, task: "extract", system: "s", prompt: `p ${id}`, schema: {}, ...more });

beforeEach(() => {
  dreams = [{ vaultId: "v1", project: "p1", agent: "codex" }, { vaultId: "v2", project: "p2", agent: "claude-code" }];
  running.mockReset().mockImplementation(async () => dreams);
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
    expect(await problems()).toEqual(Array(2).fill("Open Markbase on your computer"));
    computers = [[has("codex", "Needs an update"), has("claude-code", "Not signed in")], [has("codex")]];
    expect((await dreamRunners("o")).computer).toBe(true);
    // Claude Code, Codex.
    expect(await problems()).toEqual(["Not signed in", null]);
    // Where it only has to be signed in comes before where it needs more.
    computers = [[has("codex", "Needs an update")], [{ ...has("codex", "Not signed in"), signIn: true }]];
    expect((await dreamRunners("o")).agents[1]).toEqual({ agent: "codex", problem: "Not signed in", signIn: true });
    vi.stubEnv("ZEROTH_LOCAL_AGENTS_ONLY", "1");
    expect((await dreamRunners("o")).server).toBe(false);
  });
});

describe("taking questions", () => {
  it("hands out what fits, from the owner's dreams on an agent that works here", async () => {
    requests.mockResolvedValueOnce({ active: true, requests: [request("a", { context: "The file." })] }).mockResolvedValueOnce({ active: true, requests: [request("b", { task: "judge" })] });
    const work = await takeDreamWork("o", [has("codex"), has("claude-code")], [{ id: "h", vault: "v2" }, { id: "x", vault: "elsewhere" }], 2);
    expect(work).toEqual({
      active: true,
      questions: [
        { id: "a", vault: "v1", agent: "codex", system: "s", prompt: "The file.\n\np a", schema: {}, effort: "low" },
        { id: "b", vault: "v2", agent: "claude-code", system: "s", prompt: "p b", schema: {}, effort: "high" },
      ],
    });
    expect(requests.mock.calls).toEqual([["p1", [], 2], ["p2", ["h"], 1]]);
    expect(running).toHaveBeenCalledWith(["codex", "claude-code"], "o");
  });

  it("asks the next dream for none when one gave more than was wanted", async () => {
    requests.mockResolvedValueOnce({ active: true, requests: [request("a"), request("b")] });
    await takeDreamWork("o", [has("codex"), has("claude-code")], [], 1);
    expect(requests.mock.calls.map((c) => c[2])).toEqual([1, 0]);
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
    running.mockClear();
    expect(await takeDreamWork("o", [has("codex", "Not signed in")], [], 2)).toEqual({ active: false, questions: [] });
    expect(running).not.toHaveBeenCalled();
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
  });
});
