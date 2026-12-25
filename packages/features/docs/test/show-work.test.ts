import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";

// What an agent's calls show to whoever has the document open, and what they
// do not: a person's calls, and an agent that may only read.

const ROW = { id: "doc_1", title: "Plan", owner_id: "owner_1", tab_group_id: "doc_1", version: 1, content: "Status: draft\n" };
const told = vi.fn(async (..._: unknown[]) => undefined);

vi.mock("../src/server/crdt-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/crdt-store")>()),
  broadcastActivity: told,
}));
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async () => ROW,
  listTabs: async () => [],
}));
vi.mock("../src/server/doc-crdt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-crdt")>()),
  readDocCrdt: async () => ({ content: ROW.content, doc_json: {}, review: null }),
  editDocCrdt: async (_id: string, _seed: string, _by: unknown, _fn: unknown) => {
    if (refuse) throw new Error("anchor not found");
    return { result: undefined, markdown: "" };
  },
}));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => null, teamDocs: async () => new Set(), setMemberPath: async () => true, removeMember: async () => true }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));

const { readDocEndpoint } = await import("../src/handlers/documents");
const { editDocEndpoint, showWorkEndpoint } = await import("../src/handlers/editing");

let refuse = false;
const agent = (capability: "viewer" | null): Caller => ({ via: "api_key", ownerId: "owner_1", key: { id: "k", provider: "claude_code", capability } });
const PERSON: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };

function req(caller: Caller, body?: object): Request {
  return new Request("https://markbase.so/api/v1/docs/doc_1", {
    method: body ? "POST" : "GET",
    headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
  });
}
const id = { id: "doc_1" };
const shown = () => told.mock.calls.map((c) => c[1]);

beforeEach(() => {
  told.mockClear();
  refuse = false;
});

describe("what an agent's calls show on the page", () => {
  it("shows it reading, and where it writes", async () => {
    await readDocEndpoint.handle(req(agent(null)), id);
    await editDocEndpoint.handle(req(agent(null), { quote: "draft", insert: "ready" }), id);
    expect(shown()).toEqual([
      { who: expect.stringContaining("Jessie's"), doing: "reading" },
      { who: expect.stringContaining("Jessie's"), doing: "writing", quote: "draft" },
    ]);
  });

  it("stops saying it writes when the edit is refused", async () => {
    refuse = true;
    const res = await editDocEndpoint.handle(req(agent(null), { quote: "gone", insert: "x" }), id);
    expect(res.status).toBe(422);
    expect(shown().map((a) => (a as { doing: string }).doing)).toEqual(["writing", "here"]);
  });

  it("shows nothing of a person, or of an agent that may only read", async () => {
    await readDocEndpoint.handle(req(PERSON), id);
    await readDocEndpoint.handle(req(agent("viewer")), id);
    expect(told).not.toHaveBeenCalled();
    expect((await showWorkEndpoint.handle(req(agent("viewer"), { doing: "thinking" }), id)).status).toBe(403);
  });

  it("passes on what the agent says, and refuses what is not a word for it", async () => {
    await showWorkEndpoint.handle(req(agent(null), { doing: "thinking", quote: "Status" }), id);
    await showWorkEndpoint.handle(req(agent(null), { doing: "writing", quote: "Status", draft: "Status: re" }), id);
    expect(shown()).toMatchObject([{ doing: "thinking", quote: "Status" }, { doing: "writing", draft: "Status: re" }]);
    for (const bad of [{}, { doing: "reading" }, { doing: "thinking", quote: 3 }, { doing: "writing", draft: "x".repeat(8_001) }]) {
      expect((await showWorkEndpoint.handle(req(agent(null), bad), id)).status).toBe(400);
    }
  });
});
