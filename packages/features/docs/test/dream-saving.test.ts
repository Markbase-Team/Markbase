import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ZerothRun } from "../src/server/zeroth";

// Saving what a run left, one call at a time: what a call answers while there
// is more to do, and that it lets go of the saving whatever happens.

interface Answer {
  data: object | null;
  error: Error | null;
}
let answers: Answer[] = [];
const calls: [string, ...object[]][] = [];
const query: object = new Proxy({}, {
  get: (_t, name) => {
    if (name === "then") return (done: (a: Answer) => void) => done(answers.shift() ?? { data: [], error: null });
    return (...args: object[]) => {
      calls.push([String(name), ...args]);
      return query;
    };
  },
});
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => query } }));
let run: Partial<ZerothRun>;
vi.mock("../src/server/zeroth", () => ({ zeroth: { run: async () => run, pages: async () => [] } }));
const applyCheck = vi.fn(async () => true);
vi.mock("../src/server/conflicts", () => ({ applyCheck: () => applyCheck() }));
vi.mock("@markbase/server/nudges", () => ({ sendNudges: async () => 1 }));
vi.mock("../src/server/dream-files", () => ({ dreamFiles: async () => new Map() }));

const { checkDream } = await import("../src/server/dream");

const progress = { stage: "check" as const, done: 2, total: 2 };
const DREAM = { vault_id: "v", project_id: "p", run_id: "r", agent: "codex", error: null, started_at: "t0", finished_at: null };
const check = { disagreements: [], failed: [], waiting: [] };
const ok = (data: object): Answer => ({ data, error: null });
const refused: Answer = { data: null, error: new Error("refused") };
const released = () => calls.some(([name, arg]) => name === "update" && "saving_at" in arg && (arg as { saving_at: string | null }).saving_at === null);

beforeEach(() => {
  answers = [ok(DREAM), ok([{ vault_id: "v" }])];
  calls.length = 0;
  applyCheck.mockReset().mockResolvedValue(true);
  run = { status: "completed", progress, error: null, result: { dream: { failed: [] }, check } };
});

describe("saving a run", () => {
  it("is still going while disagreements are left, and lets the next call go on", async () => {
    applyCheck.mockResolvedValue(false);
    expect(await checkDream("v")).toEqual({ state: "running", agent: "codex", startedAt: "t0", progress });
    expect(calls.some(([name]) => name === "rpc")).toBe(false);
    expect(released()).toBe(true);
  });

  it("is left to the call that has it", async () => {
    answers = [ok(DREAM), ok([])];
    expect(await checkDream("v")).toMatchObject({ state: "running" });
    expect(applyCheck).not.toHaveBeenCalled();
    answers = [ok(DREAM), refused];
    await expect(checkDream("v")).rejects.toThrow("refused");
  });

  it.each([
    [["a"], "1 document could not be read. The next run tries again."],
    [["a", "b"], "2 documents could not be read. The next run tries again."],
  ])("says what could not be read", async (ids, reason) => {
    run.result!.dream.failed = ids.map((docId) => ({ docId, error: "x" }));
    answers.push(ok({}), ok({}), ok({ ...DREAM, run_id: null, error: reason, finished_at: "t1" }));
    expect(await checkDream("v")).toEqual({ state: "idle", agent: "codex", finishedAt: "t1", error: reason });
    expect(calls.find(([name]) => name === "rpc")?.[2]).toMatchObject({ failed: ids, all_failed: false, reason });
  });

  it("ends a run that failed whole, and lets go when ending it fails", async () => {
    run = { status: "failed", progress: null, error: "No model.", result: null };
    answers.push(refused);
    await expect(checkDream("v")).rejects.toThrow("refused");
    expect(applyCheck).not.toHaveBeenCalled();
    expect(calls.find(([name]) => name === "rpc")?.[2]).toMatchObject({ failed: [], all_failed: true, reason: "No model." });
    expect(released()).toBe(true);
  });
});
