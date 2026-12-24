import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { DreamRunners } from "@markbase/shared/docs";
import { ZerothError } from "../src/server/zeroth";

// The dream over the API: a vault's owner starts one and asks how it goes.
// And the folder it does not read: an agent's tool cannot take a document out.

const VAULT = { id: "vault_1", name: "Work", owner_id: "owner_1" };
const ROW = { id: "doc_1", title: "Diary", owner_id: "owner_1", tab_group_id: "doc_1", version: 1, content: "", vault_id: "vault_1" };

let configured = true;
const startDream = vi.fn();
const checkDream = vi.fn();
const setDocumentPath = vi.fn(async () => {});
const convertFolderToVault = vi.fn(async () => ({ vault: VAULT, moved: 1 }));

vi.mock("../src/server/zeroth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/zeroth")>()),
  zerothConfigured: () => configured,
}));
const takeDreamWork = vi.fn();
const answerDreamWork = vi.fn();
const saveLocalAgents = vi.fn(async () => {});
const sendNudges = vi.fn(async () => 1);
let runners: DreamRunners;
vi.mock("../src/server/dream-work", () => ({
  dreamRunners: async () => runners,
  takeDreamWork: (...args: object[]) => takeDreamWork(...args),
  answerDreamWork: (...args: object[]) => answerDreamWork(...args),
}));
vi.mock("@markbase/server/api-keys", () => ({ saveLocalAgents: (...args: []) => saveLocalAgents(...args) }));
vi.mock("@markbase/server/nudges", () => ({ sendNudges: (...args: []) => sendNudges(...args) }));
vi.mock("../src/server/dream", () => ({ startDream: (v: object, agent: string | null) => startDream(v, agent), checkDream: (id: string) => checkDream(id) }));
vi.mock("../src/server/dream-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/dream-files")>()),
  docDreamOf: async () => ({ written: false, id: "doc_1", path: "Diary.md", kind: "personal", author: "owner_1" }),
}));
vi.mock("../src/server/vaults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/vaults")>()),
  getVault: async (id: string) => (id === "vault_1" ? VAULT : null),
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
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const { vaultDreamEndpoint, startDreamEndpoint, docDreamEndpoint, takeDreamWorkEndpoint, answerDreamWorkEndpoint } = await import("../src/handlers/dream");
const { createDocEndpoint, renameDocEndpoint } = await import("../src/handlers/documents");
const { convertFolderToVaultEndpoint } = await import("../src/handlers/vaults");

const PERSON: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
const AGENT = { via: "api_key", ownerId: "owner_1", key: { id: "key_1", provider: "claude_desktop", capability: null } } satisfies Caller;
const OTHER: Caller = { via: "session", ownerId: "user_9", email: "m@example.com" };

async function call(endpoint: typeof vaultDreamEndpoint, caller: Caller, id: string, body?: string, headers: Record<string, string> = {}) {
  const req = new Request("https://markbase.so/api/v1/x", { method: endpoint.def.method, headers: { [CALLER_HEADER]: serializeCaller(caller), ...headers }, ...(body === undefined ? {} : { body }) });
  const res = await endpoint.handle(req, { id });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  configured = true;
  runners = { server: true, computer: true, agents: [{ agent: "claude-code", problem: null }, { agent: "codex", problem: "Needs an update" }] };
  takeDreamWork.mockReset().mockResolvedValue({ active: false, questions: [] });
  answerDreamWork.mockReset().mockResolvedValue(null);
  saveLocalAgents.mockClear();
  sendNudges.mockClear();
  startDream.mockReset().mockResolvedValue(true);
  checkDream.mockReset().mockResolvedValue({ state: "never" });
  setDocumentPath.mockClear();
  convertFolderToVault.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a vault's dream", () => {
  it("answers how it is going", async () => {
    expect(await call(vaultDreamEndpoint, PERSON, "vault_1")).toEqual({ status: 200, body: { available: true, state: "never", runners } });
    expect(checkDream).toHaveBeenCalledWith("vault_1");
  });

  it("says when there is none on this instance, and starts nothing", async () => {
    configured = false;
    expect(await call(vaultDreamEndpoint, PERSON, "vault_1")).toEqual({ status: 200, body: { available: false } });
    expect((await call(startDreamEndpoint, PERSON, "vault_1")).status).toBe(404);
    expect(startDream).not.toHaveBeenCalled();
  });

  it("starts for the vault's owner", async () => {
    const running = { state: "running", startedAt: "2026-12-24T00:00:00Z", progress: null };
    checkDream.mockResolvedValue(running);
    expect(await call(startDreamEndpoint, PERSON, "vault_1")).toEqual({ status: 202, body: { available: true, ...running, runners: null } });
    expect(startDream).toHaveBeenCalledWith(VAULT, null);
  });

  it("does not start for someone else", async () => {
    expect((await call(startDreamEndpoint, OTHER, "vault_1")).status).toBe(403);
    expect((await call(vaultDreamEndpoint, OTHER, "vault_1")).status).toBe(403);
    expect((await call(vaultDreamEndpoint, PERSON, "vault_x")).status).toBe(404);
    expect(startDream).not.toHaveBeenCalled();
  });

  it("says when there is nothing to read", async () => {
    startDream.mockResolvedValue(false);
    const answer = await call(startDreamEndpoint, PERSON, "vault_1");
    expect(answer.status).toBe(409);
    expect(answer.body.error).toMatch(/nothing in Knowledge/);
  });

  it("says a service did not answer when Zeroth does not", async () => {
    startDream.mockRejectedValue(new ZerothError(500, "down", null));
    checkDream.mockRejectedValue(new ZerothError(500, "down", null));
    expect((await call(startDreamEndpoint, PERSON, "vault_1")).status).toBe(502);
    expect((await call(vaultDreamEndpoint, PERSON, "vault_1")).status).toBe(502);
  });
});

describe("a dream on an agent of the owner's", () => {
  const start = (body: object) => call(startDreamEndpoint, PERSON, "vault_1", JSON.stringify(body));

  it("runs on one that works, and on no other", async () => {
    expect((await start({ agent: "claude-code" })).status).toBe(202);
    expect(startDream).toHaveBeenLastCalledWith(VAULT, "claude-code");
    startDream.mockClear();
    expect(await start({ agent: "codex" })).toEqual({ status: 409, body: { error: "Codex cannot be used now. Needs an update." } });
    for (const agent of ["chatgpt", "sh", 3, {}]) expect((await start({ agent })).status).toBe(400);
    // This Zeroth has no model of its own.
    runners.server = false;
    expect((await start({})).status).toBe(409);
    expect(startDream).not.toHaveBeenCalled();
  });

  it("asks the computers which agents they have when the window opens", async () => {
    await call(vaultDreamEndpoint, PERSON, "vault_1");
    expect(sendNudges).not.toHaveBeenCalled();
    const req = new Request("https://markbase.so/api/v1/vaults/vault_1/dream?agents=ask", { headers: { [CALLER_HEADER]: serializeCaller(PERSON) } });
    expect((await vaultDreamEndpoint.handle(req, { id: "vault_1" })).status).toBe(200);
    expect(sendNudges).toHaveBeenCalledWith(["owner_1"], "agents");
  });
});

describe("a computer's part in a dream", () => {
  const ID = "0b5b6a5e-3a52-4c1b-9d7e-1f2a3b4c5d6e";
  const CODEX = { agent: "codex", version: "0.180.0", problem: null };
  const ask = (body: object, caller: Caller = AGENT) => call(takeDreamWorkEndpoint, caller, "", JSON.stringify(body));
  const answer = (body: object, id = ID, caller: Caller = AGENT) => call(answerDreamWorkEndpoint, caller, id, JSON.stringify(body));

  it("takes questions, and writes down its agents when it has just looked", async () => {
    const question = { id: ID, vault: "vault_1", agent: "codex", system: "s", prompt: "p", schema: {}, effort: "low" };
    takeDreamWork.mockResolvedValue({ active: true, questions: [question] });
    const holding = [{ id: ID, vault: "vault_1" }];
    expect(await ask({ agents: [CODEX, { agent: "rm" }, null], fresh: false, holding: [...holding, { id: "../runs", vault: "vault_1" }, 4], take: 2 })).toEqual({ status: 200, body: { available: true, active: true, questions: [question] } });
    expect(takeDreamWork).toHaveBeenCalledWith("owner_1", [CODEX], holding, 2);
    expect(saveLocalAgents).not.toHaveBeenCalled();
    await ask({ agents: [CODEX], fresh: true, holding: [], take: 0 });
    expect(saveLocalAgents).toHaveBeenCalledWith("key_1", "owner_1", [CODEX]);
    // A browser is no computer to run an agent on.
    await ask({ agents: [CODEX], fresh: true }, PERSON);
    await ask({ agents: "x", fresh: true });
    expect(saveLocalAgents.mock.calls).toEqual([["key_1", "owner_1", [CODEX]], ["key_1", "owner_1", []]]);
  });

  it("is refused what makes no sense, and a connection with less than the owner's access", async () => {
    for (const body of [{ holding: 3 }, { take: -1 }, { take: 17 }, { take: 1.5 }, { take: "2" }]) expect((await ask(body)).status).toBe(400);
    const reader: Caller = { ...AGENT, key: { ...AGENT.key, capability: "editor" } };
    expect((await ask({ take: 1 }, reader)).status).toBe(403);
    expect((await answer({ vault: "vault_1", answer: 1 }, ID, reader)).status).toBe(403);
    expect(takeDreamWork).not.toHaveBeenCalled();
  });

  it("is told when there is no dream here, or Zeroth does not answer", async () => {
    takeDreamWork.mockRejectedValue(new ZerothError(500, "down", null));
    expect((await ask({ take: 1 })).status).toBe(502);
    answerDreamWork.mockRejectedValue(new ZerothError(500, "down", null));
    expect((await answer({ vault: "vault_1", answer: 1 })).status).toBe(502);
    configured = false;
    expect(await ask({ take: 1 })).toEqual({ status: 200, body: { available: false, active: false, questions: [] } });
    expect((await answer({ vault: "vault_1", answer: 1 })).status).toBe(404);
  });

  it("answers for its owner's vaults only", async () => {
    expect((await answer({ vault: "vault_1", answer: { a: 1 } })).status).toBe(200);
    expect(answerDreamWork).toHaveBeenLastCalledWith("vault_1", ID, { answer: { a: 1 } });
    await answer({ vault: "vault_1", error: "Signed out.", stop: true });
    expect(answerDreamWork).toHaveBeenLastCalledWith("vault_1", ID, { error: "Signed out.", stop: true });
    answerDreamWork.mockClear();
    const other: Caller = { ...AGENT, ownerId: "user_9" };
    expect((await answer({ vault: "vault_1", answer: 1 }, ID, other)).status).toBe(403);
    expect((await answer({ vault: "vault_1", answer: 1 }, "..%2Fruns")).status).toBe(404);
    expect((await answer({ answer: 1 })).status).toBe(404);
    expect((await answer({ vault: "vault_1" })).status).toBe(400);
    expect(answerDreamWork).not.toHaveBeenCalled();
    answerDreamWork.mockResolvedValue({ status: 422, error: "answer.x is missing." });
    expect(await answer({ vault: "vault_1", answer: 1 })).toEqual({ status: 422, body: { error: "answer.x is missing." } });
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
    for (const path of ["x.md", "Private/x.md"]) expect((await call(createDocEndpoint, AGENT, "", JSON.stringify({ title: "x", path, vault_id: "vault_1" }), MCP)).status).toBe(201);
    // The web app, and the Mac app and its sync on their key.
    expect(await move(PERSON, "doc_2", "a.md")).toBe(200);
    expect(await move(AGENT, "doc_2", "a.md")).toBe(200);
  });

  it("nor get there by making a folder a vault", async () => {
    const convert = (folder: string, headers = {}) => call(convertFolderToVaultEndpoint, AGENT, "", JSON.stringify({ fromVaultId: "vault_1", folder, name: "New" }), headers).then((r) => r.status);
    expect(await convert("Private/work", MCP)).toBe(403);
    expect(convertFolderToVault).not.toHaveBeenCalled();
    expect(await convert("home", MCP)).toBe(201);
    expect(await convert("Private/work")).toBe(201);
  });
});
