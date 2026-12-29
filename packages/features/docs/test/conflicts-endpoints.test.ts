import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import type { ConflictOf } from "../src/server/conflicts";

// The conflicts of a document over the API: who is told of one, and who may
// say which side stands. Both documents have to be the caller's to open.

const ROW = { title: "Pricing", owner_id: "owner_1", version: 1, content: "", vault_id: "vault_1" };
const ROLES: { [key: string]: string | null } = {};
const conflictsOf = vi.fn();
const openConflict = vi.fn();
const settleConflict = vi.fn();
const writeIndex = vi.fn();

vi.mock("../src/server/conflicts", () => ({ conflictsOf: (id: string) => conflictsOf(id), openConflict: (doc: string, id: string) => openConflict(doc, id), settleConflict: (...a: [object, string, object]) => settleConflict(...a) }));
vi.mock("../src/server/dream-index", () => ({ writeIndex: (vault: string) => writeIndex(vault) }));
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => ({ ...ROW, id, tab_group_id: id, title: id === "doc_2" ? "Launch plan" : "Pricing" }),
}));
vi.mock("../src/server/members", () => ({ getDocAccess: async (doc: string) => (ROLES[doc] ? { capability: ROLES[doc], team: false } : null) }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => ({ doc_id: "doc_1", mode: "guest", capability: "editor" }) }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));

const { conflictsEndpoint, settleConflictEndpoint } = await import("../src/handlers/conflicts");

const OWNER: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
const MEMBER: Caller = { via: "session", ownerId: "user_9", email: "m@example.com" };
const conflict = (over: { mine?: string | null; other?: string | null } = {}): ConflictOf => ({
  vaultId: "vault_1",
  id: "f1",
  reason: "15 or 20.",
  newer: null,
  mine: { docId: "doc_1", quote: "20%", correction: over.mine === undefined ? "15%" : over.mine },
  other: { docId: "doc_2", quote: "15%", correction: over.other === undefined ? "20%" : over.other },
});

async function call(endpoint: typeof conflictsEndpoint, caller: Caller | null, body?: string) {
  const headers: Record<string, string> = caller ? { [CALLER_HEADER]: serializeCaller(caller) } : { "x-share-token": "tok" };
  const res = await endpoint.handle(new Request("https://markbase.so/api/v1/x", { method: endpoint.def.method, headers, ...(body === undefined ? {} : { body }) }), { id: "doc_1" });
  return { status: res.status, body: await res.json() };
}
const settle = (caller: Caller | null, body: object) => call(settleConflictEndpoint, caller, JSON.stringify(body));

beforeEach(() => {
  for (const k of Object.keys(ROLES)) delete ROLES[k];
  conflictsOf.mockReset().mockResolvedValue([conflict()]);
  openConflict.mockReset().mockResolvedValue(conflict());
  settleConflict.mockReset().mockResolvedValue(true);
  writeIndex.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a document's conflicts", () => {
  const choices = async (caller: Caller) => (await call(conflictsEndpoint, caller)).body.conflicts.map((c: { choices: string[] }) => c.choices);

  it("shows both sides, and what the person can choose", async () => {
    expect(await call(conflictsEndpoint, OWNER)).toEqual({
      status: 200,
      body: { conflicts: [{ id: "f1", quote: "20%", reason: "15 or 20.", newer: null, other: { id: "doc_2", title: "Launch plan", quote: "15%" }, choices: ["this", "other", "both"] }], out_of_date: null },
    });
    conflictsOf.mockResolvedValue([conflict({ mine: null, other: null })]);
    expect(await choices(OWNER)).toEqual([["both"]]);
  });

  it("tells nobody of a document they cannot open", async () => {
    Object.assign(ROLES, { doc_1: "editor" });
    expect((await call(conflictsEndpoint, MEMBER)).body).toEqual({ conflicts: [], out_of_date: null });
  });

  it("says when all of it is out of date, apart from its passages, and nothing to the one that replaced it", async () => {
    const whole = { ...conflict({ mine: null, other: null }), id: "w1", newer: "other" as const, mine: { docId: "doc_1", quote: "", correction: null } };
    conflictsOf.mockResolvedValue([conflict(), whole]);
    const { body } = await call(conflictsEndpoint, OWNER);
    expect(body.conflicts.map((c: { id: string }) => c.id)).toEqual(["f1"]);
    expect(body.out_of_date).toEqual({ id: "w1", reason: "15 or 20.", other: { id: "doc_2", title: "Launch plan" }, may_keep: true });
    Object.assign(ROLES, { doc_1: "viewer", doc_2: "viewer" });
    expect((await call(conflictsEndpoint, MEMBER)).body.out_of_date).toMatchObject({ may_keep: false });
    conflictsOf.mockResolvedValue([{ ...whole, newer: "this", mine: { ...whole.other }, other: { ...whole.mine, docId: "doc_2" } }]);
    expect((await call(conflictsEndpoint, OWNER)).body).toEqual({ conflicts: [], out_of_date: null });
  });

  it("offers only the changes the person could make themselves", async () => {
    Object.assign(ROLES, { doc_1: "editor", doc_2: "viewer" });
    expect(await choices(MEMBER)).toEqual([["other", "both"]]);
    Object.assign(ROLES, { doc_1: "viewer", doc_2: "editor" });
    expect(await choices(MEMBER)).toEqual([[]]);
  });

  it("answers a failure with the shared sentence", async () => {
    conflictsOf.mockRejectedValue(new Error("secret detail"));
    const { status, body } = await call(conflictsEndpoint, OWNER);
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("secret");
  });
});

describe("saying which side stands", () => {
  it("settles it as the person", async () => {
    expect(await settle(OWNER, { id: "f1", keep: "this" })).toEqual({ status: 200, body: { ok: true } });
    expect(writeIndex).toHaveBeenCalledWith("vault_1");
    expect(openConflict).toHaveBeenCalledWith("doc_1", "f1");
    expect(settleConflict).toHaveBeenCalledWith(conflict(), "this", expect.objectContaining({ kind: "user", userId: "owner_1" }));
  });

  it("stands when the page that names it cannot be written", async () => {
    writeIndex.mockRejectedValue(new Error("x"));
    expect((await settle(OWNER, { id: "f1", keep: "both" })).status).toBe(200);
  });

  it("refuses what it cannot read, and a choice that is not theirs", async () => {
    expect((await call(settleConflictEndpoint, OWNER, "{")).status).toBe(400);
    for (const body of [{}, { id: "f1" }, { id: "f1", keep: "neither" }, { keep: "this" }]) expect((await settle(OWNER, body)).status).toBe(400);
    Object.assign(ROLES, { doc_1: "editor", doc_2: "viewer" });
    expect((await settle(MEMBER, { id: "f1", keep: "this" })).status).toBe(403);
    expect((await settle(null, { id: "f1", keep: "both" })).status).toBe(403);
    expect(settleConflict).not.toHaveBeenCalled();
  });

  it("says when the text moved on, and when the other document is not theirs to open", async () => {
    settleConflict.mockResolvedValue(false);
    expect((await settle(OWNER, { id: "f1", keep: "this" })).status).toBe(409);
    openConflict.mockResolvedValue(null);
    expect((await settle(OWNER, { id: "f1", keep: "this" })).status).toBe(409);
    Object.assign(ROLES, { doc_1: "editor" });
    openConflict.mockResolvedValue(conflict());
    expect((await settle(MEMBER, { id: "f1", keep: "both" })).status).toBe(409);
    settleConflict.mockRejectedValue(new Error("x"));
    expect((await settle(OWNER, { id: "f1", keep: "both" })).status).toBe(500);
  });
});
