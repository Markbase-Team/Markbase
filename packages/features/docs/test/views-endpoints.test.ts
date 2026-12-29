import { describe, it, expect, vi, beforeEach } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { createDoc, getMarkdown, type ViewDoc, type ViewSpec } from "@markbase/shared/docs";
import type { Doc as YDoc } from "yjs";

// The view and property endpoints with the database at arm's length: the
// candidate query and the saved views are stand-ins, documents are in-memory
// CRDTs. What is under test is how each endpoint chooses a view, what it asks
// for, what it refuses, and what it writes. The same flows run against a
// real Supabase in doc-types.live.test.ts.

const queryDocuments = vi.fn();
const findSavedView = vi.fn();
const saveView = vi.fn();
const docs = new Map<string, YDoc>();
let edits: { id: string; label?: string }[];

const row = (id: string) => ({ id, title: id, owner_id: "owner_1", tab_group_id: id, version: 1, content: "" });

vi.mock("../src/server/query-documents", () => ({ queryDocuments: (input: unknown) => queryDocuments(input) }));
vi.mock("../src/server/saved-views", () => ({
  findSavedView: (...a: unknown[]) => findSavedView(...a),
  listSavedViews: async () => [],
  saveView: (input: unknown) => saveView(input),
}));
vi.mock("../src/server/vaults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/vaults")>()),
  isInVault: async (v: string) => v !== "a0000000-0000-4000-8000-000000000001", roleInVault: async (v: { owner_id: string }, userId: string) => (v.owner_id === userId ? "owner" : null), listTeamVaultsOfOthers: async () => [], userOwnsVault: async (v: string) => v !== "someone_elses",
  ensureDefaultVault: async () => ({ id: "vault_default" }),
}));
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => (docs.has(id) ? row(id) : null),
}));
vi.mock("../src/server/doc-crdt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-crdt")>()),
  readDocCrdt: async (id: string, _seed: string, fn: (d: YDoc) => unknown) => fn(docs.get(id)!),
  editDocCrdt: async (id: string, _seed: string, by: { label?: string }, fn: (d: YDoc) => unknown) => {
    edits.push({ id, label: by.label });
    const result = fn(docs.get(id)!);
    return { result, markdown: getMarkdown(docs.get(id)!), docJson: null };
  },
}));
vi.mock("../src/server/members", () => ({
  getDocAccess: async (d: string, u: string) => (u === "viewer_1" && d === "readonly" ? { capability: "viewer", team: false } : null),
  teamDocs: async () => new Set(),
  setMemberPath: async () => true,
  removeMember: async () => true,
}));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const H = await import("../src/handlers/views");

const PERSON: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
const VIEWER: Caller = { via: "session", ownerId: "viewer_1", email: "v@example.com" };
const AGENT: Caller = { via: "api_key", ownerId: "owner_1", key: { id: "key_1", provider: "claude_code", capability: null } };

type Ep = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
async function call(ep: Ep, caller: Caller, opts: { id?: string; query?: string; body?: unknown } = {}) {
  const req = new Request(`https://markbase.so/api/v1/x${opts.query ?? ""}`, {
    method: opts.body === undefined ? "GET" : "POST",
    headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const res = await ep.handle(req, opts.id ? { id: opts.id } : {});
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

const viewDoc = (id: string, properties: ViewDoc["properties"]): ViewDoc => ({
  id, title: id, path: null, vault_id: "v1", owner_id: "owner_1", updated_at: "2026-11-20T00:00:00Z", properties,
});

const TODO = "---\ntype: todo\n# for the oncall\ndue: 2026-11-28\ndone: false\n---\n\nUpdate the runbook.\n";

beforeEach(() => {
  vi.useRealTimers();
  queryDocuments.mockReset().mockResolvedValue([]);
  findSavedView.mockReset().mockResolvedValue({ error: "No saved view called x.", status: 404 });
  saveView.mockReset().mockResolvedValue({ id: "view_doc", created: true });
  docs.clear();
  edits = [];
});

describe("docs_saveView", () => {
  it("saves a valid view under its name, in the default vault", async () => {
    const r = await call(H.saveViewEndpoint, AGENT, { body: { name: "needs-review", spec: { filter: { field: "needs_review", op: "eq", value: true } } } });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ name: "needs-review", id: "view_doc", vault_id: "vault_default", created: true });
    expect(saveView).toHaveBeenCalledWith(expect.objectContaining({ vaultId: "vault_default", spec: expect.objectContaining({ name: "needs-review" }) }));
  });

  it("refuses a bad name, a bad spec, and someone else's vault", async () => {
    expect((await call(H.saveViewEndpoint, PERSON, { body: { name: "Bad Name", spec: {} } })).status).toBe(400);
    expect((await call(H.saveViewEndpoint, PERSON, { body: { name: "x", spec: { filter: { field: "a", op: "like" } } } })).status).toBe(400);
    expect((await call(H.saveViewEndpoint, PERSON, { body: { name: "x", spec: {}, vault_id: "a0000000-0000-4000-8000-000000000001" } })).status).toBe(403);
    expect(saveView).not.toHaveBeenCalled();
  });
});

describe("docs_queryView", () => {
  it("runs a saved view in its own vault, with parameters, pushing literal equalities to the index", async () => {
    const spec: ViewSpec = { name: "affected", filter: { all: [{ field: "kind", op: "eq", value: "runbook" }, { field: "covers", op: "path_matches", value: "$params.files" }] } };
    findSavedView.mockResolvedValue({ view: { id: "v", vault_id: "vault_9", name: "affected", spec } });
    queryDocuments.mockResolvedValue([viewDoc("billing", { kind: "runbook", covers: ["src/billing/**"] }), viewDoc("auth", { kind: "runbook", covers: ["src/auth/**"] })]);
    const params = encodeURIComponent(JSON.stringify({ files: ["src/billing/pay.ts"] }));
    const r = await call(H.queryViewEndpoint, PERSON, { query: `?view=affected&params=${params}` });
    expect(r.status).toBe(200);
    expect(r.body.rows.map((x: { id: string }) => x.id)).toEqual(["billing"]);
    expect(queryDocuments).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner_1", vaultId: "vault_9", contains: { kind: "runbook" } }));
  });

  it("resolves $me to the asker: a person by account, an agent by tool", async () => {
    queryDocuments.mockResolvedValue([viewDoc("mine", { owner: "human:owner_1" }), viewDoc("claude's", { owner: "agent:claude" })]);
    const spec = encodeURIComponent(JSON.stringify({ filter: { field: "owner", op: "eq", value: "$me" } }));
    expect((await call(H.queryViewEndpoint, PERSON, { query: `?spec=${spec}` })).body.rows.map((x: { id: string }) => x.id)).toEqual(["mine"]);
    expect((await call(H.queryViewEndpoint, AGENT, { query: `?spec=${spec}` })).body.rows.map((x: { id: string }) => x.id)).toEqual(["claude's"]);
  });

  it("passes on why a saved view can't be used, and refuses no view at all", async () => {
    findSavedView.mockResolvedValue({ error: "More than one vault has a view called today; say which (vault=…).", status: 409, vaults: ["a", "b"] });
    const r = await call(H.queryViewEndpoint, PERSON, { query: "?view=today" });
    expect(r.status).toBe(409);
    expect(r.body.vaults).toEqual(["a", "b"]);
    expect((await call(H.queryViewEndpoint, PERSON, { query: "" })).status).toBe(400);
    expect((await call(H.queryViewEndpoint, PERSON, { query: "?spec=%7Bnope" })).status).toBe(400);
    expect((await call(H.queryViewEndpoint, PERSON, { query: "?spec=%7B%7D&params=%5B1%5D" })).status).toBe(400);
  });
});

describe("docs_setProperty", () => {
  it("changes that one line, in the caller's name, and nothing when unchanged", async () => {
    docs.set("todo", createDoc(TODO));
    const r = await call(H.setPropertyEndpoint, PERSON, { id: "todo", body: { key: "done", value: true } });
    expect(r.body).toEqual({ key: "done", value: true, changed: true, url: expect.stringContaining("/dashboard/documents/") });
    expect(getMarkdown(docs.get("todo")!)).toBe(TODO.replace("done: false", "done: true"));
    expect(edits).toEqual([{ id: "todo", label: "Set done" }]);
    expect((await call(H.setPropertyEndpoint, PERSON, { id: "todo", body: { key: "done", value: true } })).body.changed).toBe(false);
    expect(edits).toHaveLength(1);
  });

  it("refuses verified, a bad key, a missing value, and a reader", async () => {
    docs.set("todo", createDoc(TODO));
    docs.set("readonly", createDoc(TODO));
    expect((await call(H.setPropertyEndpoint, PERSON, { id: "todo", body: { key: "verified", value: [] } })).status).toBe(400);
    expect((await call(H.setPropertyEndpoint, PERSON, { id: "todo", body: { key: "a b", value: 1 } })).status).toBe(400);
    expect((await call(H.setPropertyEndpoint, PERSON, { id: "todo", body: { key: "done" } })).status).toBe(400);
    expect((await call(H.setPropertyEndpoint, VIEWER, { id: "readonly", body: { key: "done", value: true } })).status).toBe(403);
    expect(edits).toEqual([]);
  });
});

describe("docs_updateWhere", () => {
  it("sets properties, with $params resolved, on every document the view finds", async () => {
    docs.set("billing", createDoc("---\ncovers: [src/billing/**]\nowner: human:owner_1\n---\n\n# Billing\n"));
    docs.set("auth", createDoc("---\ncovers: [src/auth/**]\n---\n\n# Auth\n"));
    queryDocuments.mockResolvedValue([viewDoc("billing", { covers: ["src/billing/**"] }), viewDoc("auth", { covers: ["src/auth/**"] })]);
    const r = await call(H.updateWhereEndpoint, AGENT, {
      body: {
        spec: { name: "affected", filter: { field: "covers", op: "path_matches", value: "$params.files" } },
        params: { files: ["src/billing/pay.ts"], sha: "abc123" },
        set: { needs_review: true, review_commit: "$params.sha" },
      },
    });
    expect(r.status).toBe(200);
    expect(r.body.updated).toEqual([{ id: "billing", title: "billing", url: expect.stringContaining("/dashboard/documents/billing") }]);
    expect(getMarkdown(docs.get("billing")!)).toBe("---\ncovers: [src/billing/**]\nowner: human:owner_1\nneeds_review: true\nreview_commit: abc123\n---\n\n# Billing\n");
    expect(getMarkdown(docs.get("auth")!)).not.toContain("needs_review");
    expect(edits).toEqual([{ id: "billing", label: "Set needs_review, review_commit (view affected)" }]);
  });

  it("skips documents the caller can only read, and reports them", async () => {
    docs.set("readonly", createDoc("---\nx: 1\n---\n"));
    queryDocuments.mockResolvedValue([viewDoc("readonly", { x: 1 })]);
    const r = await call(H.updateWhereEndpoint, VIEWER, { body: { spec: { filter: { field: "x", op: "exists" } }, set: { y: 2 } } });
    expect(r.body.updated).toEqual([]);
    expect(r.body.skipped).toEqual([{ id: "readonly", reason: expect.any(String) }]);
    expect(edits).toEqual([]);
  });

  it("refuses setting verified, or nothing", async () => {
    expect((await call(H.updateWhereEndpoint, PERSON, { body: { spec: {}, set: { verified: [] } } })).status).toBe(400);
    expect((await call(H.updateWhereEndpoint, PERSON, { body: { spec: {}, set: {} } })).status).toBe(400);
    expect(queryDocuments).not.toHaveBeenCalled();
  });
});
