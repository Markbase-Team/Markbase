import { beforeEach, describe, expect, it, vi } from "vitest";

// Which agents each of an account's computers has: written on the key the
// computer uses, and forgotten once it has said nothing for a while.

let answer: { data?: object[]; error: Error | null };
const calls: (string | object | null)[][] = [];
const chain: object = new Proxy({}, {
  get: (_t, name) => {
    if (name === "then") return (done: (a: object) => void) => done(answer);
    return (...args: string[]) => {
      calls.push([String(name), ...args]);
      return chain;
    };
  },
});
vi.mock("../src/supabase", () => ({ supabase: chain }));
const { computersOf, saveLocalAgents } = await import("../src/api-keys");

const CODEX = { agent: "codex" as const, version: "1", problem: null };
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

beforeEach(() => {
  calls.length = 0;
  answer = { error: null };
});

describe("an account's computers", () => {
  it("are those that said something lately", async () => {
    answer.data = [{ local_agents: { at: minutesAgo(1), agents: [CODEX] } }, { local_agents: { at: minutesAgo(16), agents: [CODEX] } }];
    expect(await computersOf("o")).toEqual([[CODEX]]);
    expect(calls).toContainEqual(["eq", "owner_id", "o"]);
    answer.error = new Error("refused");
    await expect(computersOf("o")).rejects.toThrow("refused");
  });

  it("write on their own key only", async () => {
    await saveLocalAgents("k", "o", [CODEX]);
    expect(calls).toContainEqual(["update", { local_agents: { at: expect.any(String), agents: [CODEX] } }]);
    expect(calls).toContainEqual(["eq", "id", "k"]);
    expect(calls).toContainEqual(["eq", "owner_id", "o"]);
    answer.error = new Error("refused");
    await expect(saveLocalAgents("k", "o", [])).rejects.toThrow("refused");
  });
});
