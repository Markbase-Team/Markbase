import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { checkpoint, createDoc, type ModelMessage } from "@markbase/shared/docs";
import type { Doc as YDoc } from "yjs";
import type { ScanDeps, ScanLimits } from "../src/server/findings-scan";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";

// Findings as the feature uses them: the scan with its real parts plugged in,
// what a vault's and a document's findings read as, confirming and dismissing,
// and the three endpoints.

const ROW = { id: "doc_1", title: "Pricing", owner_id: "owner_1", tab_group_id: "doc_1", version: 1, content: "", vault_id: "vault_1" };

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

let doc: YDoc;
let canSee = true;
const model = vi.fn();
const scanned = vi.fn();
vi.mock("@markbase/server/llm", () => ({ chatJson: (messages: ModelMessage[]) => model(messages) }));
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => (id === "doc_1" ? ROW : null),
}));
vi.mock("../src/server/doc-crdt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-crdt")>()),
  readDocCrdt: async <T,>(_id: string, _seed: string, fn: (d: YDoc) => T) => fn(doc),
}));
vi.mock("../src/server/confirmations", () => ({
  addConfirmation: async () => ({ by: "human:owner_1", at: "t" }),
  listConfirmations: async () => [{ id: "c1", by: "human:owner_1", at: "2026-12-07T10:00:00.000Z", version: 0 }],
}));
vi.mock("../src/server/vaults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/vaults")>()),
  userCanSeeVault: async () => canSee,
}));
vi.mock("../src/server/members", () => ({ getMemberCapability: async () => null, setMemberPath: async () => true, removeMember: async () => true }));
/** The share link a guest holds, when there is one. */
let guestLink: { doc_id: string; mode: string; capability: string } | null = null;
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => guestLink }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));
vi.mock("../src/server/findings-scan", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/findings-scan")>()),
  scanVaults: (deps: ScanDeps, limits: ScanLimits) => scanned(deps, limits),
}));

const { closeUnchecked, dismissFinding, listDocFindings, listVaultFindings, readDocForScan, runFindingsScan } = await import("../src/server/findings");
const { dismissFindingEndpoint, docFindingsEndpoint, listFindingsEndpoint } = await import("../src/handlers/findings");

const ok = (data: FakeResult["data"]): FakeResult => ({ data, error: null });
const fails = (message: string): FakeResult => ({ data: null, error: { message } });
const has = (call: FakeCall, op: string) => call.ops.some((o) => o.op === op);
const updates = () => calls.filter((c) => c.table === "findings" && has(c, "update")).map((c) => c.ops[0].args[0]);

const FINDING = { id: "f1", vault_id: "vault_1", kind: "conflict", status: "open", how: "Two documents disagree.", found_at: "2026-12-07T10:00:00Z" };
const EVIDENCE = [
  { finding_id: "f1", doc_id: "doc_1", role: "side", quote: "Pro is $29." },
  { finding_id: "f1", doc_id: "doc_2", role: "side", quote: "Pro is $39." },
  { finding_id: "f1", doc_id: null, role: "cause", quote: "A thread says $39." },
];
/** A vault with one conflict between two documents. */
const oneConflict = () => ({
  findings: ok([FINDING]),
  finding_evidence: (call: FakeCall) => ok(has(call, "in") ? EVIDENCE : [{ finding_id: "f1" }, { finding_id: "f1" }]),
  documents: ok([{ id: "doc_1", title: "Pricing" }]),
});
const VIEW = {
  ...FINDING,
  evidence: [
    { doc_id: "doc_1", title: "Pricing", role: "side", quote: "Pro is $29." },
    { doc_id: "doc_2", title: "", role: "side", quote: "Pro is $39." },
    { doc_id: null, title: "", role: "cause", quote: "A thread says $39." },
  ],
};

const PERSON: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
type Ep = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
async function call(ep: Ep, opts: { query?: string; body?: string | { finding?: string | number; note?: string }; guest?: boolean } = {}) {
  const who: Record<string, string> = opts.guest ? { "x-share-token": "tok" } : { [CALLER_HEADER]: serializeCaller(PERSON) };
  const req = new Request(`https://markbase.so/api/v1/docs/x${opts.query ?? ""}`, {
    method: opts.body === undefined ? "GET" : "POST",
    headers: { ...who, "content-type": "application/json" },
    body: opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
  });
  const res = await ep.handle(req, { id: "doc_1" });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  results = {};
  calls = [];
  canSee = true;
  guestLink = null;
  model.mockReset();
  scanned.mockReset();
  doc = createDoc("# Pricing\n\nPro is $29 a month.\n");
  checkpoint(doc, { author: "Jessie", agents: ["claude"] });
});

describe("the scan's real parts", () => {
  it("reads a document's live text, its history and who confirmed it", async () => {
    const read = await readDocForScan("doc_1");
    expect(read).toMatchObject({ id: "doc_1", title: "Pricing", confirmations: [{ by: "human:owner_1", at: "2026-12-07T10:00:00.000Z" }] });
    expect(read?.markdown).toContain("Pro is $29 a month.");
    expect(read?.versions.at(-1)).toMatchObject({ author: "Jessie", agents: ["claude"] });
    expect(await readDocForScan("gone")).toBeNull();
  });

  it("runs every vault with the store, the reader, the model and a deadline under the route's limit", async () => {
    scanned.mockResolvedValueOnce({ vaults: [], errors: [], left: 0 });
    const before = Date.now();
    expect(await runFindingsScan()).toEqual({ vaults: [], errors: [], left: 0 });
    const [deps, limits] = scanned.mock.calls[0] as [ScanDeps, ScanLimits];
    expect(limits.deadline - before).toBeGreaterThanOrEqual(240_000);
    expect(limits.deadline - before).toBeLessThan(300_000);
    expect(deps.now()).toBeGreaterThanOrEqual(before);
    expect(await deps.readDoc("gone")).toBeNull();
    model.mockResolvedValueOnce({ claims: [] });
    expect(await deps.ask([{ role: "user", content: "x" }])).toEqual({ claims: [] });
    expect(model).toHaveBeenCalledWith([{ role: "user", content: "x" }]);
  });
});

describe("a vault's findings", () => {
  it("are the open ones, each with its evidence and the titles of its documents", async () => {
    results = oneConflict();
    expect(await listVaultFindings("vault_1")).toEqual([VIEW]);
    expect(calls.find((c) => c.table === "findings")?.ops.filter((o) => o.op === "eq").map((o) => o.args)).toEqual([["vault_id", "vault_1"], ["status", "open"]]);
  });

  it("are none in a vault that has none, without asking for evidence", async () => {
    results = { findings: ok(null) };
    expect(await listVaultFindings("vault_1")).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("need no documents when the evidence names none", async () => {
    results = { findings: ok([FINDING]), finding_evidence: ok(null) };
    expect(await listVaultFindings("vault_1")).toEqual([{ ...FINDING, evidence: [] }]);
    expect(calls.some((c) => c.table === "documents")).toBe(false);
    results = { findings: ok([FINDING]), finding_evidence: ok([EVIDENCE[0]]), documents: ok(null) };
    expect((await listVaultFindings("vault_1"))[0].evidence[0].title).toBe("");
  });

  it("say which read failed", async () => {
    results = { findings: fails("down") };
    await expect(listVaultFindings("vault_1")).rejects.toThrow("Couldn't read the vault's findings: down");
    results = { findings: ok([FINDING]), finding_evidence: fails("down") };
    await expect(listVaultFindings("vault_1")).rejects.toThrow("Couldn't read the findings' evidence: down");
    results = { findings: ok([FINDING]), finding_evidence: ok(EVIDENCE), documents: fails("down") };
    await expect(listVaultFindings("vault_1")).rejects.toThrow("Couldn't read the documents the findings are about: down");
  });
});

describe("a document's findings", () => {
  it("are the open ones it has evidence on", async () => {
    results = oneConflict();
    expect(await listDocFindings("doc_1")).toEqual([VIEW]);
    expect(calls.find((c) => c.table === "findings")?.ops.find((o) => o.op === "in")?.args).toEqual(["id", ["f1"]]);
  });

  it("are none for a document on no finding", async () => {
    results = { finding_evidence: ok(null) };
    expect(await listDocFindings("doc_1")).toEqual([]);
    results = { finding_evidence: ok([{ finding_id: "f1" }]), findings: ok(null) };
    expect(await listDocFindings("doc_1")).toEqual([]);
  });

  it("say which read failed", async () => {
    results = { finding_evidence: fails("down") };
    await expect(listDocFindings("doc_1")).rejects.toThrow("Couldn't read the document's evidence: down");
    results = { finding_evidence: ok([{ finding_id: "f1" }]), findings: fails("down") };
    await expect(listDocFindings("doc_1")).rejects.toThrow("Couldn't read the document's findings: down");
  });
});

describe("confirming a document", () => {
  it("settles its open unchecked finding, in the confirmer's name", async () => {
    results = { findings: ok([{ ...FINDING, kind: "unchecked", fact_key: "doc:doc_1" }]) };
    await closeUnchecked("vault_1", "doc_1", "human:owner_1");
    expect(updates()).toEqual([expect.objectContaining({ status: "resolved", resolved_by: "human:owner_1", resolution: { by: "human:owner_1", note: null } })]);
  });

  it("does nothing for a document in no vault, with no finding, or with one already closed", async () => {
    await closeUnchecked(null, "doc_1", "human:owner_1");
    expect(calls).toHaveLength(0);
    results = { findings: ok([]) };
    await closeUnchecked("vault_1", "doc_1", "human:owner_1");
    results = { findings: ok([{ ...FINDING, status: "resolved" }]) };
    await closeUnchecked("vault_1", "doc_1", "human:owner_1");
    expect(updates()).toEqual([]);
  });
});

describe("dismissing a finding", () => {
  it("closes one the document is on, with who and why", async () => {
    results = oneConflict();
    expect(await dismissFinding("doc_1", "f1", "agent:claude", "Different plans.")).toBe(true);
    expect(updates()).toEqual([expect.objectContaining({ status: "dismissed", resolved_by: "agent:claude", resolution: { by: "agent:claude", note: "Different plans." } })]);
  });

  it("refuses one the document is not on", async () => {
    results = oneConflict();
    expect(await dismissFinding("doc_1", "other", "agent:claude", null)).toBe(false);
    expect(updates()).toEqual([]);
  });
});

describe("docs_dismissFinding by a guest", () => {
  it("is recorded as a guest's: a guest has no name that lasts", async () => {
    guestLink = { doc_id: "doc_1", mode: "guest", capability: "editor" };
    results = oneConflict();
    expect(await call(dismissFindingEndpoint, { guest: true, body: { finding: "f1" } })).toEqual({ status: 200, body: { dismissed: true } });
    expect(updates()).toEqual([expect.objectContaining({ resolved_by: "guest" })]);
  });
});

describe("docs_docFindings", () => {
  it("answers the document's findings", async () => {
    results = oneConflict();
    expect(await call(docFindingsEndpoint)).toEqual({ status: 200, body: { findings: [VIEW] } });
  });
});

describe("docs_listFindings", () => {
  it("needs a vault the caller can see", async () => {
    expect(await call(listFindingsEndpoint)).toEqual({ status: 400, body: { error: "Name the vault: ?vault=<id>." } });
    canSee = false;
    expect(await call(listFindingsEndpoint, { query: "?vault=vault_9" })).toEqual({ status: 404, body: { error: "Vault not found" } });
  });

  it("answers the vault's findings", async () => {
    results = oneConflict();
    expect(await call(listFindingsEndpoint, { query: "?vault=vault_1" })).toEqual({ status: 200, body: { findings: [VIEW] } });
  });
});

describe("docs_dismissFinding", () => {
  it("needs the finding named", async () => {
    const missing = { status: 400, body: { error: 'Name the finding: { "finding": "<id>" }.' } };
    expect(await call(dismissFindingEndpoint, { body: "not json" })).toEqual(missing);
    expect(await call(dismissFindingEndpoint, { body: {} })).toEqual(missing);
    expect(await call(dismissFindingEndpoint, { body: { finding: 7 } })).toEqual(missing);
  });

  it("answers 404 for a finding the document is not on", async () => {
    results = oneConflict();
    expect(await call(dismissFindingEndpoint, { body: { finding: "other" } })).toEqual({ status: 404, body: { error: "This document has no such open finding." } });
  });

  it("dismisses as the caller, keeping a note that says something", async () => {
    results = oneConflict();
    expect(await call(dismissFindingEndpoint, { body: { finding: "f1", note: "  Different plans. " } })).toEqual({ status: 200, body: { dismissed: true } });
    expect(await call(dismissFindingEndpoint, { body: { finding: "f1", note: "   " } })).toEqual({ status: 200, body: { dismissed: true } });
    expect(updates().map((u) => (u as { resolution: { by: string; note: string | null } }).resolution)).toEqual([
      { by: "human:owner_1", note: "Different plans." },
      { by: "human:owner_1", note: null },
    ]);
  });
});
