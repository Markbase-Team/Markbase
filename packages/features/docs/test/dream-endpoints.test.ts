import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { DreamRunRow } from "../src/server/dream-runs";
import { MarkdreamError } from "../src/server/markdream";

// The dream over the API: a vault's owner starts one and asks how it goes.
// And the folder it does not read: an agent's tool cannot take a document out.

const VAULT = { id: "a0000000-0000-4000-8000-000000000001", name: "Work", owner_id: "owner_1" };
const ROW = { id: "doc_1", title: "Diary", owner_id: "owner_1", tab_group_id: "doc_1", version: 1, content: "", vault_id: "a0000000-0000-4000-8000-000000000001" };

let configured = true;
const startDream = vi.fn();
const checkDream = vi.fn();
const startOwnDream = vi.fn();
const spendingOf = vi.fn();
const markDreamIntroAnswered = vi.fn();
const saveOwnDream = vi.fn();
const draftTemplate = vi.fn<(userId: string, name: string, words: string) => Promise<object>>();
vi.mock("../src/server/template-draft", () => ({ DRAFT_WORDS: 2000, draftTemplate: (userId: string, name: string, words: string) => draftTemplate(userId, name, words) }));
const setDocumentPath = vi.fn(async () => {});
const convertFolderToVault = vi.fn(async () => ({ vault: VAULT, moved: 1 }));

vi.mock("../src/server/markdream", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/markdream")>()),
  markdreamConfigured: () => configured,
}));
vi.mock("../src/server/dream", () => ({ isAutomatic: async () => true, setAutomatic: (id: string, zone: string | null) => setAutomatic(id, zone), startDream: (v: object, url: string) => startDream(v, url), checkDream: (id: string) => checkDream(id), startOwnDream: () => startOwnDream(), saveOwnDream: () => saveOwnDream(), vaultOfReadKey: async (key: string) => (key === "key_of_vault_1" ? "a0000000-0000-4000-8000-000000000001" : null) }));
// Runs the vault had, when this instance can do none itself.
let ran: DreamRunRow[] = [];
vi.mock("../src/server/dream-runs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/dream-runs")>()),
  dreamsOnFor: async (ownerId: string) => configured && ownerId === "owner_1",
  hasDream: async () => configured || ran.length > 0,
  runsOf: async () => ran,
  spendingOf: (userId: string) => spendingOf(userId),
  allowanceOf: async (userId: string) => ({ credit: { state: "open", left: 0.5, total: 1, ends_at: `of ${userId}` }, monthly: { plan: "pro", left: 3, total: 200, renews_at: `of ${userId}` } }),
}));
const setAutomatic = vi.fn();
vi.mock("../src/server/dream-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/dream-files")>()),
  docDreamOf: async () => ({ written: false, id: "doc_1", path: "Diary.md", kind: "personal", author: "owner_1", vault: "a0000000-0000-4000-8000-000000000001" }),
}));
vi.mock("../src/server/vaults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/vaults")>()),
  getVault: async (id: string) => (id === "a0000000-0000-4000-8000-000000000001" ? VAULT : null),
  isInVault: async () => true, roleInVault: async (v: { owner_id: string }, userId: string) => (v.owner_id === userId ? "owner" : null), listTeamVaultsOfOthers: async () => [], userOwnsVault: async () => true,
  convertFolderToVault: () => convertFolderToVault(),
}));
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => ({ doc_1: ROW, doc_2: { ...ROW, id: "doc_2", path: "Private/a.md" } })[id] ?? null,
  setDocumentPath: (...args: []) => setDocumentPath(...args),
  createDocument: async () => ({ ...ROW, id: "doc_3" }),
  listDocumentsForUser: async () => [{ path: "Private/work/a.md" }, { path: "home/b.md" }, { path: null }],
}));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => ({ capability: "editor", team: false }), teamDocs: async () => new Set(), setMemberPath: async () => true, removeMember: async () => true }));
vi.mock("../src/server/users", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/server/users")>()), markDreamIntroAnswered: (id: string) => markDreamIntroAnswered(id) }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const { vaultDreamEndpoint, startDreamEndpoint, docDreamEndpoint, dreamDoneEndpoint, dreamResultEndpoint } = await import("../src/handlers/dream");
const { answerIntroEndpoint, listFindingsEndpoint, listPagesEndpoint, listRunsEndpoint, readPageEndpoint, readRunEndpoint, readSpendingEndpoint, startOwnRunEndpoint, startRunEndpoint, stopRunEndpoint, setDreamSettingsEndpoint } = await import("../src/handlers/dream-runs");
const { createDocEndpoint, renameDocEndpoint } = await import("../src/handlers/documents");
const { draftTemplateEndpoint } = await import("../src/handlers/template-draft");
const { convertFolderToVaultEndpoint } = await import("../src/handlers/vaults");

const PERSON: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
const AGENT: Caller = { via: "api_key", ownerId: "owner_1", key: { id: "key_1", provider: "claude_desktop", capability: null } };
const OTHER: Caller = { via: "session", ownerId: "user_9", email: "m@example.com" };

async function call(endpoint: typeof vaultDreamEndpoint, caller: Caller, id: string, body?: string, headers: Record<string, string> = {}) {
  const req = new Request("https://markbase.so/api/v1/x", { method: endpoint.def.method, headers: { [CALLER_HEADER]: serializeCaller(caller), ...headers }, ...(body === undefined ? {} : { body }) });
  const res = await endpoint.handle(req, { id });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  configured = true;
  ran = [];
  startDream.mockReset().mockResolvedValue({ run: "r1", already: false });
  checkDream.mockReset().mockResolvedValue({ state: "never" });
  setDocumentPath.mockClear();
  convertFolderToVault.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the calls everyone runs a dream with", () => {
  const RUN = "6f1c2c1e-0d3a-4c55-9d53-0a3f6c1b2a10";
  it("starts one, or says why not", async () => {
    startDream.mockResolvedValue({ run: RUN, already: false });
    expect(await call(startRunEndpoint, AGENT, "a0000000-0000-4000-8000-000000000001")).toEqual({ status: 202, body: { id: RUN, status: "running" } });
    startDream.mockResolvedValue({ run: RUN, already: true });
    expect(await call(startRunEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).toMatchObject({ status: 409, body: { code: "already_running", run_id: RUN } });
    for (const [refused, status] of [["nothing_to_read", 409], ["nothing_new", 409], ["credit_used", 402], ["credit_over", 402], ["other_run_going", 409], ["too_many_today", 429]] as const) {
      startDream.mockResolvedValue({ refused });
      expect(await call(startRunEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).toEqual({ status, body: { code: refused, error: expect.any(String) } });
    }
    startDream.mockRejectedValue(new MarkdreamError(500, "down", null));
    expect((await call(startRunEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).status).toBe(502);
  });

  it("drafts a template from a description, for whoever is in the vault", async () => {
    const draft = (body: object, caller = PERSON) => call(draftTemplateEndpoint, caller, VAULT.id, JSON.stringify(body));
    draftTemplate.mockReset().mockResolvedValueOnce({ content: "## Who" }).mockResolvedValueOnce({ refused: "too_many_today" }).mockResolvedValueOnce({ refused: "no_answer" }).mockRejectedValueOnce(new Error("select: timeout"));
    const asked = { name: " Customers ", words: "Who we talked to." };
    expect(await draft(asked)).toEqual({ status: 200, body: { content: "## Who" } });
    expect(draftTemplate).toHaveBeenCalledWith("owner_1", "Customers", "Who we talked to.");
    expect([(await draft(asked)).status, (await draft(asked)).status, (await draft(asked)).status]).toEqual([429, 502, 500]);
    expect([(await draft({ name: "A" })).status, (await draft({ ...asked, words: "a".repeat(2001) })).status, (await draft(asked, OTHER)).status]).toEqual([400, 400, 403]);
    configured = false;
    expect((await draft(asked)).status).toBe(404);
    expect(draftTemplate).toHaveBeenCalledTimes(4);
  });

  it("says when there is none on this instance", async () => {
    configured = false;
    expect((await call(startRunEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).status).toBe(404);
    expect(await call(listRunsEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).toEqual({ status: 200, body: { available: false, starts: false, credit: null, monthly: null, automatic: null, runs: [] } });
  });

  it("tells the vault's owner what is left of their credit and month", async () => {
    expect((await call(listRunsEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).body).toMatchObject({ starts: true, credit: { state: "open", left: 0.5, total: 1, ends_at: "of owner_1" }, monthly: { left: 3, total: 200, renews_at: "of owner_1" } });
  });

  it("tells an account its credit, and nothing where there are no dreams", async () => {
    const spending = { credit: null, monthly: null, introduce: ["a0000000-0000-4000-8000-000000000001"], dreams: [] };
    spendingOf.mockReset().mockResolvedValueOnce(spending).mockRejectedValueOnce(new Error("select dream_runs: timeout"));
    expect(await call(readSpendingEndpoint, PERSON, "")).toEqual({ status: 200, body: spending });
    expect(spendingOf).toHaveBeenCalledWith("owner_1");
    const failed = await call(readSpendingEndpoint, PERSON, "");
    expect(failed.status).toBe(500);
    expect(JSON.stringify(failed.body)).not.toContain("timeout");
    configured = false;
    expect(await call(readSpendingEndpoint, PERSON, "")).toEqual({ status: 200, body: { credit: null, monthly: null, introduce: null, dreams: [] } });
  });

  it("notes that a person was told of dreams", async () => {
    markDreamIntroAnswered.mockReset().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("auth is down"));
    expect(await call(answerIntroEndpoint, PERSON, "")).toEqual({ status: 200, body: { ok: true } });
    expect(markDreamIntroAnswered).toHaveBeenCalledWith("owner_1");
    expect((await call(answerIntroEndpoint, PERSON, "")).status).toBe(500);
  });

  it("dreams by itself where its owner says so, in the night of their time zone", async () => {
    const set = (caller: Caller, body: object) => call(setDreamSettingsEndpoint, caller, "a0000000-0000-4000-8000-000000000001", JSON.stringify(body));
    setAutomatic.mockReset().mockImplementation(async (_id, zone) => zone !== "Mars/Base");
    expect((await call(listRunsEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).body.automatic).toBe(true);
    expect(await set(PERSON, { automatic: true, time_zone: "Asia/Tokyo" })).toEqual({ status: 200, body: { automatic: true } });
    expect(await set(PERSON, { automatic: true })).toEqual({ status: 200, body: { automatic: true } });
    expect(setAutomatic.mock.calls).toEqual([["a0000000-0000-4000-8000-000000000001", "Asia/Tokyo"], ["a0000000-0000-4000-8000-000000000001", "UTC"]]);
    for (const wrong of [{}, { automatic: "yes" }, { automatic: true, time_zone: "Mars/Base" }, { automatic: true, time_zone: 5 }]) expect((await set(PERSON, wrong)).status).toBe(400);
    expect((await set(OTHER, { automatic: true })).status).toBe(403);
    // No dreams for this account (any more): it can only be turned off.
    configured = false;
    setAutomatic.mockClear();
    expect((await set(PERSON, { automatic: true })).status).toBe(404);
    expect(await set(PERSON, { automatic: false })).toEqual({ status: 200, body: { automatic: false } });
    expect(setAutomatic.mock.calls).toEqual([["a0000000-0000-4000-8000-000000000001", null]]);
  });

  it("shows the runs its owner did on their computer, where the instance can do none", async () => {
    configured = false;
    ran = [{ id: RUN, vault_id: "a0000000-0000-4000-8000-000000000001", status: "completed", error: null, ended_by: null, started_at: "2026-12-27T10:00:00Z", ended_at: "2026-12-27T10:05:00Z", documents_read: 2, changed_documents: [], changed_pages: [], new_findings: [], resolved_findings: 0, failed_documents: [] }];
    expect((await call(listRunsEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).body).toMatchObject({ available: true, starts: false, runs: [{ id: RUN, status: "completed" }] });
    expect((await call(vaultDreamEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).body).toEqual({ available: true, state: "never" });
    expect((await call(docDreamEndpoint, PERSON, "doc_1")).body.available).toBe(true);
    expect((await call(startRunEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).status).toBe(404);
  });

  it("is the vault's people's, and its owner's to start", async () => {
    for (const endpoint of [startRunEndpoint, startOwnRunEndpoint, stopRunEndpoint, listRunsEndpoint, readRunEndpoint, listFindingsEndpoint, listPagesEndpoint, readPageEndpoint]) {
      expect((await call(endpoint, OTHER, "a0000000-0000-4000-8000-000000000001")).status, endpoint.def.id).toBe(403);
      expect((await call(endpoint, PERSON, "c0000000-0000-4000-8000-000000000001")).status, endpoint.def.id).toBe(404);
    }
    expect(startDream).not.toHaveBeenCalled();
  });

  it("keeps the detail of a failure of an own run out of the answer", async () => {
    startOwnDream.mockRejectedValueOnce(new Error("relation docs.dreams"));
    const started = await call(startOwnRunEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001");
    expect(started.status).toBe(500);
    saveOwnDream.mockRejectedValueOnce(new Error("relation docs.dreams"));
    const handed = await dreamResultEndpoint.handle(new Request("https://markbase.so/api/v1/dream/result", { method: "POST", headers: { authorization: "Bearer key_of_vault_1" }, body: JSON.stringify({ run: RUN, error: "x" }) }), {});
    expect(handed.status).toBe(500);
    expect(JSON.stringify([started.body, await handed.json()])).not.toContain("relation");
    expect((await call(startOwnRunEndpoint, { via: "api_key", ownerId: "owner_1", key: { id: "k", provider: "unknown", capability: "viewer" } }, "a0000000-0000-4000-8000-000000000001")).status).toBe(403);
  });

  it("saves a run when Markdream says it is over, and only for its key", async () => {
    const done = (key?: string) => dreamDoneEndpoint.handle(new Request("https://markbase.so/api/v1/dream/done", { method: "POST", ...(key && { headers: { authorization: `Bearer ${key}` } }) }), {});
    expect((await done()).status).toBe(401);
    expect((await done("other")).status).toBe(401);
    expect(checkDream).not.toHaveBeenCalled();
    checkDream.mockResolvedValueOnce({ state: "running", startedAt: null, progress: null });
    expect(await (await done("key_of_vault_1")).json()).toEqual({ saved: false });
    checkDream.mockResolvedValueOnce({ state: "idle", finishedAt: "t", error: null });
    expect(await (await done("key_of_vault_1")).json()).toEqual({ saved: true });
    checkDream.mockRejectedValueOnce(new MarkdreamError(500, "down", null));
    expect((await done("key_of_vault_1")).status).toBe(502);
  });
});

describe("a vault's dream", () => {
  it("answers how it is going", async () => {
    expect(await call(vaultDreamEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).toEqual({ status: 200, body: { available: true, state: "never" } });
    expect(checkDream).toHaveBeenCalledWith("a0000000-0000-4000-8000-000000000001");
  });

  it("says when there is none on this instance, and starts nothing", async () => {
    configured = false;
    expect(await call(vaultDreamEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).toEqual({ status: 200, body: { available: false } });
    expect((await call(startDreamEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).status).toBe(404);
    expect(startDream).not.toHaveBeenCalled();
  });

  it("starts for the vault's owner", async () => {
    const running = { state: "running", startedAt: "2026-12-24T00:00:00Z", progress: null };
    checkDream.mockResolvedValue(running);
    expect(await call(startDreamEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).toEqual({ status: 202, body: { available: true, ...running } });
    expect(startDream).toHaveBeenCalledWith(VAULT, expect.stringMatching(/^http.*\/api\/v1\/dream$/));
  });

  it("does not start for someone else", async () => {
    expect((await call(startDreamEndpoint, OTHER, "a0000000-0000-4000-8000-000000000001")).status).toBe(403);
    expect((await call(vaultDreamEndpoint, OTHER, "a0000000-0000-4000-8000-000000000001")).status).toBe(403);
    expect((await call(vaultDreamEndpoint, PERSON, "c0000000-0000-4000-8000-000000000001")).status).toBe(404);
    expect(startDream).not.toHaveBeenCalled();
  });

  it("says when there is nothing to read", async () => {
    startDream.mockResolvedValue({ refused: "nothing_to_read" });
    const answer = await call(startDreamEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001");
    expect(answer.status).toBe(409);
    expect(answer.body.error).toMatch(/nothing in Knowledge/);
  });

  it("says a service did not answer when Markdream does not", async () => {
    startDream.mockRejectedValue(new MarkdreamError(500, "down", null));
    checkDream.mockRejectedValue(new MarkdreamError(500, "down", null));
    expect((await call(startDreamEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).status).toBe(502);
    expect((await call(vaultDreamEndpoint, PERSON, "a0000000-0000-4000-8000-000000000001")).status).toBe(502);
  });
});

describe("a document's part in the dream", () => {
  it("is where it is", async () => {
    expect((await call(docDreamEndpoint, PERSON, "doc_1")).body).toEqual({ available: true, written: false, id: "doc_1", path: "Diary.md", kind: "personal", mine: true });
    configured = false;
    expect((await call(docDreamEndpoint, PERSON, "doc_1")).body).toEqual({ available: false });
  });

  const MCP = { "x-mcp-request": "1" };
  const move = (caller: Caller, id: string, path: string, headers = {}) => call(renameDocEndpoint, caller, id, JSON.stringify({ path }), headers).then((r) => r.status);

  it("is a person's to change: an agent's tool cannot move a document out of Private", async () => {
    // By way of the dream's folder is out too.
    for (const path of ["a.md", "/notes/a.md", "", "dream/a.md"]) expect(await move(AGENT, "doc_2", path, MCP)).toBe(403);
    expect((await call(renameDocEndpoint, AGENT, "doc_2", '{"path":null}', MCP)).status).toBe(403);
    expect(setDocumentPath).not.toHaveBeenCalled();
    // Into it, around inside it and anywhere else, it can. So it can rename one, and make a new one.
    expect(await move(AGENT, "doc_2", "Private/b/a.md", MCP)).toBe(200);
    expect(await move(AGENT, "doc_1", "Private/Diary.md", MCP)).toBe(200);
    expect(await move(AGENT, "doc_1", "notes/Diary.md", MCP)).toBe(200);
    for (const path of ["x.md", "Private/x.md"]) expect((await call(createDocEndpoint, AGENT, "", JSON.stringify({ title: "x", path, vault_id: "a0000000-0000-4000-8000-000000000001" }), MCP)).status).toBe(201);
    // The web app, and the Mac app and its sync on their key.
    expect(await move(PERSON, "doc_2", "a.md")).toBe(200);
    expect(await move(AGENT, "doc_2", "a.md")).toBe(200);
  });

  it("nor get there by making a folder a vault", async () => {
    const convert = (folder: string, headers = {}) => call(convertFolderToVaultEndpoint, AGENT, "", JSON.stringify({ fromVaultId: "a0000000-0000-4000-8000-000000000001", folder, name: "New" }), headers).then((r) => r.status);
    expect(await convert("Private/work", MCP)).toBe(403);
    expect(convertFolderToVault).not.toHaveBeenCalled();
    expect(await convert("home", MCP)).toBe(201);
    expect(await convert("Private/work")).toBe(201);
  });
});
