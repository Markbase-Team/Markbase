import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import {
  acceptRevisions,
  appendVersion,
  archivedCount,
  createDoc,
  getMarkdown,
  lineCredit,
  pinnedText,
  pinnedVersion,
  restore,
  setMarkdown,
  snapshot,
  versionContents,
  type VersionEntry,
} from "@markbase/shared/docs";
import { base64ToBytes } from "@markbase/shared/docs/crdt-supabase";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";

// A document whose oldest versions the server archived, read through the API
// the way the timeline, the version preview, restore, analytics and publish
// read it: every old version is still there, at the same index. The store is
// the real one over a fake database: docs.doc_crdt one row, docs.doc_versions
// a map.

const ROW: { id: string; title: string; owner_id: string; tab_group_id: string; version: number; content: string | null; vault_id: string; public_slug: null } = {
  id: "doc_1",
  title: "Runbook",
  owner_id: "owner_1",
  tab_group_id: "doc_1",
  version: 1,
  content: "",
  vault_id: "vault_1",
  public_slug: null,
};

const archive = new Map<number, VersionEntry>();
let crdtRow: { state: string; version: number } | null = null;

function opArgs(call: FakeCall, op: string): FakeCall["ops"][number]["args"] {
  return call.ops.find((o) => o.op === op)?.args ?? [];
}

const fake = fakeSupabase({
  doc_versions: (call): FakeResult => {
    const upsert = opArgs(call, "upsert")[0] as { idx: number; entry: VersionEntry }[] | undefined;
    if (upsert) {
      for (const r of upsert) if (!archive.has(r.idx)) archive.set(r.idx, r.entry);
      return { data: null, error: null };
    }
    const from = opArgs(call, "gte")[1] as number;
    const below = opArgs(call, "lt")[1] as number;
    const rows = [...archive.entries()]
      .filter(([i]) => i >= from && i < below)
      .sort(([a], [b]) => a - b)
      .map(([idx, entry]) => ({ idx, entry }));
    return { data: rows, error: null };
  },
  doc_crdt: (call): FakeResult => {
    const write = (opArgs(call, "update")[0] ?? opArgs(call, "insert")[0]) as { state: string; version: number } | undefined;
    if (write) {
      crdtRow = { state: write.state, version: write.version };
      return { data: [{ version: write.version }], error: null };
    }
    return { data: crdtRow ? [crdtRow] : [], error: null };
  },
  documents: { data: [], error: null },
  document_properties: { data: [], error: null },
});

vi.mock("@markbase/server/supabase", () => ({ supabase: fake.supabase }));
vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => (id === "doc_1" ? ROW : null),
  mirrorDocContent: async () => {},
}));
vi.mock("../src/server/crdt-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/crdt-store")>()),
  broadcastCrdt: async () => {},
}));
vi.mock("../src/server/members", () => ({ getMemberCapability: async () => null }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));
vi.mock("../src/server/confirmations", () => ({ listConfirmations: async () => [] }));
vi.mock("../src/server/doc-events", () => ({ listDocEvents: async () => [] }));
vi.mock("../src/server/webhooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/webhooks")>()),
  githubRepositoryOf: async () => null,
}));
vi.mock("../src/server/doc-reads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-reads")>()),
  recordedDocReads: async () => [],
}));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const { docAtEndpoint, docDiffEndpoint, analyticsEndpoint } = await import("../src/handlers/history");
const { restoreDocEndpoint } = await import("../src/handlers/editing");
const { docTimelineEndpoint, lineHistoryEndpoint } = await import("../src/handlers/status");
const { publishDocument, publishVersions } = await import("../src/server/publish");
const { saveCrdtSnapshot } = await import("../src/server/crdt-store");

const OWNER: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
type Endpoint = typeof docAtEndpoint;

function call(endpoint: Endpoint, query = "", body?: object): Promise<Response> {
  const req = new Request(`https://markbase.so/api/v1/docs/doc_1${query}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { [CALLER_HEADER]: serializeCaller(OWNER), "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return endpoint.handle(req, { id: "doc_1" });
}

function textAt(v: number): string {
  return Array.from({ length: 30 }, (_, p) => `Paragraph ${p} reads as it did at version ${p === v % 30 ? v : 0}.`).join("\n\n") + "\n";
}

/** The stored document, as the server holds it now. */
function stored(): Y.Doc {
  return restore(base64ToBytes(crdtRow!.state));
}

let all: string[];

beforeEach(async () => {
  archive.clear();
  crdtRow = null;
  const doc = createDoc();
  for (let v = 0; v < 130; v++) appendVersion(doc, textAt(v), { author: v < 60 ? "Ada" : "Grace" });
  acceptRevisions(doc, "all");
  setMarkdown(doc, textAt(129));
  all = versionContents(doc);
  await saveCrdtSnapshot("doc_1", snapshot(doc));
  expect(archivedCount(stored())).toBe(80);
});

describe("an archived version through the API", () => {
  it("reads as it was, from the archive", async () => {
    const res = await call(docAtEndpoint, "?version=3");
    expect(res.status).toBe(200);
    const { doc_json } = (await res.json()) as { doc_json: { content: { content?: { text: string }[] }[] } };
    expect(doc_json.content[3].content?.[0].text).toBe("Paragraph 3 reads as it did at version 3.");
  });

  it("diffs against another, archived or not", async () => {
    const res = await call(docDiffEndpoint, "?from=2&to=100");
    const { segments } = (await res.json()) as { segments: { value: string; added: boolean; removed: boolean }[] };
    const removed = segments.filter((s) => s.removed).map((s) => s.value).join("");
    const added = segments.filter((s) => s.added).map((s) => s.value).join("");
    expect(removed).toContain("2");
    expect(added).toContain("100");
  });

  it("is a 404 past the end, as before", async () => {
    const res = await call(docAtEndpoint, "?version=500");
    expect(res.status).toBe(404);
  });

  it("restores as a new version", async () => {
    const res = await call(restoreDocEndpoint as Endpoint, "/restore", { version: 3 });
    expect(res.status).toBe(200);
    expect(getMarkdown(stored())).toBe(all[3]);
  });

  it("is on the timeline at its own index, with the rest of the history", async () => {
    const res = await call(docTimelineEndpoint as Endpoint, "/timeline");
    const body = (await res.json()) as { events: { kind: string; fields: { version?: number } }[] };
    const versions = body.events.filter((e) => e.kind.startsWith("doc.")).map((e) => e.fields.version);
    // The archived ones (below 80) and the CRDT's own, by their own index.
    expect(versions[0]).toBe(0);
    expect(versions).toContain(3);
    expect(versions.at(-1)).toBe(129);
  });

  it("is counted from in a line's history", async () => {
    const res = await call(lineHistoryEndpoint as Endpoint, "/line-history?since=2&unit=2");
    expect(res.status).toBe(200);
  });

  it("still credits its lines", async () => {
    const res = await call(analyticsEndpoint as Endpoint, "/analytics");
    const body = (await res.json()) as { credit: { lines: number } };
    const before = createDoc();
    for (let v = 0; v < 130; v++) appendVersion(before, textAt(v), { author: v < 60 ? "Ada" : "Grace" });
    setMarkdown(before, textAt(129));
    expect(body.credit.lines).toBe(lineCredit(before).lines);
  });

  it("is pinned with its text when published, so the public page needs no archive", async () => {
    const { version } = await publishDocument("doc_1", { kind: "user", userId: "owner_1", name: "Jessie" }, 3);
    expect(version).toBe(3);
    const doc = stored();
    expect(pinnedVersion(doc)).toBe(3);
    expect(pinnedText(doc)).toBe(all[3]);
  });

  it("is pinned the same for a row with no text copy yet", async () => {
    ROW.content = null;
    try {
      await publishDocument("doc_1", { kind: "user", userId: "owner_1", name: "Jessie" }, 3);
    } finally {
      ROW.content = "";
    }
    expect(pinnedText(stored())).toBe(all[3]);
  });

  it("is not offered in the publish dialog; a recent one is, pinned by index", async () => {
    const { versions } = await publishVersions("doc_1", "");
    expect(versions[0].index).toBe(80);
    await publishDocument("doc_1", { kind: "user", userId: "owner_1", name: "Jessie" }, 120);
    expect(pinnedText(stored())).toBeNull();
  });
});
