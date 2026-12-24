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
const sendNudges = vi.fn(async () => 1);
vi.mock("@markbase/server/nudges", () => ({ sendNudges: (...args: []) => sendNudges(...args) }));
vi.mock("../src/server/vaults", () => ({ getVault: async () => ({ owner_id: "o" }) }));
vi.mock("../src/server/vault-team", () => ({ listVaultPeople: async () => ["o", "m"] }));
vi.mock("../src/server/dream-files", () => ({ dreamFiles: async () => new Map() }));

const { checkDream, withoutDocuments } = await import("../src/server/dream");

const progress = { stage: "check" as const, done: 2, total: 2 };
const DREAM = { vault_id: "v", project_id: "p", run_id: "r", error: null, started_at: "t0", finished_at: null };
const check = { disagreements: [], failed: [], waiting: [] };
const ok = (data: object): Answer => ({ data, error: null });
const refused: Answer = { data: null, error: new Error("refused") };
const released = () => calls.some(([name, arg]) => name === "update" && "saving_at" in arg && (arg as { saving_at: string | null }).saving_at === null);

beforeEach(() => {
  // The dream, the claim, and that it has read no document that was made private.
  answers = [ok(DREAM), ok([{ vault_id: "v" }]), ok([])];
  calls.length = 0;
  applyCheck.mockReset().mockResolvedValue(true);
  run = { status: "completed", progress, error: null, result: { dream: { failed: [] }, check } };
});

describe("a page, when a document it cites was made private during the run", () => {
  const PAY = '- pay is 9000. [Pay](d1): "pay: 9000"';
  const KEEP = '- office is Riga. [Keep](d2): "office: Riga"';
  it("is saved without what that document said", () => {
    const body = `Pay is 9000. [Pay](d1): "pay: 9000"\n\n## Facts\n${PAY}\n${KEEP}\n- Out of date: Pay says 9000, Keep says 1. [Keep](d2): "pay: 1"`;
    expect(withoutDocuments(body, ["d1"])).toBe(`\n## Facts\n${KEEP}`);
    // Nothing of it here: the page as it is.
    expect(withoutDocuments(KEEP, ["d1"])).toBe(KEEP);
    expect(withoutDocuments(body, [])).toBe(body);
    // A note alone may still tell what it said.
    expect(withoutDocuments(`${KEEP}\nDisputed, ask a person: Pay says 9000. [Keep](d2): "pay: 1"`, ["d1"])).toBe(KEEP);
    expect(withoutDocuments(`${KEEP}\n${PAY}\n- Not accepted yet: the 2 lines below.\n${PAY}`, ["d1"])).toBe(KEEP);
  });
  it("keeps the notes of a check that ran without that document", () => {
    const noted = `- Not accepted yet: the line below.\n${KEEP}`;
    expect(withoutDocuments(noted, ["d1"], false)).toBe(noted);
    expect(withoutDocuments(`${noted}\n${PAY}`, ["d1"], false)).toBe(noted);
  });
  it.each([
    "Disputed, ask a person",
    "Out of date",
    "Changes on 2027-03-01",
    "The line below is disputed, ask a person",
    "The line below is out of date",
    "The line below changes on 2027-03-01",
  ])("loses the check's note \"%s: …\", beside a line or in a list", (label) => {
    const note = `${label}: Pay says 9000. [Keep](d2): "pay: 1"`;
    expect(withoutDocuments(`${note}\n${KEEP}\n- ${note}`, ["d1"])).toBe(KEEP);
  });
  it("is not saved when nothing else is on it", () => {
    expect(withoutDocuments(`## Facts\n${PAY}`, ["d1"])).toBeNull();
  });
});

describe("saving a run", () => {
  it("is still going while disagreements are left, and lets the next call go on", async () => {
    applyCheck.mockResolvedValue(false);
    expect(await checkDream("v")).toEqual({ state: "running", startedAt: "t0", progress });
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
    expect(await checkDream("v")).toEqual({ state: "idle", finishedAt: "t1", error: reason });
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
