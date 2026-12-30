import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// Who may share a document, as in Google Docs: its owner and whoever may edit
// it. Someone who may only read or comment may not, and is not shown the links
// either, since a link's token is its access. A key its owner held to Editor
// may write and not share, on their own documents and on others'.

const DOC = { id: "doc_1", owner_id: "owner_1", content: "" };
const LINK = { id: "l1", doc_id: "doc_1", token: "tok", mode: "member", capability: "editor" };
const access = vi.fn<() => string | null>();
const createLink = vi.fn(async (_input: { createdBy: string }) => LINK);
const revokeLink = vi.fn(async (_id: string, _docId: string) => undefined);

vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async () => DOC,
}));
vi.mock("../src/server/links", () => ({
  getLinkByToken: async () => null,
  listLinks: async () => [LINK],
  createLink: (input: { createdBy: string }) => createLink(input),
  revokeLink: (id: string, docId: string) => revokeLink(id, docId),
}));
vi.mock("../src/server/members", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/members")>()),
  getDocAccess: async () => {
    const capability = access();
    return capability ? { capability, team: false } : null;
  },
}));
vi.mock("../src/server/owner-name", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/owner-name")>()),
  ownerDisplayName: async (u: string) => u,
}));

await import("../src/handlers");
const { definedEndpoints } = await import("../src/handlers/define");

const person = (ownerId: string): Caller => ({ via: "session", ownerId, email: "p@example.com" });
const key = (ownerId: string, capability: "editor" | null): Caller => ({ via: "api_key", ownerId, key: { id: "k1", provider: "claude_code", capability } });

async function call(id: string, caller: Caller, method: string): Promise<Response> {
  const e = definedEndpoints().find((d) => d.def.id === id);
  if (!e) throw new Error(`no endpoint ${id}`);
  const req = new Request("https://markbase.so/api/v1/docs/doc_1/links", {
    method,
    headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
    ...(method === "POST" ? { body: JSON.stringify({ mode: "member", capability: "viewer" }) } : {}),
  });
  return e.handle(req, { id: "doc_1", linkId: "l1" });
}

/** The answers to listing, creating and revoking, in that order. */
async function sharing(caller: Caller): Promise<number[]> {
  const list = await call("docs_listLinks", caller, "GET");
  const create = await call("docs_createLink", caller, "POST");
  const revoke = await call("docs_deleteLink", caller, "DELETE");
  return [list.status, create.status, revoke.status];
}

beforeEach(() => {
  access.mockReset().mockReturnValue(null);
  createLink.mockClear();
  revokeLink.mockClear();
});

describe("sharing a document", () => {
  it("is for its owner", async () => {
    expect(await sharing(person("owner_1"))).toEqual([200, 201, 200]);
  });

  it("is for someone it was shared with to edit, and the link is theirs", async () => {
    access.mockReturnValue("editor");
    expect(await sharing(person("editor_1"))).toEqual([200, 201, 200]);
    expect(createLink).toHaveBeenCalledWith(expect.objectContaining({ createdBy: "editor_1" }));
  });

  it.each(["viewer", "commenter"])("is not for a %s, who is not shown the links either", async (role) => {
    access.mockReturnValue(role);
    expect(await sharing(person("reader_1"))).toEqual([403, 403, 403]);
    expect([createLink.mock.calls.length, revokeLink.mock.calls.length]).toEqual([0, 0]);
  });

  it("is not for a stranger, who is not told the document exists", async () => {
    expect(await sharing(person("stranger_1"))).toEqual([404, 404, 404]);
  });

  it("is not for a key held to Editor, on its owner's document or another's", async () => {
    expect(await sharing(key("owner_1", "editor"))).toEqual([403, 403, 403]);
    access.mockReturnValue("editor");
    expect(await sharing(key("editor_1", "editor"))).toEqual([403, 403, 403]);
    expect(createLink).not.toHaveBeenCalled();
  });

  it("is for a key given full access, as far as its owner may share", async () => {
    expect(await sharing(key("owner_1", null))).toEqual([200, 201, 200]);
    access.mockReturnValue("editor");
    expect(await sharing(key("editor_1", null))).toEqual([200, 201, 200]);
    access.mockReturnValue("viewer");
    expect(await sharing(key("reader_1", null))).toEqual([403, 403, 403]);
  });
});
