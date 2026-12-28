import { beforeEach, describe, expect, it, vi } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { checkpoint, createDoc, getMarkdown, recordEdits, setMarkdown } from "@markbase/shared/docs";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";

// The edits endpoint asks when this connection last read the document, and an
// edit of words someone has changed since is refused with who changed them.

const TEXT = "The review is on Monday.\n\nLunch is on Monday too.\n";
const ROW = { id: "doc_1", title: "Plan", owner_id: "owner_1", tab_group_id: "doc_1", version: 1, content: TEXT };
let doc = createDoc(TEXT);
let read: FakeResult;
const fake = fakeSupabase({ user_analytics_events: () => read });

vi.mock("@markbase/server/supabase", () => ({ supabase: fake.supabase }));
vi.mock("../src/server/crdt-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/crdt-store")>()),
  broadcastActivity: async () => undefined,
}));
vi.mock("../src/server/documents", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/server/documents")>()), getDocument: async () => ROW }));
vi.mock("../src/server/doc-crdt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-crdt")>()),
  editDocCrdt: async (_id: string, _seed: string, _by: unknown, fn: (d: typeof doc) => unknown) => ({ result: fn(doc), markdown: "" }),
}));
vi.mock("../src/server/members", () => ({ getDocAccess: async () => null, teamDocs: async () => new Set() }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));

const { editDocEndpoint } = await import("../src/handlers/editing");

const AGENT: Caller = { via: "api_key", ownerId: "owner_1", key: { id: "key_1", provider: "claude_code", capability: null } };
const PERSON: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
const edit = (caller: Caller) =>
  editDocEndpoint.handle(
    new Request("https://markbase.so/api/v1/docs/doc_1/edits", {
      method: "POST",
      headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json" },
      body: JSON.stringify({ quote: "Monday", insert: "Friday" }),
    }),
    { id: "doc_1" },
  );
const readCalls = (): FakeCall[] => fake.calls.filter((c) => c.table === "user_analytics_events");

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  fake.calls.length = 0;
  doc = createDoc(TEXT);
  recordEdits(doc, [{ author: "Jessie", text: TEXT }], { at: 1_000 });
  setMarkdown(doc, TEXT.replace("Monday", "Tuesday"));
  recordEdits(doc, [{ author: null, text: getMarkdown(doc) }], { at: 5_000, unknown: { author: "Jessie", agents: ["codex"] } });
  checkpoint(doc);
});

describe("an agent's edit of a line someone changed after it read the document", () => {
  it("is refused, and says who changed it", async () => {
    read = { data: [{ created_at: new Date(5_040).toISOString(), duration_ms: 60 }], error: null };
    const res = await edit(AGENT);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toContain("Jessie's Codex changed that line after you read it");
    expect(getMarkdown(doc)).toContain("Lunch is on Monday too.");
    const asked = readCalls()[0].ops.filter((o) => o.op === "eq").map((o) => o.args);
    expect(asked).toEqual([["doc_id", "doc_1"], ["key_id", "key_1"], ["outcome", "success"]]);
  });

  it("goes in once it has read the document again", async () => {
    read = { data: [{ created_at: new Date(6_000).toISOString(), duration_ms: 60 }], error: null };
    expect((await edit(AGENT)).status).toBe(200);
    expect(getMarkdown(doc)).toContain("Lunch is on Friday too.");
  });

  it.each([
    ["it never read it here", { data: [], error: null }],
    ["the record cannot be read", { data: null, error: { message: "down" } }],
  ] as [string, FakeResult][])("goes in as before when %s", async (_, answer) => {
    read = answer;
    expect((await edit(AGENT)).status).toBe(200);
  });

  it("asks nothing for a person", async () => {
    expect((await edit(PERSON)).status).toBe(200);
    expect(readCalls()).toEqual([]);
  });
});
