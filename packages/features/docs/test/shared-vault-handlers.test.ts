import { describe, it, expect, vi, beforeEach } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// The Shared Vault's API surface (docs/shared-vault.md): the shared list says
// what the member holds and where they file it, a member may file or leave a
// share and the owner may not, and a document's viewer may fetch the media it
// references and nothing else in the owner's vault. The data layer is mocked
// at the seam the handlers call it through; what is under test is who gets
// through and what the handler makes of the answer.

const getDocument = vi.fn();
const listSharedDocumentsForUser = vi.fn();
const listDocumentsForUser = vi.fn();
const getMemberCapability = vi.fn();
const setMemberPath = vi.fn();
const removeMember = vi.fn();
const listAssets = vi.fn();
const getVault = vi.fn();

vi.mock("../src/server/documents", () => ({
  getDocument: (id: string) => getDocument(id),
  listSharedDocumentsForUser: (u: string, c: boolean) => listSharedDocumentsForUser(u, c),
  listDocumentsForUser: (u: string, v?: string, c?: boolean) => listDocumentsForUser(u, v, c),
}));
vi.mock("../src/server/members", () => ({
  getDocAccess: async (d: string, u: string) => {
    const capability = await getMemberCapability(d, u);
    return capability ? { capability, team: false } : null;
  },
  teamDocs: async () => new Set(),
  setMemberPath: (d: string, u: string, p: string | null) => setMemberPath(d, u, p),
  removeMember: (d: string, u: string) => removeMember(d, u),
}));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({
  ownerDisplayName: async (userId: string) => (userId === "owner_1" ? "Ada" : `name-of(${userId})`),
}));
vi.mock("../src/server/assets", () => ({
  listAssets: (v: string) => listAssets(v),
  signAssetUrl: async (a: { vault_id: string; sha256: string }) => `https://signed/${a.vault_id}/${a.sha256}`,
}));
// The live text is the CRDT; with none stored, the row's content is the seed.
vi.mock("../src/server/crdt-store", () => ({ loadCrdtSnapshot: async () => null }));
const publishedTabText = vi.fn();
vi.mock("../src/server/publish", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/publish")>()),
  publishedTabText: (id: string) => publishedTabText(id),
}));
vi.mock("../src/server/vaults", () => ({
  getVault: (id: string) => getVault(id),
  isInVault: async (id: string, userId: string) => {
    const v = (await getVault(id)) as { owner_id: string } | null;
    return v !== null && v.owner_id === userId;
  }, roleInVault: async (v: { owner_id: string }, userId: string) => (v.owner_id === userId ? "owner" : null), listTeamVaultsOfOthers: async () => [], userOwnsVault: async (id: string, userId: string) => {
    const v = (await getVault(id)) as { owner_id: string } | null;
    return v !== null && v.owner_id === userId;
  },
}));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const { listDocsEndpoint, setMemberPathEndpoint, leaveShareEndpoint } = await import("../src/handlers/documents");
const { listAssetsEndpoint } = await import("../src/handlers/assets");
// The tests below call an endpoint the way a route does: its `handle`, with the
// path's parameters. These keep the call sites reading as method-on-resource.
const docsHandler = { GET: (r: Request) => listDocsEndpoint.handle(r, {}) };
const docMembershipHandler = {
  PATCH: (r: Request, id: string) => setMemberPathEndpoint.handle(r, { id }),
  DELETE: (r: Request, id: string) => leaveShareEndpoint.handle(r, { id }),
};
const assetsHandler = { GET: (r: Request) => listAssetsEndpoint.handle(r, {}) };

const DOC = {
  id: "doc_1",
  owner_id: "owner_1",
  vault_id: "a0000000-0000-4000-8000-000000000001",
  path: "notes/plan.md",
  content: "# Plan\n\n![d](img/diagram.png)\n![far](../shared/logo.png)\n![web](https://x/y.png)\n",
};
const OWNER: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
const MEMBER: Caller = { via: "session", ownerId: "user_2", email: "m@example.com" };
const MEMBER_KEY: Caller = {
  via: "api_key",
  ownerId: "user_2",
  key: { id: "key_2", provider: "claude_code", capability: null },
};

function req(
  caller: Caller | null,
  url: string,
  init: { method?: string; body?: string; headers?: Record<string, string> } = {}
): Request {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (caller) headers[CALLER_HEADER] = serializeCaller(caller);
  if (init.body) headers["content-type"] = "application/json";
  return new Request(`https://markbase.so/api/v1${url}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body,
  });
}

beforeEach(() => {
  getDocument.mockReset().mockResolvedValue(DOC);
  getMemberCapability.mockReset().mockResolvedValue(null);
  setMemberPath.mockReset().mockResolvedValue(true);
  removeMember.mockReset().mockResolvedValue(true);
  listAssets.mockReset().mockResolvedValue([]);
  publishedTabText.mockReset().mockResolvedValue(null);
  getVault.mockReset().mockResolvedValue({ id: "a0000000-0000-4000-8000-000000000001", owner_id: "owner_1" });
  listSharedDocumentsForUser.mockReset().mockResolvedValue([]);
  listDocumentsForUser.mockReset().mockResolvedValue([]);
});

describe("GET /docs?scope=shared", () => {
  const row = {
    id: "doc_1",
    title: "Plan: Q4",
    version: 3,
    owner_id: "owner_1",
    tab_group_id: "g1",
    position: 0,
    created_at: "2026-01-01",
    updated_at: "2026-01-02",
    path: "notes/plan.md",
    vault_id: "a0000000-0000-4000-8000-000000000001",
    capability: "viewer",
    member_path: null,
    has_crdt: true,
  };

  it("says what the member holds, and lays the document out by owner and title", async () => {
    listSharedDocumentsForUser.mockResolvedValue([row]);
    const res = await docsHandler.GET(req(MEMBER, "/docs?scope=shared"));
    expect(res.status).toBe(200);
    const { docs } = (await res.json()) as { docs: Array<Record<string, string | boolean | null>> };
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({
      id: "doc_1",
      capability: "viewer",
      owner_name: "Ada",
      // The member's path, not the owner's: the colon in the title is not a
      // filename character, so it becomes a dash.
      path: "Ada/Plan- Q4.md",
      member_path: null,
      owner_path: "notes/plan.md",
      has_crdt: true,
      vault_id: "a0000000-0000-4000-8000-000000000001",
    });
    expect(listSharedDocumentsForUser).toHaveBeenCalledWith("user_2", false);
  });

  it("uses the member's own path once they have filed it", async () => {
    listSharedDocumentsForUser.mockResolvedValue([{ ...row, member_path: "work/plan.md" }]);
    const res = await docsHandler.GET(req(MEMBER, "/docs?scope=shared&content=1"));
    const { docs } = (await res.json()) as { docs: Array<{ path: string; member_path: string }> };
    expect(docs[0].path).toBe("work/plan.md");
    expect(docs[0].member_path).toBe("work/plan.md");
    expect(listSharedDocumentsForUser).toHaveBeenCalledWith("user_2", true);
  });

  it("leaves the owned list exactly as it was", async () => {
    listDocumentsForUser.mockResolvedValue([{ ...row, capability: undefined }]);
    const res = await docsHandler.GET(req(OWNER, "/docs?vault=a0000000-0000-4000-8000-000000000001"));
    const { docs } = (await res.json()) as { docs: Array<Record<string, string>> };
    expect(docs[0].path).toBe("notes/plan.md");
    expect(docs[0]).not.toHaveProperty("owner_name");
    expect(listSharedDocumentsForUser).not.toHaveBeenCalled();
  });
});

describe("PATCH /docs/:id/membership", () => {
  it("files the document where the member says, in the member's row only", async () => {
    getMemberCapability.mockResolvedValue("viewer");
    const res = await docMembershipHandler.PATCH(
      req(MEMBER, "/docs/doc_1/membership", { method: "PATCH", body: JSON.stringify({ path: "/Work//plan.md" }) }),
      "doc_1"
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, path: "Work/plan.md" });
    expect(setMemberPath).toHaveBeenCalledWith("doc_1", "user_2", "Work/plan.md");
  });

  it("works for the member's daemon on its key, which is how a rename on disk arrives", async () => {
    getMemberCapability.mockResolvedValue("editor");
    const res = await docMembershipHandler.PATCH(
      req(MEMBER_KEY, "/docs/doc_1/membership", { method: "PATCH", body: JSON.stringify({ path: "a.md" }) }),
      "doc_1"
    );
    expect(res.status).toBe(200);
    expect(setMemberPath).toHaveBeenCalledWith("doc_1", "user_2", "a.md");
  });

  it("null returns the document to the default layout", async () => {
    getMemberCapability.mockResolvedValue("viewer");
    const res = await docMembershipHandler.PATCH(
      req(MEMBER, "/docs/doc_1/membership", { method: "PATCH", body: JSON.stringify({ path: null }) }),
      "doc_1"
    );
    expect(res.status).toBe(200);
    expect(setMemberPath).toHaveBeenCalledWith("doc_1", "user_2", null);
  });

  it("refuses the owner, who has no membership and a path of their own", async () => {
    const res = await docMembershipHandler.PATCH(
      req(OWNER, "/docs/doc_1/membership", { method: "PATCH", body: JSON.stringify({ path: "x.md" }) }),
      "doc_1"
    );
    expect(res.status).toBe(400);
    expect(setMemberPath).not.toHaveBeenCalled();
  });

  it("hides the document from a stranger", async () => {
    const res = await docMembershipHandler.PATCH(
      req(MEMBER, "/docs/doc_1/membership", { method: "PATCH", body: JSON.stringify({ path: "x.md" }) }),
      "doc_1"
    );
    expect(res.status).toBe(404);
  });

  it("rejects a body with no path", async () => {
    getMemberCapability.mockResolvedValue("viewer");
    const res = await docMembershipHandler.PATCH(
      req(MEMBER, "/docs/doc_1/membership", { method: "PATCH", body: "{}" }),
      "doc_1"
    );
    expect(res.status).toBe(400);
  });
});

describe("DELETE /docs/:id/membership", () => {
  it("lets a member leave — the document is untouched", async () => {
    getMemberCapability.mockResolvedValue("commenter");
    const res = await docMembershipHandler.DELETE(
      req(MEMBER, "/docs/doc_1/membership", { method: "DELETE" }),
      "doc_1"
    );
    expect(res.status).toBe(200);
    expect(removeMember).toHaveBeenCalledWith("doc_1", "user_2");
  });

  it("refuses the owner — leaving is not deleting", async () => {
    const res = await docMembershipHandler.DELETE(
      req(OWNER, "/docs/doc_1/membership", { method: "DELETE" }),
      "doc_1"
    );
    expect(res.status).toBe(400);
    expect(removeMember).not.toHaveBeenCalled();
  });
});

describe("GET /assets?doc=:id", () => {
  const vaultAssets = [
    { id: "a1", vault_id: "a0000000-0000-4000-8000-000000000001", path: "notes/img/diagram.png", sha256: "s1", size_bytes: 1, content_type: "image/png", owner_id: "owner_1", created_at: "" },
    { id: "a2", vault_id: "a0000000-0000-4000-8000-000000000001", path: "shared/logo.png", sha256: "s2", size_bytes: 1, content_type: "image/png", owner_id: "owner_1", created_at: "" },
    { id: "a3", vault_id: "a0000000-0000-4000-8000-000000000001", path: "private/secret.png", sha256: "s3", size_bytes: 1, content_type: "image/png", owner_id: "owner_1", created_at: "" },
  ];

  it("gives a viewer the assets the document references, resolved against the owner's path, and no others", async () => {
    getMemberCapability.mockResolvedValue("viewer");
    listAssets.mockResolvedValue(vaultAssets);
    const res = await assetsHandler.GET(req(MEMBER, "/assets?doc=doc_1"));
    expect(res.status).toBe(200);
    const { assets } = (await res.json()) as { assets: Array<{ path: string; url: string }> };
    expect(assets.map((a) => a.path).sort()).toEqual(["notes/img/diagram.png", "shared/logo.png"]);
    expect(assets[0].url).toMatch(/^https:\/\/signed\/a0000000-0000-4000-8000-000000000001\//);
    expect(listAssets).toHaveBeenCalledWith("a0000000-0000-4000-8000-000000000001");
  });

  it("hides the document — and so the vault's media — from a stranger", async () => {
    const res = await assetsHandler.GET(req(MEMBER, "/assets?doc=doc_1"));
    expect(res.status).toBe(404);
    expect(listAssets).not.toHaveBeenCalled();
  });

  it("lists the whole vault for its owner, with no targets, since no document is asked about", async () => {
    listAssets.mockResolvedValue(vaultAssets);
    const res = await assetsHandler.GET(req(OWNER, "/assets?vault=a0000000-0000-4000-8000-000000000001"));
    const { assets } = (await res.json()) as { assets: Array<{ path: string; targets: string[] }> };
    expect(assets.map((a) => [a.path, a.targets])).toEqual(vaultAssets.map((a) => [a.path, []]));
  });

  it("gives one file of the vault by its path", async () => {
    listAssets.mockResolvedValue(vaultAssets);
    const ask = async (path: string) => ((await (await assetsHandler.GET(req(OWNER, `/assets?vault=a0000000-0000-4000-8000-000000000001&path=${path}`))).json()) as { assets: Array<{ path: string }> }).assets.map((a) => a.path);
    expect(await ask(encodeURIComponent(vaultAssets[0].path))).toEqual([vaultAssets[0].path]);
    expect(await ask("assets/none.pdf")).toEqual([]);
  });

  it("refuses a stranger the vault list", async () => {
    expect((await assetsHandler.GET(req(null, "/assets?vault=a0000000-0000-4000-8000-000000000001"))).status).toBe(401);
  });

  it("still refuses a member the whole vault", async () => {
    getMemberCapability.mockResolvedValue("editor");
    const res = await assetsHandler.GET(req(MEMBER, "/assets?vault=a0000000-0000-4000-8000-000000000001"));
    expect(res.status).toBe(404);
  });

  it("answers 304 to the tag it gave, like the vault listing", async () => {
    getMemberCapability.mockResolvedValue("viewer");
    listAssets.mockResolvedValue(vaultAssets);
    const first = await assetsHandler.GET(req(MEMBER, "/assets?doc=doc_1&urls=0"));
    const etag = first.headers.get("etag") as string;
    expect(etag).toBeTruthy();
    const again = await assetsHandler.GET(
      req(MEMBER, "/assets?doc=doc_1&urls=0", { headers: { "if-none-match": etag } })
    );
    expect(again.status).toBe(304);
  });

  it("refuses vault and doc together, neither, and a path in neither", async () => {
    expect((await assetsHandler.GET(req(OWNER, "/assets?vault=a0000000-0000-4000-8000-000000000001&doc=doc_1"))).status).toBe(400);
    expect((await assetsHandler.GET(req(OWNER, "/assets"))).status).toBe(400);
    expect((await assetsHandler.GET(req(OWNER, "/assets?path=x.png"))).status).toBe(400);
  });

  it("says which targets in the text name each file, so every reader's editor can show them", async () => {
    getMemberCapability.mockResolvedValue("viewer");
    listAssets.mockResolvedValue(vaultAssets);
    const { assets } = (await (await assetsHandler.GET(req(MEMBER, "/assets?doc=doc_1"))).json()) as {
      assets: Array<{ path: string; targets: string[] }>;
    };
    expect(assets.map((a) => [a.path, a.targets])).toEqual([
      ["notes/img/diagram.png", ["img/diagram.png"]],
      ["shared/logo.png", ["../shared/logo.png"]],
    ]);
  });

  it("gives the owner the same answer, and an empty one for a document in no vault", async () => {
    listAssets.mockResolvedValue(vaultAssets);
    const res = await assetsHandler.GET(req(OWNER, "/assets?doc=doc_1"));
    expect(((await res.json()) as { assets: unknown[] }).assets).toHaveLength(2);
    getDocument.mockResolvedValue({ ...DOC, vault_id: null });
    const none = await assetsHandler.GET(req(OWNER, "/assets?doc=doc_1"));
    expect(await none.json()).toEqual({ assets: [] });
  });

  it("redirects a reader to one image the document shows, and to nothing else", async () => {
    getMemberCapability.mockResolvedValue("viewer");
    listAssets.mockResolvedValue(vaultAssets);
    const one = await assetsHandler.GET(req(MEMBER, "/assets?doc=doc_1&path=img%2Fdiagram.png"));
    expect(one.status).toBe(302);
    expect(one.headers.get("location")).toBe("https://signed/a0000000-0000-4000-8000-000000000001/s1");
    expect(one.headers.get("cache-control")).toBe("private, max-age=300");
    const secret = await assetsHandler.GET(req(MEMBER, "/assets?doc=doc_1&path=..%2Fprivate%2Fsecret.png"));
    expect(secret.status).toBe(404);
  });

  it("shows a stranger the images a published page shows, and only those", async () => {
    publishedTabText.mockResolvedValue({ markdown: "![d](img/diagram.png)", path: "notes/plan.md", vaultId: "a0000000-0000-4000-8000-000000000001", shown: null });
    listAssets.mockResolvedValue(vaultAssets);
    const list = await assetsHandler.GET(req(null, "/assets?doc=doc_1"));
    expect(((await list.json()) as { assets: Array<{ path: string }> }).assets.map((a) => a.path)).toEqual(["notes/img/diagram.png"]);
    const one = await assetsHandler.GET(req(null, "/assets?doc=doc_1&path=img%2Fdiagram.png"));
    expect(one.status).toBe(302);
    expect(one.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=300");
    expect((await assetsHandler.GET(req(null, "/assets?doc=doc_1&path=..%2Fshared%2Flogo.png"))).status).toBe(404);
    expect(publishedTabText).toHaveBeenCalledWith("doc_1");
  });

  it("shows nothing for a published tab in no vault", async () => {
    publishedTabText.mockResolvedValue({ markdown: "![d](img/diagram.png)", path: null, vaultId: null });
    const res = await assetsHandler.GET(req(null, "/assets?doc=doc_1"));
    expect(await res.json()).toEqual({ assets: [] });
    expect(listAssets).not.toHaveBeenCalled();
  });
});
