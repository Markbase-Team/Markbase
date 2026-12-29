import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MarkdreamMemory, MarkdreamRun } from "../src/server/markdream";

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
let run: Partial<MarkdreamRun>;
vi.mock("../src/server/markdream", () => ({ markdream: { run: async () => run, drop: async () => {} } }));
const applyFindings = vi.fn(async () => true);
vi.mock("../src/server/conflicts", () => ({ applyFindings: () => applyFindings(), retrySkippedConflicts: async () => Promise.reject(new Error("refused")) }));
const writeIndex = vi.fn(async () => {});
vi.mock("../src/server/dream-index", () => ({ writeIndex: () => writeIndex() }));
const sendNudges = vi.fn(async () => 1);
vi.mock("@markbase/server/nudges", () => ({ sendNudges: (...args: []) => sendNudges(...args) }));
vi.mock("../src/server/vaults", () => ({ getVault: async () => ({ owner_id: "o" }) }));
vi.mock("../src/server/vault-team", () => ({ listVaultPeople: async () => ["o", "m"] }));
vi.mock("../src/server/dream-files", () => ({ dreamFiles: async () => new Map(), movedOutOfKnowledge: async () => [], textsKept: async () => [] }));

const { checkDream, startOwnDream, withoutDocuments } = await import("../src/server/dream");

const progress = { stage: "check" as const, done: 2, total: 2 };
const memory: MarkdreamMemory = { version: 1, dream: { docs: {}, pages: {}, moved: {} }, check: { docs: {}, pairs: {} }, pages: {} };
const DREAM = { vault_id: "v", run_id: "r", read_key: "k", memory: null, error: null, started_at: "t0", finished_at: null };
const ok = (data: object): Answer => ({ data, error: null });
const refused: Answer = { data: null, error: new Error("refused") };
/** What was written of the run that ended. */
const ended = () => calls.flatMap(([name, arg]) => (name === "update" && "read_key" in arg ? [arg] : []));
const released = () => calls.some(([name, arg]) => name === "update" && "saving_at" in arg && (arg as { saving_at: string | null }).saving_at === null);

beforeEach(() => {
  // The dream, and the claim.
  answers = [ok(DREAM), ok([{ vault_id: "v" }])];
  calls.length = 0;
  applyFindings.mockReset().mockResolvedValue(true);
  run = { status: "completed", progress, error: null, result: { pages: [], findings: [], failed: [], unchecked: [], memory } };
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
    expect(withoutDocuments(noted, ["d1"], new Set(["- Not accepted yet: the line below."]))).toBe(noted);
    expect(withoutDocuments(`${noted}\n${PAY}`, ["d1"], new Set(["- Not accepted yet: the line below."]))).toBe(noted);
  });
  it("loses a note a person changed, or an older one, even then", () => {
    expect(withoutDocuments(`- Not accepted yet: the line below, says Sam.\n${KEEP}`, ["d1"], new Set(["- Not accepted yet: the line below."]))).toBe(KEEP);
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

describe("a run its owner does", () => {
  const VAULT = { id: "v", owner_id: "o" } as Parameters<typeof startOwnDream>[0];
  const idle = ok({ ...DREAM, run_id: null });
  it("is one of two that were started at the same time", async () => {
    answers = [ok({}), idle, idle, ok([]), ok({ ...DREAM, run_id: "theirs" })];
    expect(await startOwnDream(VAULT)).toEqual({ going: "theirs" });
  });
  it("is given up when it can't be made ready, so the next one can start", async () => {
    answers = [ok({}), idle, idle, ok([{ vault_id: "v" }])];
    await expect(startOwnDream(VAULT)).rejects.toThrow("refused");
    expect(ended()).toEqual([{ run_id: null, read_key: null, started_at: "t0" }]);
  });
});

describe("saving a run", () => {
  it("is still going while disagreements are left, and lets the next call go on", async () => {
    applyFindings.mockResolvedValue(false);
    expect(await checkDream("v")).toEqual({ state: "running", startedAt: "t0", waiting: false, progress });
    expect(ended()).toEqual([]);
    expect(released()).toBe(true);
  });

  it.each([
    ["taking the run's files off the list of changes", 0],
    ["what is left of it", 1],
    ["taking off what it wrote itself", 2],
  ])("fails, and lets go, when the database refuses %s", async (_step, at) => {
    // First, that no month pays for the run.
    answers.push(ok([]), ...Array.from({ length: at }, () => ok([])), refused);
    await expect(checkDream("v")).rejects.toThrow("refused");
    expect(ended()).toEqual([]);
    expect(released()).toBe(true);
  });

  it("is left to the call that has it", async () => {
    answers = [ok(DREAM), ok([])];
    expect(await checkDream("v")).toMatchObject({ state: "running" });
    expect(applyFindings).not.toHaveBeenCalled();
    answers = [ok(DREAM), refused];
    await expect(checkDream("v")).rejects.toThrow("refused");
  });

  it.each([
    [["a"], "1 document could not be read. The next run tries again."],
    [["a", "b"], "2 documents could not be read. The next run tries again."],
  ])("says what could not be read", async (ids, reason) => {
    run.result!.failed = ids.map((id) => ({ id, error: "x" }));
    // That no month pays for the run. The list of changes: done, what is left of it, and the dream's own taken off. The run and the dream end, and letting go.
    answers.push(ok([]), ok({}), ok([]), ok({}), ok({}), ok({}), ok({}), ok({ ...DREAM, run_id: null, error: reason, finished_at: "t1" }));
    expect(await checkDream("v")).toEqual({ state: "idle", finishedAt: "t1", error: reason });
    expect(ended()).toMatchObject([{ run_id: null, read_key: null, memory, error: reason }]);
  });

  it.each([
    ["limit" as const, "The run reached its spending limit. The next run goes on from there."],
    ["model" as const, "The model stopped answering. The next run goes on from there."],
  ])("says why an agent ended before it was through (%s), and keeps what it was not through with", async (endedBy, reason) => {
    run.result = { pages: [], findings: [], settled: [], done: ["d1", "p1"], failed: [], endedBy };
    answers[0] = ok({ ...DREAM, memory });
    const page = Array.from({ length: 1000 }, (_, i) => ({ doc_id: `x${i}`, page_id: null }));
    // That no month pays for the run, and the list of changes, in two parts. Then as for any run.
    answers.push(ok([]), ok(page), ok([{ doc_id: "d1", page_id: null }, { doc_id: "f1", page_id: "p1" }, { doc_id: "f2", page_id: "p2" }]), ok({}), ok([]), ok({}), ok({}), ok({}), ok({}), ...(endedBy === "model" ? [ok({})] : []), ok({ ...DREAM, run_id: null, error: reason, finished_at: "t1" }));
    expect(await checkDream("v")).toMatchObject({ state: "idle", error: reason });
    const [, , args] = calls.find(([name]) => name === "rpc")!;
    expect((args as { failed: string[] }).failed).toEqual([...page.map((c) => c.doc_id), "f2"]);
    // An agent gives nothing to remember: what the fixed steps did stays theirs.
    expect(ended()).toMatchObject([{ memory, error: reason }]);
  });

  it("is saved without its first page, when that cannot be written", async () => {
    writeIndex.mockRejectedValueOnce(new Error("refused"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    answers.push(ok([]), ok({}), ok([]), ok({}), ok({}), ok({}), ok({}), ok({ ...DREAM, run_id: null, finished_at: "t1" }));
    expect(await checkDream("v")).toEqual({ state: "idle", finishedAt: "t1", error: null });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("ends a run that failed whole, and lets go when ending it fails", async () => {
    run = { status: "failed", progress: null, error: "No model.", result: null };
    answers.push(ok({}), ok({}), refused);
    await expect(checkDream("v")).rejects.toThrow("refused");
    expect(applyFindings).not.toHaveBeenCalled();
    // What it remembered stays, and so does its list of changes.
    expect(ended()).toMatchObject([{ memory: null, error: "No model." }]);
    expect(calls.some(([name]) => name === "rpc")).toBe(false);
    expect(released()).toBe(true);
  });
});
