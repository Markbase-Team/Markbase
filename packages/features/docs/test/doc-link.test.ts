import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fileDocument } from "@markbase/shared/docs/office-file";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// Every document an agent is given carries `url`, the link a person opens it
// with. With only an id, an agent made one up and it answered 404.

const MINE = { id: "mine", title: "Mine", path: null, owner_id: "me", vault_id: "v1", tab_group_id: "mine", version: 1, content: "hello", content_head: "hello", updated_at: "2026-12-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z", properties: { kind: "note" } };
const THEIRS = { ...MINE, id: "theirs", title: "Theirs", owner_id: "someone", vault_id: "their_vault", capability: "editor", member_path: null, has_crdt: true };
const MINE_URL = "https://markbase.so/dashboard/documents/mine?vault=v1";
const PDF = { ...MINE, id: "pdf", title: "Report.pdf", content: fileDocument("pdf", "assets/Report.pdf", "hello") };
const THEIRS_URL = "https://markbase.so/dashboard/documents/theirs?vault=shared";

vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => [MINE, THEIRS, PDF].find((d) => d.id === id) ?? null,
  createDocument: async () => MINE,
  listTabs: async () => [],
  listDocumentsForUser: async () => [MINE, THEIRS],
  listSharedDocumentsForUser: async () => [THEIRS],
  searchDocuments: async (_u: string, o: { shared?: boolean }) =>
    [o.shared ? THEIRS : MINE].map(({ id, title, path, vault_id, updated_at }) => ({ id, title, path, vault_id, updated_at, snippet: "" })),
}));
vi.mock("../src/server/query-documents", () => ({ queryDocuments: async () => [MINE, THEIRS] }));
vi.mock("../src/server/doc-crdt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-crdt")>()),
  readDocCrdt: async () => ({ content: "hello", doc_json: null, review: null }),
  editDocCrdt: async () => ({ result: undefined }),
}));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => ({ capability: "editor", team: false }), teamDocs: async () => new Set(), setMemberPath: async () => true, removeMember: async () => true }));
vi.mock("../src/server/vaults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/vaults")>()),
  listTeamVaultsOfOthers: async () => [],
  listVaultsForUser: async () => [],
  ensureDefaultVault: async () => ({ id: "v1" }),
}));
vi.mock("../src/server/properties", () => ({ indexDocProperties: async () => true }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async (u: string) => u }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const D = await import("../src/handlers/documents");
const { searchDocsEndpoint } = await import("../src/handlers/history");
const { getStartedEndpoint } = await import("../src/handlers/start");
const { queryViewEndpoint } = await import("../src/handlers/views");
const { editDocEndpoint } = await import("../src/handlers/editing");

const AGENT: Caller = { via: "api_key", ownerId: "me", key: { id: "k", provider: "claude_code", capability: null } };

type Ep = { handle: (req: Request, params: Record<string, string>) => Promise<Response> };
async function call(ep: Ep, o: { id?: string; query?: string; body?: object; headers?: Record<string, string> } = {}) {
  const req = new Request(`https://markbase.so/api/v1/x${o.query ?? ""}`, {
    method: o.body ? "POST" : "GET",
    headers: { [CALLER_HEADER]: serializeCaller(AGENT), "x-mcp-request": "1", ...o.headers },
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  const res = await ep.handle(req, o.id ? { id: o.id } : {});
  expect(res.ok).toBe(true);
  return res.json();
}
const urls = (docs: { url: string }[]) => docs.map((d) => d.url);

beforeEach(() => vi.stubEnv("APP_URL", ""));
afterEach(() => vi.unstubAllEnvs());

describe("the link on every document an agent is given", () => {
  it("search", async () => {
    expect(urls((await call(searchDocsEndpoint, { query: "?q=a" })).hits)).toEqual([MINE_URL]);
    expect(urls((await call(searchDocsEndpoint, { query: "?q=a&scope=shared" })).hits)).toEqual([THEIRS_URL]);
  });

  it("list", async () => {
    expect(urls((await call(D.listDocsEndpoint)).docs)).toEqual([MINE_URL, THEIRS_URL]);
    expect(urls((await call(D.listDocsEndpoint, { query: "?scope=shared" })).docs)).toEqual([THEIRS_URL]);
  });

  it("read, create and edit", async () => {
    expect((await call(D.readDocEndpoint, { id: "mine" })).doc.url).toBe(MINE_URL);
    expect((await call(D.readDocEndpoint, { id: "theirs" })).doc.url).toBe(THEIRS_URL);
    expect((await call(D.createDocEndpoint, { body: { title: "Mine", content: "hello" } })).doc.url).toBe(MINE_URL);
    expect(await call(editDocEndpoint, { id: "mine", body: { quote: "a", insert: "b" } })).toEqual({ ok: true, url: MINE_URL });
  });

  it("where to begin", async () => {
    expect(urls((await call(getStartedEndpoint)).documents)).toEqual([MINE_URL, THEIRS_URL]);
  });

  it("a view's rows, in groups too", async () => {
    const spec = encodeURIComponent(JSON.stringify({ filter: { field: "kind", op: "eq", value: "note" }, group_by: { field: "kind", by: "value" } }));
    const body = await call(queryViewEndpoint, { query: `?spec=${spec}` });
    expect(urls(body.rows).sort()).toEqual([MINE_URL, THEIRS_URL]);
    expect(urls(body.groups[0].rows).sort()).toEqual([MINE_URL, THEIRS_URL]);
  });

  it("names a self-hosted instance by its own address", async () => {
    vi.stubEnv("APP_URL", "https://docs.example.com/");
    expect((await call(D.readDocEndpoint, { id: "mine" })).doc.url).toBe("https://docs.example.com/dashboard/documents/mine?vault=v1");
    vi.stubEnv("APP_URL", "");
    const headers = { "x-forwarded-host": "wiki.example.com", "x-forwarded-proto": "https" };
    expect((await call(D.readDocEndpoint, { id: "mine", headers })).doc.url).toBe("https://wiki.example.com/dashboard/documents/mine?vault=v1");
  });
});

it("refuses an edit to the text of a PDF", async () => {
  const headers = { [CALLER_HEADER]: serializeCaller(AGENT), "x-mcp-request": "1" };
  const res = await editDocEndpoint.handle(new Request("https://markbase.so/api/v1/x", { method: "POST", headers, body: JSON.stringify({ quote: "hello", insert: "bye" }) }), { id: "pdf" });
  expect(res.status).toBe(422);
  expect((await res.json()).error).toContain("This is a PDF");
});
