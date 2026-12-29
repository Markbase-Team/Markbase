import { describe, it, expect, vi, beforeEach, type MockInstance } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { BUSY_ANSWER, UNEXPECTED_ANSWER } from "@markbase/shared/failure";

// The catch at the end of the document handlers. Each one tells two failures
// apart: the one it planned for (a quote that no longer matches, a version
// that does not exist, a vault that is gone) is answered in its own words with
// the status it means; anything else is the server's, answered with the shared
// sentence and a code, with the error's own words in the log. The store is
// faked at the seams the handlers call it through.

const DOC = { id: "doc_1", owner_id: "owner_1", content: "# seed\n" };
const DREAM_PAGE = { id: "page_1", owner_id: "owner_1", content: "# seed\n", is_dream: true };
const VAULT = { id: "a0000000-0000-4000-8000-000000000001", name: "Work", owner_id: "owner_1" };
const seams = {
  editDocCrdt: vi.fn(),
  readDocCrdt: vi.fn(),
  publishDocument: vi.fn(),
  deleteVault: vi.fn(),
  convertFolderToVault: vi.fn(),
  listCrdtChanges: vi.fn(),
};

// Partial mocks throughout: the handlers import the server barrel, whose
// partial mock below spreads every export, so each module it re-exports has to
// answer for all of its own.
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => [DOC, DREAM_PAGE].find((d) => d.id === id) ?? null,
  mirrorDocContent: async () => undefined,
}));
vi.mock("../src/server/links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/links")>()),
  getLinkByToken: async () => null,
}));
vi.mock("../src/server/members", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/members")>()),
  getDocAccess: async () => null, teamDocs: async () => new Set(),
  setMemberPath: async () => true,
  removeMember: async () => true,
}));
vi.mock("../src/server/owner-name", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/owner-name")>()),
  ownerDisplayName: async (u: string) => u,
}));
vi.mock("../src/server/crdt-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/crdt-store")>()),
  listCrdtChanges: (u: string, s: string | null, v?: string | { vaultId?: string }) => seams.listCrdtChanges(u, s, v),
}));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));
vi.mock("../src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server")>()),
  editDocCrdt: (id: string) => seams.editDocCrdt(id),
  readDocCrdt: (id: string) => seams.readDocCrdt(id),
  readDocWithArchive: (id: string) => seams.readDocCrdt(id),
  publishDocument: (id: string) => seams.publishDocument(id),
  deleteVault: (id: string, owner: string) => seams.deleteVault(id, owner),
  convertFolderToVault: (input: object) => seams.convertFolderToVault(input),
  getVault: async (id: string) => (id === "a0000000-0000-4000-8000-000000000001" ? VAULT : null),
}));

await import("../src/handlers");
const { definedEndpoints } = await import("../src/handlers/define");

/** An endpoint by its id, called the way a route calls it. */
function call(id: string, req: Request, params: { [name: string]: string } = {}) {
  const e = definedEndpoints().find((d) => d.def.id === id);
  if (!e) throw new Error(`no endpoint ${id}`);
  return e.handle(req, params);
}

const OWNER: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
function req(path: string, init: { method?: string; body?: object } = {}): Request {
  const headers: Record<string, string> = { [CALLER_HEADER]: serializeCaller(OWNER) };
  if (init.body) headers["content-type"] = "application/json";
  return new Request(`https://markbase.so/api/v1${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
}

const DOWN = new Error("permission denied for table doc_crdt");
const SERVER = { error: UNEXPECTED_ANSWER, code: "unexpected" };

let error: MockInstance;
beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const fn of Object.values(seams)) fn.mockReset();
});

describe("docs_editDoc", () => {
  const edit = () => call("docs_editDoc", req("/docs/doc_1/edits", { body: { quote: "a", insert: "b" } }), { id: "doc_1" });

  it("a quote that no longer matches is the caller's, as a 422 in the store's words", async () => {
    seams.editDocCrdt.mockRejectedValueOnce(new Error("Anchor not found: a"));
    const res = await edit();
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "Anchor not found: a" });
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("anything else is the server's", async () => {
    seams.editDocCrdt.mockRejectedValueOnce(DOWN);
    const res = await edit();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual(SERVER);
    expect(error).toHaveBeenCalledWith(`[docs_editDoc] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});

describe("docs_restoreDoc", () => {
  const restore = () => call("docs_restoreDoc", req("/docs/doc_1/restore", { body: { version: 1 } }), { id: "doc_1" });

  it("a version that does not exist is a 422 in the store's words", async () => {
    seams.editDocCrdt.mockRejectedValueOnce(new Error("No version 1"));
    const res = await restore();
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "No version 1" });
    error.mockRestore();
  });

  it("anything else is the server's", async () => {
    seams.editDocCrdt.mockRejectedValueOnce(DOWN);
    const res = await restore();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual(SERVER);
    expect(error).toHaveBeenCalledWith(`[docs_restoreDoc] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});

describe("docs_docAt and docs_docDiff", () => {
  const at = () => call("docs_docAt", req("/docs/doc_1/at?version=2"), { id: "doc_1" });
  const diff = () => call("docs_docDiff", req("/docs/doc_1/diff?from=0&to=2"), { id: "doc_1" });

  it("a version that does not exist is a 404 in the store's words", async () => {
    seams.readDocCrdt.mockRejectedValueOnce(new Error("No version 2"));
    let res = await at();
    expect([res.status, await res.json()]).toEqual([404, { error: "No version 2" }]);
    seams.readDocCrdt.mockRejectedValueOnce(new Error("No version 2"));
    res = await diff();
    expect([res.status, await res.json()]).toEqual([404, { error: "No version 2" }]);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("anything else is the server's", async () => {
    seams.readDocCrdt.mockRejectedValueOnce(DOWN);
    let res = await at();
    expect([res.status, await res.json()]).toEqual([500, SERVER]);
    expect(error).toHaveBeenCalledWith(`[docs_docAt] ${DOWN.message}`, DOWN);
    seams.readDocCrdt.mockRejectedValueOnce(DOWN);
    res = await diff();
    expect([res.status, await res.json()]).toEqual([500, SERVER]);
    expect(error).toHaveBeenCalledWith(`[docs_docDiff] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});

describe("docs_publish", () => {
  const publish = () => call("docs_publish", req("/docs/doc_1/publish", { method: "POST" }), { id: "doc_1" });

  it("a document that is gone, or a version that does not exist, is a 400 in the store's words", async () => {
    seams.publishDocument.mockRejectedValueOnce(new Error("Document not found"));
    let res = await publish();
    expect([res.status, await res.json()]).toEqual([400, { error: "Document not found" }]);
    seams.publishDocument.mockRejectedValueOnce(new Error("No version 9"));
    res = await publish();
    expect([res.status, await res.json()]).toEqual([400, { error: "No version 9" }]);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("anything else is the server's", async () => {
    seams.publishDocument.mockRejectedValueOnce(DOWN);
    const res = await publish();
    expect([res.status, await res.json()]).toEqual([500, SERVER]);
    expect(error).toHaveBeenCalledWith(`[docs_publish] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});

describe("a page the dream wrote", () => {
  it("gets no share link, which would show its quotes of other documents", async () => {
    const res = await call("docs_createLink", req("/docs/page_1/links", { body: { mode: "guest", capability: "viewer" } }), { id: "page_1" });
    expect([res.status, await res.json()]).toEqual([409, { error: expect.stringContaining("Publish it to web instead") }]);
    error.mockRestore();
  });

  it("says in its owner's words why the index is not published", async () => {
    const { NotForReaders } = await import("../src/server");
    seams.publishDocument.mockRejectedValueOnce(new NotForReaders("Not this one."));
    const res = await call("docs_publish", req("/docs/page_1/publish", { method: "POST" }), { id: "page_1" });
    expect([res.status, await res.json()]).toEqual([409, { error: "Not this one." }]);
    error.mockRestore();
  });
});

describe("docs_deleteVault", () => {
  const del = () => call("docs_deleteVault", req("/vaults/a0000000-0000-4000-8000-000000000001", { method: "DELETE" }), { id: "a0000000-0000-4000-8000-000000000001" });

  it("a vault that is gone by the time it is deleted is a 404 in the store's words", async () => {
    seams.deleteVault.mockRejectedValueOnce(new Error("Vault not found"));
    const res = await del();
    expect([res.status, await res.json()]).toEqual([404, { error: "Vault not found" }]);
    error.mockRestore();
  });

  it("anything else is the server's", async () => {
    seams.deleteVault.mockRejectedValueOnce(DOWN);
    const res = await del();
    expect([res.status, await res.json()]).toEqual([500, SERVER]);
    expect(error).toHaveBeenCalledWith(`[docs_deleteVault] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});

describe("docs_convertFolderToVault", () => {
  const convert = () => call("docs_convertFolderToVault", req("/vaults/convert", { body: { fromVaultId: "a0000000-0000-4000-8000-000000000001", folder: "notes", name: "Notes" } }));

  it("a vault that is not the caller's, or the root, is a 400 in the store's words", async () => {
    seams.convertFolderToVault.mockRejectedValueOnce(new Error("Vault not found"));
    let res = await convert();
    expect([res.status, await res.json()]).toEqual([400, { error: "Vault not found" }]);
    seams.convertFolderToVault.mockRejectedValueOnce(new Error("The folder is the vault's root"));
    res = await convert();
    expect([res.status, await res.json()]).toEqual([400, { error: "The folder is the vault's root" }]);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("anything else is the server's", async () => {
    seams.convertFolderToVault.mockRejectedValueOnce(DOWN);
    const res = await convert();
    expect([res.status, await res.json()]).toEqual([500, SERVER]);
    expect(error).toHaveBeenCalledWith(`[docs_convertFolderToVault] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});

describe("docs_crdtChanges", () => {
  it("a store that cannot list is a 503 the daemon retries, said without the store's words", async () => {
    seams.listCrdtChanges.mockRejectedValueOnce(DOWN);
    const res = await call("docs_crdtChanges", req("/docs/crdt/changes?since=c1"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: BUSY_ANSWER, code: "busy" });
    expect(error).toHaveBeenCalledWith(`[docs_crdtChanges] ${DOWN.message}`, DOWN);
    error.mockRestore();
  });
});
