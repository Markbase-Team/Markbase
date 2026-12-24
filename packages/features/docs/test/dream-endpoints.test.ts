import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { ZerothError } from "../src/server/zeroth";

// The dream over the API: a vault's owner starts one and asks how it goes.
// And the folder it reads: an agent's tool cannot put a document there.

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
vi.mock("../src/server/dream", () => ({ startDream: (v: object) => startDream(v), checkDream: (id: string) => checkDream(id) }));
vi.mock("../src/server/dream-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/dream-files")>()),
  docDreamOf: async () => ({ written: false, path: "Diary.md" }),
}));
vi.mock("../src/server/vaults", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/vaults")>()),
  getVault: async (id: string) => (id === "vault_1" ? VAULT : null),
  userOwnsVault: async () => true,
  convertFolderToVault: () => convertFolderToVault(),
}));
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => ({ doc_1: ROW, doc_2: { ...ROW, id: "doc_2", path: "Knowledge/a.md" } })[id] ?? null,
  setDocumentPath: (...args: []) => setDocumentPath(...args),
  createDocument: async () => ({ ...ROW, id: "doc_3" }),
  listDocumentsForUser: async () => [{ path: "work/Knowledge/a.md" }, { path: "home/b.md" }, { path: null }],
}));
vi.mock("../src/server/members", () => ({ getMemberCapability: async () => "editor", setMemberPath: async () => true, removeMember: async () => true }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const { vaultDreamEndpoint, startDreamEndpoint, docDreamEndpoint } = await import("../src/handlers/dream");
const { createDocEndpoint, renameDocEndpoint } = await import("../src/handlers/documents");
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
  startDream.mockReset().mockResolvedValue(true);
  checkDream.mockReset().mockResolvedValue({ state: "never" });
  setDocumentPath.mockClear();
  convertFolderToVault.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a vault's dream", () => {
  it("answers how it is going", async () => {
    expect(await call(vaultDreamEndpoint, PERSON, "vault_1")).toEqual({ status: 200, body: { available: true, state: "never" } });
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
    expect(await call(startDreamEndpoint, PERSON, "vault_1")).toEqual({ status: 202, body: { available: true, ...running } });
    expect(startDream).toHaveBeenCalledWith(VAULT);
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
    expect(answer.body.error).toMatch(/into Knowledge first/);
  });

  it("says a service did not answer when Zeroth does not", async () => {
    startDream.mockRejectedValue(new ZerothError(500, "down", null));
    checkDream.mockRejectedValue(new ZerothError(500, "down", null));
    expect((await call(startDreamEndpoint, PERSON, "vault_1")).status).toBe(502);
    expect((await call(vaultDreamEndpoint, PERSON, "vault_1")).status).toBe(502);
  });
});

describe("a document's part in the dream", () => {
  it("is where it is", async () => {
    expect((await call(docDreamEndpoint, PERSON, "doc_1")).body).toEqual({ available: true, written: false, path: "Diary.md" });
    configured = false;
    expect((await call(docDreamEndpoint, PERSON, "doc_1")).body).toEqual({ available: false });
  });

  const MCP = { "x-mcp-request": "1" };
  const move = (caller: Caller, id: string, path: string, headers = {}) => call(renameDocEndpoint, caller, id, JSON.stringify({ path }), headers).then((r) => r.status);

  it("is a person's to change: an agent's tool cannot move a document into Knowledge", async () => {
    expect(await move(AGENT, "doc_1", "/Knowledge/Diary.md", MCP)).toBe(403);
    expect(setDocumentPath).not.toHaveBeenCalled();
    expect((await call(createDocEndpoint, AGENT, "", '{"title":"x","path":"Knowledge/x.md"}', MCP)).status).toBe(403);
    // Out of it, around inside it and anywhere else, it can.
    expect(await move(AGENT, "doc_2", "a.md", MCP)).toBe(200);
    expect(await move(AGENT, "doc_2", "Knowledge/b/a.md", MCP)).toBe(200);
    expect(await move(AGENT, "doc_1", "notes/Diary.md", MCP)).toBe(200);
    // The web app, and the Mac app and its sync on their key.
    expect(await move(PERSON, "doc_1", "Knowledge/Diary.md")).toBe(200);
    expect(await move(AGENT, "doc_1", "Knowledge/Diary.md")).toBe(200);
  });

  it("nor get there by making a folder a vault", async () => {
    const convert = (folder: string, headers = {}) => call(convertFolderToVaultEndpoint, AGENT, "", JSON.stringify({ fromVaultId: "vault_1", folder, name: "New" }), headers).then((r) => r.status);
    expect(await convert("work", MCP)).toBe(403);
    expect(convertFolderToVault).not.toHaveBeenCalled();
    expect(await convert("home", MCP)).toBe(201);
    expect(await convert("work")).toBe(201);
  });
});
