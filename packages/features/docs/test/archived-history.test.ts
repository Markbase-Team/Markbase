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

const archive = new Map<number, { entry: VersionEntry; changes: number }>();
/** How many archive rows the reads gave back, to see what a request costs. */
let rowsRead = 0;
let confirmations: { id: string; doc_id: string; by: string; at: string; version: number }[] = [];
let crdtRow: { state: string; version: number } | null = null;

function opArgs(call: FakeCall, op: string): FakeCall["ops"][number]["args"] {
  return call.ops.find((o) => o.op === op)?.args ?? [];
}

const fake = fakeSupabase({
  doc_versions: (call): FakeResult => {
    const upsert = opArgs(call, "upsert")[0] as { idx: number; entry: VersionEntry; changes: number }[] | undefined;
    if (upsert) {
      for (const r of upsert) if (!archive.has(r.idx)) archive.set(r.idx, { entry: r.entry, changes: r.changes });
      return { data: null, error: null };
    }
    const from = opArgs(call, "gte")[1] as number;
    const below = opArgs(call, "lt")[1] as number;
    const rows = [...archive.entries()]
      .filter(([i]) => i >= from && i < below)
      .sort(([a], [b]) => a - b)
      .map(([idx, row]) => ({ idx, ...row }));
    rowsRead += rows.length;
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
  documents: (call): FakeResult => ({ data: opArgs(call, "select")[0] === "owner_id, shown_images, content" ? { ...ROW, shown_images: null } : [], error: null }),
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
vi.mock("../src/server/members", () => ({ getDocAccess: async () => null, teamDocs: async () => new Set() }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));
vi.mock("../src/server/confirmations", () => ({ listConfirmations: async () => confirmations }));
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
  rowsRead = 0;
  confirmations = [];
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

interface TimelineBody {
  events: { id: string; kind: string; fields: { version?: number } }[];
  older?: number;
  changes_since: number;
  changed_blocks: number[];
  changes: { mode: string; since: number | null; created: { actor: { name: string } } | null; units: { index: number; authors: { name: string }[] }[] };
}

describe("a document with no history yet through the API", () => {
  it("has an empty timeline, no revisions and no line history", async () => {
    crdtRow = null;
    const body = (await (await call(docTimelineEndpoint as Endpoint, "/timeline")).json()) as { events: unknown[]; changes: { mode: string; created: null } };
    expect(body.events).toEqual([]);
    expect(body.changes).toMatchObject({ mode: "none", created: null });
    const since = (await (await call(docTimelineEndpoint as Endpoint, "/timeline?since=0")).json()) as { changes: { mode: string } };
    expect(since.changes.mode).toBe("none");
    expect((await call(lineHistoryEndpoint as Endpoint, "/line-history?unit=0")).status).toBe(404);
    expect((await call(lineHistoryEndpoint as Endpoint, "/line-history?since=0&unit=0")).status).toBe(404);
  });
});

describe("a document with a long history through the API", () => {
  /** 450 versions, Ada's then Grace's, the last 50 not accepted. */
  function build(accept: boolean): Y.Doc {
    const doc = createDoc();
    // Left waiting, the edits are agents': a person's own are no revisions.
    const by = (author: string) => ({ author, ...(accept ? {} : { agents: ["claude"] }) });
    for (let v = 0; v < 400; v++) appendVersion(doc, textAt(v), by(v < 300 ? "Ada" : "Grace"));
    if (accept) acceptRevisions(doc, "all");
    for (let v = 400; v < 450; v++) appendVersion(doc, v === 449 ? textAt(v) + "\nAda's last line.\n" : textAt(v), by(v === 449 ? "Ada" : "Grace"));
    setMarkdown(doc, textAt(449) + "\nAda's last line.\n");
    return doc;
  }

  /** The long document saved: 400 archived. */
  async function longDoc(accept: boolean): Promise<string[]> {
    archive.clear();
    crdtRow = null;
    const doc = build(accept);
    const texts = versionContents(doc);
    await saveCrdtSnapshot("doc_1", snapshot(doc));
    expect(archivedCount(stored())).toBe(400);
    rowsRead = 0;
    return texts;
  }

  const versionsOf = (body: { events: TimelineBody["events"] }) => body.events.filter((e) => e.kind.startsWith("doc.")).map((e) => e.fields.version);

  it("lists the newest 200 versions, reading only their rows, and pages back to the first", async () => {
    await longDoc(true);
    const body = (await (await call(docTimelineEndpoint as Endpoint, "/timeline")).json()) as TimelineBody;
    expect(versionsOf(body)).toEqual(Array.from({ length: 200 }, (_, i) => 250 + i));
    expect(body.older).toBe(250);
    expect(body.changes.created?.actor.name).toBe("Ada");
    // Versions 240 to 399 from the archive: the keyframe before 249, to the CRDT's first.
    expect(rowsRead).toBe(160);

    rowsRead = 0;
    const page = (await (await call(docTimelineEndpoint as Endpoint, "/timeline?before=250")).json()) as TimelineBody;
    expect(versionsOf(page)).toEqual(Array.from({ length: 200 }, (_, i) => 50 + i));
    expect(page.older).toBe(50);
    expect(rowsRead).toBe(210);
    const first = (await (await call(docTimelineEndpoint as Endpoint, "/timeline?before=50")).json()) as TimelineBody;
    expect(first.events[0].kind).toBe("doc.created");
    expect(versionsOf(first)).toEqual(Array.from({ length: 50 }, (_, i) => i));
    expect(first.older).toBeUndefined();
    expect(((await (await call(docTimelineEndpoint as Endpoint, "/timeline?before=0")).json()) as TimelineBody).events).toEqual([]);
    expect((await call(docTimelineEndpoint as Endpoint, "/timeline?before=x")).status).toBe(400);
  });

  it("counts the changes since a check older than the versions it lists", async () => {
    const texts = await longDoc(true);
    confirmations = [{ id: "c1", doc_id: "doc_1", by: "human:owner_1", at: new Date(0).toISOString(), version: 10 }];
    const body = (await (await call(docTimelineEndpoint as Endpoint, "/timeline")).json()) as TimelineBody;
    // Every version after 10 changed the text.
    expect(body.changes_since).toBe(439);
    expect(body.changed_blocks.length).toBeGreaterThan(0);
    // The text the check saw, read from its keyframe.
    const since = (await (await call(docTimelineEndpoint as Endpoint, "/timeline?since=check")).json()) as TimelineBody;
    expect(since.changes.since).toBe(10);
    expect(since.changes.mode).not.toBe("none");
    expect(texts[10]).toContain("version 10.");
  });

  it("counts the changes since a check among the versions it lists by time", async () => {
    await longDoc(true);
    confirmations = [{ id: "c1", doc_id: "doc_1", by: "human:owner_1", at: new Date(Date.now() + 60_000).toISOString(), version: 440 }];
    const body = (await (await call(docTimelineEndpoint as Endpoint, "/timeline")).json()) as TimelineBody;
    expect(body.changes_since).toBe(0);
  });

  it("names nobody for changes before the versions it reads, from an old baseline", async () => {
    await longDoc(true);
    const body = (await (await call(docTimelineEndpoint as Endpoint, "/timeline?since=5")).json()) as TimelineBody;
    expect(body.changes.since).toBe(5);
    expect(body.changes.created?.actor.name).toBe("Ada");
    const authors = new Set(body.changes.units.flatMap((u) => u.authors.map((a) => a.name)));
    expect(authors.has("Someone")).toBe(true);

    const line = await call(lineHistoryEndpoint as Endpoint, `/line-history?since=5&unit=${body.changes.units[0].index}`);
    expect(line.status).toBe(200);
    // A version past the end: nothing to count from.
    const past = (await (await call(docTimelineEndpoint as Endpoint, "/timeline?since=9999")).json()) as TimelineBody;
    expect(past.changes.mode).toBe("none");
  });

  it("works out pending revisions from a review older than what the CRDT holds", async () => {
    await longDoc(false);
    const body = (await (await call(docTimelineEndpoint as Endpoint, "/timeline")).json()) as TimelineBody;
    expect(body.changes.since).toBe(0);
    expect(body.changes.units.length).toBeGreaterThan(0);
    const line = await call(lineHistoryEndpoint as Endpoint, `/line-history?unit=${body.changes.units[0].index}`);
    expect(line.status).toBe(200);
    expect((await call(lineHistoryEndpoint as Endpoint, "/line-history?unit=9999")).status).toBe(404);
  });

  it("credits lines and reads an old version with no whole-archive read", async () => {
    const texts = await longDoc(true);
    const analytics = (await (await call(analyticsEndpoint as Endpoint, "/analytics")).json()) as { credit: { shares: { text: string; lines: number }[] } };
    const whole = lineCredit(build(true));
    expect(analytics.credit.shares.map((s) => [s.text, s.lines])).toEqual(whole.shares.map((s) => [s.writer.person, s.lines]));
    expect(analytics.credit.shares.map((s) => s.text).sort()).toEqual(["Ada", "Grace"]);
    expect(rowsRead).toBe(0);
    const res = await call(docAtEndpoint, "?version=57");
    expect(res.status).toBe(200);
    expect(rowsRead).toBe(18);
    expect(texts[57]).toContain("version 57.");
  });
});
