import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";

// The flags store against a Supabase that answers from canned rows: what
// each call asks for, and what it makes of the answer.

let results: Record<string, FakeResult | ((call: FakeCall) => FakeResult)> = {};
let calls: FakeCall[] = [];
vi.mock("@markbase/server/supabase", () => ({
  supabase: {
    schema: (schema: string) => {
      const fake = fakeSupabase(results);
      const from = fake.supabase.schema(schema).from;
      return {
        from: (table: string) => {
          const builder = from(table);
          calls.push(fake.calls.at(-1)!);
          return builder;
        },
      };
    },
  },
}));

const { anyWordQuery, docFlagsStore: store } = await import("../src/server/doc-flags-store");

const ok = (data: FakeResult["data"]): FakeResult => ({ data, error: null });
const ops = (table: string, nth = 0) => calls.filter((c) => c.table === table)[nth].ops;
const has = (call: FakeCall, op: string) => call.ops.some((o) => o.op === op);
const STATEMENT = { id: "c1", vault_id: "v1", doc_id: "d1", fact_key: "pro.price", subject: "Pro monthly price", value: "$29", quote: "Pro is $29.", as_of: "2026-12-01T00:00:00Z" };
const FLAG = { id: "f1", vault_id: "v1", kind: "conflict", fact_key: "pro.price", how: "h", status: "open", evidence_sig: "s", found_at: "t" };

beforeEach(() => {
  results = {};
  calls = [];
});

describe("anyWordQuery", () => {
  it("is the subject's words of three letters or more, once each, any of them", () => {
    expect(anyWordQuery("Pro plan: the Pro monthly price is")).toBe("pro | plan | the | monthly | price");
    expect(anyWordQuery("a b")).toBe("");
  });
});

describe("vaults and their cursors", () => {
  it("lists every vault, the one scanned longest ago first", async () => {
    results = { vaults: ok([{ id: "a" }, { id: "b" }, { id: "c" }]), scan_cursors: ok([{ vault_id: "a", last_run_at: "2026-12-07T09:00:00Z" }, { vault_id: "c", last_run_at: null }]) };
    expect(await store.vaultsToScan("vault")).toEqual(["b", "c", "a"]);
    results = { vaults: ok(null), scan_cursors: ok(null) };
    expect(await store.vaultsToScan("vault")).toEqual([]);
  });

  it("takes a vault only when nobody holds it", async () => {
    results = { scan_cursors: (call) => ok(has(call, "update") ? [{ vault_id: "v1" }] : null) };
    expect(await store.lock("v1", "vault", "now", "later")).toBe(true);
    expect(ops("scan_cursors", 1).find((o) => o.op === "or")?.args).toEqual(["locked_until.is.null,locked_until.lt.now"]);
    results = { scan_cursors: ok(null) };
    expect(await store.lock("v1", "vault", "now", "later")).toBe(false);
  });

  it("lets a vault go, moving the cursor only when there is a new one", async () => {
    results = { scan_cursors: ok(null) };
    await store.unlock("v1", "vault", "now", "2026-12-07T10:00:00Z", null);
    await store.unlock("v1", "vault", "now", null, "it broke");
    expect(ops("scan_cursors", 0)[0].args[0]).toEqual({ locked_until: null, last_run_at: "now", last_error: null, cursor: "2026-12-07T10:00:00Z" });
    expect(ops("scan_cursors", 1)[0].args[0]).toEqual({ locked_until: null, last_run_at: "now", last_error: "it broke" });
  });

  it("reads where a source got to", async () => {
    results = { scan_cursors: ok([{ cursor: "t1" }]) };
    expect(await store.cursorOf("v1", "vault")).toBe("t1");
    results = { scan_cursors: ok([]) };
    expect(await store.cursorOf("v1", "vault")).toBeNull();
  });
});

describe("signals", () => {
  it("lists the live documents changed after the cursor: new rows, and edits to their snapshots", async () => {
    results = {
      documents: ok([{ id: "d1", title: "A", updated_at: "t2" }, { id: "d2", title: "B", updated_at: "t5" }]),
      // d2 was edited before its row last moved, d3 only edited; the API gives the one document, the types a list.
      doc_crdt: ok([
        { version: 4, updated_at: "t3", documents: { id: "d2", title: "B" } },
        { version: 7, updated_at: "t4", documents: [{ id: "d3", title: "C" }] },
      ]),
    };
    expect(await store.changedDocs("v1", "t1", 10)).toEqual([
      { id: "d1", title: "A", version: 0, updated_at: "t2" },
      { id: "d3", title: "C", version: 7, updated_at: "t4" },
      { id: "d2", title: "B", version: 4, updated_at: "t5" },
    ]);
    expect(ops("documents").find((o) => o.op === "gt")?.args).toEqual(["updated_at", "t1"]);
    expect(ops("doc_crdt").find((o) => o.op === "gt")?.args).toEqual(["updated_at", "t1"]);
    expect(ops("doc_crdt").filter((o) => o.op === "eq" || o.op === "is").map((o) => o.args)).toEqual([["documents.vault_id", "v1"], ["documents.deleted_at", null]]);

    results = { documents: ok(null), doc_crdt: ok(null) };
    expect(await store.changedDocs("v1", null, 10)).toEqual([]);
    expect(ops("documents", 1).some((o) => o.op === "gt")).toBe(false);
  });

  it("takes nothing newer than a list cut short at the limit, so the cursor steps past no change", async () => {
    results = {
      documents: ok([{ id: "d1", title: "A", updated_at: "t2" }, { id: "d2", title: "B", updated_at: "t3" }]),
      doc_crdt: ok([{ version: 2, updated_at: "t9", documents: { id: "d4", title: "D" } }]),
    };
    // Two rows is the limit: there may be more after t3, so the edit at t9 waits for the next scan.
    expect((await store.changedDocs("v1", "t1", 2)).map((d) => d.id)).toEqual(["d1", "d2"]);
  });

  it("keeps signals once, and asks nothing for none", async () => {
    results = { signals: ok(null) };
    await store.addSignals([]);
    expect(calls).toHaveLength(0);
    await store.addSignals([{ vault_id: "v1", source: "vault", kind: "doc.changed", external_id: "d1@1", at: "t", actor: "markbase", title: "A", doc_id: "d1" }]);
    expect(ops("signals")[0].args[1]).toEqual({ onConflict: "vault_id,source,external_id", ignoreDuplicates: true });
  });

  it("reads the pending ones newest first, and a document's last meaning", async () => {
    results = { signals: ok([{ id: "s1" }]) };
    expect(await store.pendingSignals("v1", 5)).toEqual([{ id: "s1" }]);
    results = { signals: ok(null) };
    expect(await store.pendingSignals("v1", 5)).toEqual([]);
    expect(await store.lastMeaning("d1")).toBeNull();
    results = { signals: ok([{ refs: { meaning: "abc" } }]) };
    expect(await store.lastMeaning("d1")).toBe("abc");
    results = { signals: ok([{ refs: null }]) };
    expect(await store.lastMeaning("d1")).toBeNull();
  });

  it("finishes a signal, or puts it back with what went wrong", async () => {
    results = { signals: ok(null) };
    await store.finishSignal("s1", "processed", "now", { meaning: "abc" });
    await store.finishSignal("s1", "pending", "now", { error: "no answer", attempts: 2 });
    expect(ops("signals", 0)[0].args[0]).toEqual({ state: "processed", processed_at: "now", last_error: null, refs: { meaning: "abc" } });
    expect(ops("signals", 1)[0].args[0]).toEqual({ state: "pending", processed_at: null, last_error: "no answer", attempts: 2 });
  });
});

describe("statements", () => {
  it("retires a document's live statements and keeps new ones", async () => {
    results = { statements: ok([STATEMENT]) };
    await store.retireStatements("d1", "now");
    expect(ops("statements")[0].args[0]).toEqual({ retired_at: "now" });
    expect(await store.addStatements([])).toEqual([]);
    const { id: _id, ...fresh } = STATEMENT;
    expect(await store.addStatements([fresh])).toEqual([STATEMENT]);
    results = { statements: ok(null) };
    expect(await store.addStatements([fresh])).toEqual([]);
  });

  it("finds statements with the same key or the same words, in other documents, once each", async () => {
    const other = { ...STATEMENT, id: "c2", doc_id: "d2" };
    const worded = { ...STATEMENT, id: "c3", doc_id: "d3", fact_key: "pro.cost" };
    results = { statements: (call) => ok(has(call, "textSearch") ? [other, worded] : [other]) };
    expect((await store.relatedStatements(STATEMENT, 5)).map((c) => c.id)).toEqual(["c2", "c3"]);
    expect(ops("statements", 1).find((o) => o.op === "textSearch")?.args).toEqual(["subject", "pro | monthly | price", { config: "simple" }]);
    expect(ops("statements", 0).find((o) => o.op === "neq")?.args).toEqual(["doc_id", "d1"]);

    // A subject with no searchable words is matched by key alone.
    calls = [];
    results = { statements: ok(null) };
    expect(await store.relatedStatements({ ...STATEMENT, subject: "a b" }, 5)).toEqual([]);
    expect(calls).toHaveLength(1);
    results = { statements: (call) => ok(has(call, "textSearch") ? null : [other]) };
    expect(await store.relatedStatements(STATEMENT, 5)).toHaveLength(1);
  });

  it("sets a statement's key", async () => {
    results = { statements: ok(null) };
    await store.setFactKey("c1", "pro.price");
    expect(ops("statements")[0].args[0]).toEqual({ fact_key: "pro.price" });
  });
});

describe("flags and their evidence", () => {
  it("finds, keeps and updates a flag", async () => {
    results = { doc_flags: ok([FLAG]) };
    expect(await store.findFlag("v1", "conflict", "pro.price")).toEqual(FLAG);
    expect(await store.insertFlag({ vault_id: "v1", kind: "conflict", fact_key: "pro.price", how: "h", evidence_sig: "s" })).toEqual(FLAG);
    await store.updateFlag("f1", { status: "resolved", updated_at: "now" });
    expect(ops("doc_flags", 2)[0].args[0]).toEqual({ status: "resolved", updated_at: "now" });
    results = { doc_flags: ok([]) };
    expect(await store.findFlag("v1", "conflict", "none")).toBeNull();
  });

  it("reads, adds and removes evidence", async () => {
    const row = { id: "e1", flag_id: "f1", doc_id: "d1", statement_id: "c1", role: "side", quote: "q" };
    results = { doc_flag_evidence: ok([row]) };
    expect(await store.listEvidence("f1")).toEqual([row]);
    await store.addEvidence([]);
    await store.addEvidence([{ flag_id: "f1", doc_id: "d1", statement_id: null, role: "side", quote: null }]);
    await store.removeEvidence("f1", "d1");
    expect(calls.map((c) => c.ops[0].op)).toEqual(["select", "insert", "delete"]);
    results = { doc_flag_evidence: ok(null) };
    expect(await store.listEvidence("f1")).toEqual([]);
  });

  it("reads the open conflict and outdated flags a document is on", async () => {
    results = { doc_flag_evidence: ok([{ flag_id: "f1" }, { flag_id: "f1" }]), doc_flags: ok([FLAG]) };
    expect(await store.openFlagsOnDoc("d1")).toEqual([FLAG]);
    expect(ops("doc_flags").find((o) => o.op === "in")?.args).toEqual(["id", ["f1"]]);
    results = { doc_flag_evidence: ok([{ flag_id: "f1" }]), doc_flags: ok(null) };
    expect(await store.openFlagsOnDoc("d1")).toEqual([]);
    results = { doc_flag_evidence: ok(null) };
    expect(await store.openFlagsOnDoc("d1")).toEqual([]);
  });
});

describe("a call that fails", () => {
  it("says which one it was", async () => {
    results = { doc_flags: { data: null, error: { message: "connection refused" } } };
    await expect(store.findFlag("v1", "conflict", "k")).rejects.toThrow("Couldn't read the flag: connection refused");
  });
});
