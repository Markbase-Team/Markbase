import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc as YDoc } from "yjs";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { checkpoint, createDoc, getMarkdown, setMarkdown, type ChangesAnswer } from "@markbase/shared/docs";
import type { ConflictOf } from "../src/server/conflicts";

// docs_showChanges: what an agent changed in the documents it names, for the
// change card. Only documents the caller can edit, and only conflicts whose
// other document they can open.

const docs: { [id: string]: YDoc } = {};
/** What user_9 may do on each document. */
const ROLES: { [id: string]: string | null } = {};
const conflictsOf = vi.fn();

vi.mock("../src/server/conflicts", () => ({ conflictsOf: (id: string) => conflictsOf(id), openConflict: async () => null, settleConflict: async () => true }));
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => (docs[id] ? { id, title: `Title of ${id}`, owner_id: "owner_1", tab_group_id: id, version: 1, content: "", vault_id: "vault_1" } : null),
}));
vi.mock("../src/server/doc-crdt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-crdt")>()),
  readDocCrdt: async (id: string, _seed: string, fn: (d: YDoc) => ChangesAnswer) => fn(docs[id]),
}));
vi.mock("../src/server/members", () => ({ getDocAccess: async (doc: string) => (ROLES[doc] ? { capability: ROLES[doc], team: false } : null) }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));

const { showChangesEndpoint } = await import("../src/handlers/changes");

const AGENT: Caller = { via: "api_key", ownerId: "owner_1", key: { id: "key_1", provider: "claude_code", capability: null } };
const MEMBER: Caller = { via: "session", ownerId: "user_9", email: "m@example.com" };

async function show(caller: Caller, ids: string | null) {
  const query = ids === null ? "" : `?ids=${encodeURIComponent(ids)}`;
  const res = await showChangesEndpoint.handle(new Request(`https://markbase.so/api/v1/docs/changes${query}`, { headers: { [CALLER_HEADER]: serializeCaller(caller) } }), {});
  return { status: res.status, body: await res.json() };
}

function changedDoc(): YDoc {
  const doc = createDoc("Beta opens on January 12.\n\nFree during beta.\n");
  checkpoint(doc, { author: "Jessie" });
  setMarkdown(doc, "Beta opens on January 19.\n\nFree during beta.\n");
  checkpoint(doc, { author: "Jessie", agents: ["claude"] });
  setMarkdown(doc, `${getMarkdown(doc)}\nBring snacks.\n`);
  checkpoint(doc, { author: "Sam" });
  return doc;
}

const conflict: ConflictOf = {
  vaultId: "vault_1",
  id: "f1",
  reason: "12 or 19.",
  newer: null,
  mine: { docId: "doc_1", quote: "January 19", correction: "January 12" },
  other: { docId: "doc_2", quote: "January 12", correction: "January 19" },
};

beforeEach(() => {
  for (const k of Object.keys(ROLES)) delete ROLES[k];
  Object.assign(docs, { doc_1: changedDoc(), doc_2: createDoc("The beta opens January 12.\n") });
  conflictsOf.mockReset().mockResolvedValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("docs_showChanges", () => {
  it("gives the asking agent's changes in each document, with the link and what an accept needs", async () => {
    const { status, body } = await show(AGENT, '["doc_1","doc_2","doc_1"]');
    expect(status).toBe(200);
    expect(body.documents.map((d: { id: string }) => d.id)).toEqual(["doc_1", "doc_2"]);
    expect(body.documents[0]).toMatchObject({ title: "Title of doc_1", url: expect.stringContaining("doc_1"), base: expect.any(String), others: 1, lines: [{ id: "u0", kind: "changed", by: [{ name: "Claude" }] }] });
    expect(body.documents[0]).not.toHaveProperty("markdown");
    expect(body.documents[1].lines).toEqual([]);
    expect(body.not_shown).toEqual([]);
  });

  it("takes one id as it is, and says when there is none", async () => {
    expect((await show(AGENT, "doc_1")).body.documents).toHaveLength(1);
    for (const ids of [null, "", "[]", "[1]"]) expect((await show(AGENT, ids)).status).toBe(400);
    expect((await show(AGENT, JSON.stringify(Array.from({ length: 21 }, (_, i) => `d${i}`)))).status).toBe(400);
  });

  it("shows only documents the caller can edit", async () => {
    Object.assign(ROLES, { doc_1: "viewer" });
    expect((await show(MEMBER, '["doc_1","doc_2"]')).status).toBe(404);
    ROLES.doc_1 = "editor";
    const { body } = await show(MEMBER, '["doc_1","doc_2","gone"]');
    expect(body.documents.map((d: { id: string }) => d.id)).toEqual(["doc_1"]);
    expect(body.not_shown).toEqual(["doc_2", "gone"]);
  });

  it("marks a conflict only for someone who can open the other document", async () => {
    conflictsOf.mockImplementation(async (id: string) => (id === "doc_1" ? [conflict] : []));
    const found = async (caller: Caller) => (await show(caller, "doc_1")).body.documents[0].lines[0].conflicts;
    expect(await found(AGENT)).toMatchObject([{ id: "f1", other: { title: "Title of doc_2" }, choices: ["this", "other", "both"] }]);
    ROLES.doc_1 = "editor";
    expect(await found(MEMBER)).toEqual([]);
  });

  it("still shows the changes when the conflicts cannot be read", async () => {
    conflictsOf.mockRejectedValue(new Error("secret detail"));
    const { status, body } = await show(AGENT, "doc_1");
    expect(status).toBe(200);
    expect(body.documents[0].lines).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("secret");
  });
});
