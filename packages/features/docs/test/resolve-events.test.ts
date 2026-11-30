import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewDoc } from "@markbase/shared/docs/views";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";
import type { IncomingEvent } from "../src/server/webhook-sources";

// Which documents an event is about, and why: covers and mentions for a code
// change, the service and who read what for an incident. The document index,
// the documents' text and the read log are canned; the links are what is
// under test.

let candidates: ViewDoc[];
let contents: { id: string; content: string }[];
let reads: { doc_id: string; owner_id: string; client: string | null; provider: string | null }[];
let readsError: { message: string } | null;
const queryDocuments = vi.fn(async (input: { contains: Record<string, unknown> }) =>
  candidates.filter((d) => Object.entries(input.contains).every(([k, v]) => d.properties[k] === v)),
);
/** The ids a query's `in("doc_id", …)` named, as the database would honour them. */
const askedIds = (call: FakeCall): string[] => (call.ops.find((o) => o.op === "in" && o.args[0] === "doc_id")?.args[1] as string[]) ?? [];
const results: Record<string, FakeResult | ((call: FakeCall) => FakeResult)> = {
  documents: () => ({ data: contents, error: null }),
  user_analytics_events: (call) => ({ data: reads.filter((r) => askedIds(call).includes(r.doc_id)), error: readsError }),
};
const fake = fakeSupabase(results);

vi.mock("@markbase/server/supabase", () => ({ supabase: fake.supabase }));
vi.mock("../src/server/query-documents", () => ({ queryDocuments: (input: { contains: Record<string, unknown> }) => queryDocuments(input) }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async (id: string) => ({ u1: "Jessie", u2: "Sam" })[id] ?? id }));

const { linkEvent } = await import("../src/server/resolve-events");

const VAULT = { id: "v1", owner_id: "u1" };
const doc = (id: string, properties: Record<string, unknown>): ViewDoc => ({ id, title: id, path: null, vault_id: "v1", owner_id: "u1", updated_at: "2026-11-30T00:00:00Z", properties: properties as ViewDoc["properties"] });

const pr: IncomingEvent = {
  kind: "pr.merged",
  externalId: "512",
  at: "2026-11-30T01:40:00.000Z",
  actorName: "sam",
  title: "retry budget",
  ref: "#512",
  url: null,
  fields: { files: ["src/api/errors.ts", "src/billing/pay.ts", "README.md"] },
};
const triggered: IncomingEvent = {
  kind: "incident.triggered",
  externalId: "I1",
  at: "2026-11-30T02:14:00.000Z",
  actorName: "Grafana OnCall",
  title: "API 5xx spike",
  ref: "I1",
  url: null,
  fields: { service: "api", severity: "sev1" },
};

beforeEach(() => {
  candidates = [
    doc("runbook", { type: "runbook", service: "api", covers: ["src/api/**"] }),
    doc("billing", { type: "runbook", service: "billing", covers: "src/billing/**" }),
    doc("notes", { type: "note" }),
    doc("mentions", { type: "doc", covers: 7 }),
  ];
  contents = [
    { id: "runbook", content: "# API\n\n1. Check.\n2. Roll back.\n3. Check the retry budget in src/api/errors.ts.\n" },
    { id: "billing", content: "# Billing\n" },
    { id: "notes", content: "Nothing here.\n" },
    { id: "mentions", content: "See README.md for the setup.\n" },
  ];
  reads = [];
  readsError = null;
  fake.calls.length = 0;
  queryDocuments.mockClear();
});

describe("a code change", () => {
  it("links documents by covers, naming the file and the step, and by a mention", async () => {
    const links = await linkEvent(pr, VAULT);
    expect(links).toEqual([
      { docId: "runbook", fields: { files: ["src/api/errors.ts"], file: "src/api/errors.ts", step: 3 }, reason: "covers", detail: "src/api/**" },
      { docId: "billing", fields: { files: ["src/billing/pay.ts"], file: "src/billing/pay.ts" }, reason: "covers", detail: "src/billing/**" },
      { docId: "mentions", fields: { files: ["README.md"], file: "README.md" }, reason: "mentions", detail: "README.md" },
    ]);
    expect(queryDocuments).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", vaultId: "v1", contains: {} }));
    expect(fake.calls.map((c) => c.table)).toEqual(["documents"]);
  });

  it("keeps the event's own fields, and a document with no text still links by covers", async () => {
    contents = [{ id: "runbook", content: null as unknown as string }];
    const links = await linkEvent({ ...pr, kind: "commit.pushed", fields: { ...pr.fields, severity: "x" } }, VAULT);
    expect(links.map((l) => [l.docId, l.reason, l.fields.file])).toEqual([
      ["runbook", "covers", "src/api/errors.ts"],
      ["billing", "covers", "src/billing/pay.ts"],
    ]);
    expect(links[0].fields.severity).toBe("x");
  });

  it("links nothing for a change with no files, or none named, without asking the database", async () => {
    expect(await linkEvent({ ...pr, fields: { files: [] } }, VAULT)).toEqual([]);
    expect(await linkEvent({ ...pr, fields: {} }, VAULT)).toEqual([]);
    expect(fake.calls).toEqual([]);
  });

  it("says when the documents' text can't be read, and reads no rows as no text", async () => {
    results.documents = { data: null, error: null };
    expect((await linkEvent(pr, VAULT)).map((l) => l.docId)).toEqual(["runbook", "billing"]);
    results.documents = { data: null, error: { message: "boom" } };
    await expect(linkEvent(pr, VAULT)).rejects.toThrow("Couldn't read the vault's documents: boom");
    results.documents = () => ({ data: contents, error: null });
  });
});

describe("an incident", () => {
  it("links the service's documents, and the documents an agent read while it was open", async () => {
    reads = [
      { doc_id: "notes", owner_id: "u1", client: "claude", provider: "claude_code" },
      { doc_id: "notes", owner_id: "u2", client: "codex", provider: null },
      { doc_id: "runbook", owner_id: "u2", client: null, provider: "cursor" },
      { doc_id: "elsewhere", owner_id: "u1", client: "claude", provider: null },
    ];
    const links = await linkEvent(triggered, VAULT);
    expect(links).toEqual([
      { docId: "runbook", fields: { service: "api", severity: "sev1", reader: "Sam's Cursor" }, reason: "service", detail: "api" },
      { docId: "notes", fields: { service: "api", severity: "sev1", reader: "Jessie's Claude" }, reason: "read_during", detail: "Jessie's Claude" },
    ]);
    // The read window: from the trigger until now.
    const q = fake.calls.find((c) => c.table === "user_analytics_events")!;
    const gte = q.ops.find((o) => o.op === "gte")!.args[1] as string;
    expect(gte).toBe(triggered.at);
    expect(q.ops.find((o) => o.op === "in")!.args).toEqual(["doc_id", ["runbook", "billing", "notes", "mentions"]]);
  });

  it("looks back over the time a resolved incident was open, a day when it isn't known", async () => {
    const resolved: IncomingEvent = { ...triggered, kind: "incident.resolved", at: "2026-11-30T02:52:00.000Z", fields: { service: "api", duration_s: 38 * 60 } };
    await linkEvent(resolved, VAULT);
    let q = fake.calls.find((c) => c.table === "user_analytics_events")!;
    expect(q.ops.find((o) => o.op === "gte")!.args[1]).toBe("2026-11-30T02:14:00.000Z");
    expect(q.ops.find((o) => o.op === "lte")!.args[1]).toBe(resolved.at);
    fake.calls.length = 0;
    await linkEvent({ ...resolved, fields: { service: "api" } }, VAULT);
    q = fake.calls.find((c) => c.table === "user_analytics_events")!;
    expect(q.ops.find((o) => o.op === "gte")!.args[1]).toBe("2026-11-29T02:52:00.000Z");
  });

  it("links by reads alone when the alert names no service, in chunks of documents", async () => {
    candidates = Array.from({ length: 250 }, (_, i) => doc(`d${i}`, {}));
    reads = [{ doc_id: "d249", owner_id: "u1", client: "claude", provider: "claude_code" }];
    const links = await linkEvent({ ...triggered, fields: {} }, VAULT);
    expect(links).toEqual([{ docId: "d249", fields: { reader: "Jessie's Claude" }, reason: "read_during", detail: "Jessie's Claude" }]);
    const chunks = fake.calls.filter((c) => c.table === "user_analytics_events");
    expect(chunks).toHaveLength(2);
    expect((chunks[1].ops.find((o) => o.op === "in")!.args[1] as string[]).length).toBe(50);
    expect(queryDocuments).not.toHaveBeenCalledWith(expect.objectContaining({ contains: { service: expect.anything() } }));
  });

  it("names a reader whose tool nobody recorded as an agent, and reads an empty log as nobody", async () => {
    reads = [{ doc_id: "notes", owner_id: "u2", client: null, provider: null }];
    expect((await linkEvent({ ...triggered, fields: { severity: "sev1" } }, VAULT)).map((l) => l.detail)).toEqual(["Sam's agent"]);
    results.user_analytics_events = { data: null, error: null };
    expect(await linkEvent({ ...triggered, fields: { severity: "sev1" } }, VAULT)).toEqual([]);
    results.user_analytics_events = (call) => ({ data: reads.filter((r) => askedIds(call).includes(r.doc_id)), error: readsError });
  });

  it("asks nothing about reads for a vault with no documents, and says when the log can't be read", async () => {
    candidates = [];
    expect(await linkEvent(triggered, VAULT)).toEqual([]);
    expect(fake.calls).toEqual([]);
    candidates = [doc("runbook", {})];
    readsError = { message: "nope" };
    await expect(linkEvent(triggered, VAULT)).rejects.toThrow("Couldn't read who opened the documents: nope");
  });
});
