import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConflictOf } from "../src/server/conflicts";
import type { DocumentRow } from "../src/server/documents";
import type { ZerothCheck } from "../src/server/zeroth";

// The database refusing, at each step of handling what a dream found: the
// error is thrown, for the next call to try again, and never read as "none".
// What happens when it answers is conflicts.live.test.ts.

interface Answer {
  data: object[] | null;
  error: Error | null;
}
/** What each query answers, in the order they are made. */
let answers: Answer[] = [];
const writes: object[] = [];
/** A query: any filter gives itself, and awaiting it takes the next answer. */
const query: object = new Proxy({}, {
  get: (_t, name) => {
    if (name === "then") return (done: (a: Answer) => void) => done(answers.shift() ?? { data: [], error: null });
    return (first: object) => {
      if (name === "upsert") writes.push(first);
      return query;
    };
  },
});
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ from: () => query }) } }));
let row: Partial<DocumentRow> | null = null;
vi.mock("../src/server/documents", () => ({ getDocument: async () => row }));
vi.mock("../src/server/doc-crdt", () => ({ readDocCrdt: async () => null, editDocCrdt: async () => ({ result: true }) }));
const editAsDream = vi.fn(async () => "edited");
const stillInKnowledge = vi.fn(async (_vaultId: string, ids: string[]) => ids);
vi.mock("../src/server/dream-files", () => ({ editAsDream: () => editAsDream(), stillInKnowledge: (vaultId: string, ids: string[]) => stillInKnowledge(vaultId, ids) }));

const C = await import("../src/server/conflicts");

const ok = (...data: object[]): Answer => ({ data, error: null });
const refused: Answer = { data: null, error: new Error("refused") };
const check = (kind: "conflict" | "outdated"): ZerothCheck => ({
  disagreements: [{ id: "f", kind, how: "", sides: [{ docId: "a", title: "A", role: kind === "conflict" ? "side" : "cause", anchor: { exact: "1" } }, { docId: "b", title: "B", role: kind === "conflict" ? "side" : "outdated", anchor: { exact: "2" }, correction: "1" }] }],
  failed: [],
  waiting: [],
});
const conflict: ConflictOf = { vaultId: "v", id: "f", reason: "", newer: null, mine: { docId: "a", quote: "1", correction: null }, other: { docId: "b", quote: "2", correction: "1" } };

beforeEach(() => {
  answers = [];
  writes.length = 0;
  row = { id: "b", content: "", tab_group_id: "b" };
  editAsDream.mockReset().mockResolvedValue("edited");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the database refusing", () => {
  it.each([
    ["what was done before", [refused]],
    ["keeping what was done", [ok(), refused]],
    ["the open ones", [ok(), ok(), refused]],
    ["dropping a fixed one", [ok(), ok(), ok({ finding_id: "gone", doc_id: "a", other_id: "b" }), refused]],
  ])("applyCheck: %s", async (_step, given) => {
    answers = given;
    await expect(C.applyCheck("v", check("conflict"))).rejects.toThrow("refused");
  });

  it.each([
    ["whether it is still open", [refused]],
    ["keeping what was done again", [ok({ finding_id: "f" }), refused]],
  ])("applyCheck, for an open one: %s", async (_step, given) => {
    answers = [ok({ finding_id: "f", kind: "conflict", reason: "Before.", state: "open" }), ...given];
    await expect(C.applyCheck("v", check("conflict"))).rejects.toThrow("refused");
  });

  it("applyCheck: writes nothing over one a person settled in the meantime", async () => {
    answers = [ok({ finding_id: "f", kind: "conflict", reason: "Before.", state: "open" }), ok()];
    expect(await C.applyCheck("v", check("outdated"))).toBe(true);
    expect(editAsDream).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("applyCheck: which documents are read", async () => {
    stillInKnowledge.mockRejectedValueOnce(new Error("refused"));
    await expect(C.applyCheck("v", check("conflict"))).rejects.toThrow("refused");
  });

  it("everywhere else", async () => {
    for (const run of [() => C.retrySkippedConflicts("v"), () => C.dropConflictsFor("v", ["a"]), () => C.conflictsOf("a"), () => C.settleConflict(conflict, "both", { kind: "user", userId: "u", name: "U" })]) {
      answers = [refused];
      await expect(run()).rejects.toThrow("refused");
    }
  });
});

describe("a correction that fails", () => {
  const state = async (given: Answer[]) => {
    answers = [ok(), ...given];
    expect(await C.applyCheck("v", check("outdated"))).toBe(true);
    return writes.pop();
  };

  it("is tried again on the next run, and does not hold up the rest", async () => {
    expect(await state([refused])).toMatchObject({ state: "skipped", doc_id: "b", other_id: "a" });
    expect(await state([ok(), refused])).toMatchObject({ state: "skipped" });
    editAsDream.mockRejectedValue(new Error("store unreachable"));
    expect(await state([])).toMatchObject({ state: "skipped" });
    row = null;
    expect(await state([])).toMatchObject({ state: "skipped" });
  });
});

it("settles nothing when the other document is gone", async () => {
  row = null;
  expect(await C.settleConflict(conflict, "this", { kind: "user", userId: "u", name: "U" })).toBe(false);
});
