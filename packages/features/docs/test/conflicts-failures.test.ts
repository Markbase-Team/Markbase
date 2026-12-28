import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConflictOf } from "../src/server/conflicts";
import type { DocumentRow } from "../src/server/documents";
import type { MarkdreamFinding, MarkdreamTarget } from "../src/server/markdream";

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
const stillInKnowledge = vi.fn(async (_vaultId: string, ids: string[]) => new Map(ids.map((id) => [id, `${id}.md`])));
vi.mock("../src/server/dream-files", () => ({ livePages: async () => [], editAsDream: () => editAsDream(), stillInKnowledge: (vaultId: string, ids: string[]) => stillInKnowledge(vaultId, ids) }));

const C = await import("../src/server/conflicts");
const { newRunNotes } = await import("../src/server/dream-runs");

const ok = (...data: object[]): Answer => ({ data, error: null });
const refused: Answer = { data: null, error: new Error("refused") };
const place = (id: string, exact: string, newText?: string): MarkdreamTarget => ({ in: "document", id, title: id, anchor: { exact, prefix: "", suffix: "", line: 1 }, ...(newText === undefined ? {} : { newText }) });
const found = (kind: "conflict" | "outdated"): { findings: MarkdreamFinding[]; unchecked: string[] } => ({
  findings: [{ id: "f", kind, action: "change", reason: "", ...(kind === "conflict" ? { targets: [place("a", "1"), place("b", "2")], evidence: [] } : { targets: [place("b", "2", "1")], evidence: [place("a", "1")] }) }],
  unchecked: [],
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
    ["keeping what was done", [ok(), ok(), refused]],
    ["which documents are marked as a whole", [ok(), refused]],
    ["the open ones", [ok(), ok(), ok(), refused]],
    ["dropping a fixed one", [ok(), ok(), ok(), ok({ finding_id: "gone", doc_id: "a", quote: "x", other_id: "b" }), refused]],
  ])("applyFindings: %s", async (_step, given) => {
    answers = given;
    await expect(C.applyFindings("v", found("conflict"), newRunNotes())).rejects.toThrow("refused");
  });

  it.each([
    ["whether it is still open", [refused]],
    ["keeping what was done again", [ok({ finding_id: "f" }), refused]],
  ])("applyFindings, for an open one: %s", async (_step, given) => {
    answers = [ok({ finding_id: "f", kind: "conflict", reason: "Before.", state: "open" }), ok(), ...given];
    await expect(C.applyFindings("v", found("conflict"), newRunNotes())).rejects.toThrow("refused");
  });

  it("applyFindings: writes nothing over one a person settled in the meantime", async () => {
    answers = [ok({ finding_id: "f", kind: "conflict", reason: "Before.", state: "open" }), ok(), ok()];
    expect(await C.applyFindings("v", found("outdated"), newRunNotes())).toBe(true);
    expect(editAsDream).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("applyFindings: which documents are read", async () => {
    stillInKnowledge.mockRejectedValueOnce(new Error("refused"));
    await expect(C.applyFindings("v", found("conflict"), newRunNotes())).rejects.toThrow("refused");
  });

  it("applyFindings: the passages of a document that is marked as a whole", async () => {
    answers = [ok({ doc_id: "b" }), refused];
    await expect(C.applyFindings("v", { findings: [], settled: [], done: [] }, newRunNotes())).rejects.toThrow("refused");
  });

  it("everywhere else", async () => {
    for (const run of [() => C.retrySkippedConflicts("v"), () => C.dropConflictsFor("v", ["a"]), () => C.conflictsOf("a"), () => C.replacementOf("a"), () => C.saidToHold("a"), () => C.findingsOf("v"), () => C.settleConflict(conflict, "both", { kind: "user", userId: "u", name: "U" })]) {
      answers = [refused];
      await expect(run()).rejects.toThrow("refused");
    }
  });
});

describe("a correction that fails", () => {
  const state = async (given: Answer[]) => {
    answers = [ok(), ok(), ...given];
    expect(await C.applyFindings("v", found("outdated"), newRunNotes())).toBe(true);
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
