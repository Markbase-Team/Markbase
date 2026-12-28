import { describe, it, expect, vi, beforeEach } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { checkpoint, createDoc, getMarkdown, noteTypist, readReview, setMarkdown } from "@markbase/shared/docs";
import type { Doc as YDoc } from "yjs";

// Track changes over the API: docs_readDoc lists the revisions, and
// docs_acceptRevisions, docs_rejectRevisions and docs_setTracking act on them,
// for a person and an agent alike. The CRDT seam is one in-memory Y.Doc that
// records a version when the text changes, as the real one does.

const ROW = { id: "doc_1", title: "Runbook", owner_id: "owner_1", tab_group_id: "doc_1", version: 1, content: "", vault_id: "vault_1" };

const NEWER = { ...ROW, id: "doc_2", tab_group_id: "doc_2", title: "Runbook 2027" };

let doc: YDoc;
/** What a member who is not the owner may do: null, nothing. */
let memberCapability: string | null = null;
/** Make the next write fail the way the store can. */
let failWrite = false;

vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => (id === "doc_1" ? ROW : id === "doc_2" ? NEWER : null),
  listTabs: async () => [{ id: "doc_1", title: "Runbook", position: 0 }],
}));
vi.mock("../src/server/doc-crdt", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/server/doc-crdt")>();
  return {
    ...real,
    readDocCrdt: async (_id: string, _seed: string, fn: (d: YDoc) => unknown) => fn(doc),
    readDocWithArchive: async (_id: string, _seed: string, fn: (d: YDoc, a: []) => unknown) => fn(doc, []),
    editDocCrdt: async (_id: string, _seed: string, by: { actor: Parameters<typeof real.versionCredit>[0] }, fn: (d: YDoc) => unknown) => {
      if (failWrite) throw new Error("store unreachable");
      const before = getMarkdown(doc);
      const result = fn(doc);
      if (getMarkdown(doc) !== before) checkpoint(doc, real.versionCredit(by.actor));
      return { result, changed: true };
    },
  };
});
vi.mock("../src/server/members", () => ({ getDocAccess: async () => (memberCapability ? { capability: memberCapability, team: false } : null), teamDocs: async () => new Set(), setMemberPath: async () => true, removeMember: async () => true }));
const replacementOf = vi.fn(async (_id: string): Promise<object | null> => null);
vi.mock("../src/server/conflicts", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/server/conflicts")>()), replacementOf: (id: string) => replacementOf(id) }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => viewerName }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const { readDocEndpoint } = await import("../src/handlers/documents");
const { acceptRevisionsEndpoint, rejectRevisionsEndpoint, trackingEndpoint } = await import("../src/handlers/revisions");

/** The name of whoever calls. */
let viewerName = "Jessie";
const PERSON: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
const AGENT: Caller = { via: "api_key", ownerId: "owner_1", key: { id: "key_1", provider: "claude_desktop", capability: null } };
const MEMBER: Caller = { via: "session", ownerId: "user_9", email: "m@example.com" };

type Endpoint = typeof readDocEndpoint;

function call(endpoint: Endpoint, caller: Caller, body?: string, query = "", extra: Record<string, string> = {}): Promise<Response> {
  const method = endpoint === trackingEndpoint ? "PUT" : body === undefined ? "GET" : "POST";
  const req = new Request(`https://markbase.so/api/v1/docs/doc_1${query}`, {
    method,
    headers: { [CALLER_HEADER]: serializeCaller(caller), "content-type": "application/json", ...extra },
    ...(body === undefined ? {} : { body }),
  });
  return endpoint.handle(req, { id: "doc_1" });
}

const read = async (caller: Caller = PERSON, query = "") => (await call(readDocEndpoint, caller, undefined, query)).json();
const review = (endpoint: Endpoint, caller: Caller, body: object) => call(endpoint, caller, JSON.stringify(body));

const TEXT = "# Runbook\n\nRestart the worker.\n\nCheck the queue.\n";

beforeEach(() => {
  memberCapability = null;
  failWrite = false;
  viewerName = "Jessie";
  doc = createDoc(TEXT);
  checkpoint(doc, { author: "Jessie" });
  // Jessie's Claude rewords a line; Sam adds one.
  setMarkdown(doc, TEXT.replace("Restart the worker.", "Restart the worker now."));
  checkpoint(doc, { author: "Jessie", agents: ["claude"] });
  setMarkdown(doc, getMarkdown(doc) + "\nPage the on-call.\n");
  checkpoint(doc, { author: "Sam" });
});

describe("docs_readDoc", () => {
  it("gives the revisions beside the clean text, to an agent and a person", async () => {
    const extras: Record<string, string>[] = [{ "X-MCP-Request": "1" }, {}];
    for (const extra of extras) {
      const body = await (await call(readDocEndpoint, AGENT, undefined, "", extra)).json();
      expect(body.doc.content).toBe(getMarkdown(doc));
      expect(body.tracking).toBe(true);
      expect(body.revisions_base).toMatch(/^[0-9a-f]{8}$/);
      expect(body.revisions.map((r: { id: string; kind: string; was: string | null; now: string; by: { name: string }[] }) => [r.id, r.kind, r.was, r.now, r.by.map((b) => b.name)])).toEqual([
        ["u1", "changed", "Restart the worker.", "Restart the worker now.", ["Jessie's Claude"]],
        ["u3", "added", null, "Page the on-call.", ["Sam"]],
      ]);
    }
  });

  it("gives a viewer the text alone, and the editor's quick read no revisions", async () => {
    memberCapability = "viewer";
    const viewer = await read(MEMBER);
    expect(viewer.doc.content).toBe(getMarkdown(doc));
    expect(viewer).not.toHaveProperty("revisions");
    const quick = await read(PERSON, "?derive=0");
    expect(quick).not.toHaveProperty("revisions");
  });
});

describe("docs_acceptRevisions and docs_rejectRevisions", () => {
  it("accept one: the text stays, the mark goes, for a person", async () => {
    const { revisions_base: base } = await read();
    const before = getMarkdown(doc);
    const res = await review(acceptRevisionsEndpoint, PERSON, { ids: ["u1"], base });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.revisions.map((r: { id: string }) => r.id)).toEqual(["u3"]);
    expect(body.tracking).toBe(true);
    expect(getMarkdown(doc)).toBe(before);
  });

  it("reject one: the accepted text goes back, as an edit credited to the agent that rejected it", async () => {
    const { revisions_base: base } = await read(AGENT);
    const res = await review(rejectRevisionsEndpoint, AGENT, { ids: ["u3"], base });
    expect(res.status).toBe(200);
    expect(getMarkdown(doc)).toBe(TEXT.replace("Restart the worker.", "Restart the worker now."));
    expect((await res.json()).revisions.map((r: { id: string }) => r.id)).toEqual(["u1"]);
  });

  it("accepts or rejects all at once", async () => {
    let { revisions_base: base } = await read();
    expect((await (await review(rejectRevisionsEndpoint, PERSON, { all: true, base })).json()).revisions).toEqual([]);
    expect(getMarkdown(doc)).toBe(TEXT);
    setMarkdown(doc, TEXT + "\nMore.\n");
    checkpoint(doc, { author: "Sam" });
    ({ revisions_base: base } = await read());
    expect((await (await review(acceptRevisionsEndpoint, PERSON, { all: true, base })).json()).revisions).toEqual([]);
    expect(readReview(doc)?.accepted).toBe(TEXT + "\nMore.\n");
  });

  it("refuses a stale base with the revisions as they are now", async () => {
    const res = await review(acceptRevisionsEndpoint, PERSON, { ids: ["u1"], base: "00000000" });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/changed since/);
    expect(body.revisions).toHaveLength(2);
    expect(body.base).toMatch(/^[0-9a-f]{8}$/);
  });

  it("refuses an id that names no revision, a vague ask and bad JSON", async () => {
    const { revisions_base: base } = await read();
    expect((await review(rejectRevisionsEndpoint, PERSON, { ids: ["u0"], base })).status).toBe(422);
    expect((await review(acceptRevisionsEndpoint, PERSON, { ids: [], base })).status).toBe(400);
    expect((await review(acceptRevisionsEndpoint, PERSON, { ids: [3], base })).status).toBe(400);
    expect((await review(acceptRevisionsEndpoint, PERSON, { all: true })).status).toBe(400);
    expect((await call(acceptRevisionsEndpoint, PERSON, "{")).status).toBe(400);
  });

  it("is an editor's to do: a viewer is refused", async () => {
    memberCapability = "viewer";
    const { revisions_base: base } = await read();
    expect((await review(acceptRevisionsEndpoint, MEMBER, { all: true, base })).status).toBe(403);
    memberCapability = "editor";
    expect((await review(acceptRevisionsEndpoint, MEMBER, { all: true, base })).status).toBe(200);
  });

  it("answers a failure it did not plan for with the shared sentence", async () => {
    const { revisions_base: base } = await read();
    failWrite = true;
    for (const endpoint of [rejectRevisionsEndpoint, acceptRevisionsEndpoint]) {
      const res = await review(endpoint, PERSON, { all: true, base });
      expect(res.status).toBe(500);
      expect(JSON.stringify(await res.json())).not.toContain("store unreachable");
    }
  });
});

describe("what a person typed", () => {
  const ids = async (caller: Caller) => (await read(caller)).revisions.map((r: { id: string }) => r.id);

  it("waits for everybody but them and their agent", async () => {
    memberCapability = "editor";
    for (const recorded of [false, true]) {
      setMarkdown(doc, getMarkdown(doc).replace("Check the queue.", "Check the queue, typed by Jessie."));
      noteTypist(doc, "Jessie");
      if (recorded) checkpoint(doc, { author: "Jessie" });
      expect(await ids(PERSON)).toEqual(["u1", "u3"]);
      expect(await ids(AGENT)).toEqual(["u1", "u3"]);
      viewerName = "Sam";
      expect(await ids(MEMBER)).toEqual(["u1", "u2"]);
      viewerName = "Jessie";
    }
  });

  it("is kept by Reject all, and settled for them when somebody else accepts it", async () => {
    setMarkdown(doc, getMarkdown(doc) + "\nMy own line.\n");
    checkpoint(doc, { author: "Jessie" });
    let { revisions_base: base } = await read();
    expect((await review(rejectRevisionsEndpoint, PERSON, { all: true, base })).status).toBe(200);
    expect(getMarkdown(doc)).toBe(TEXT + "\nMy own line.\n");
    memberCapability = "editor";
    viewerName = "Ana";
    ({ revisions_base: base } = await read(MEMBER));
    expect(await ids(MEMBER)).toEqual(["u3"]);
    expect((await review(acceptRevisionsEndpoint, MEMBER, { ids: ["u3"], base })).status).toBe(200);
    expect(await ids(MEMBER)).toEqual([]);
  });
});

describe("docs_setTracking", () => {
  it("turns tracking off and on; off, an edit is no revision and the pending ones stay", async () => {
    const off = await call(trackingEndpoint, AGENT, JSON.stringify({ on: false }));
    expect(off.status).toBe(200);
    expect((await off.json()).tracking).toBe(false);
    setMarkdown(doc, getMarkdown(doc).replace("# Runbook", "# Runbook v2"));
    checkpoint(doc, { author: "Sam" });
    expect((await read()).revisions.map((r: { id: string }) => r.id)).toEqual(["u1", "u3"]);
    expect((await (await call(trackingEndpoint, PERSON, JSON.stringify({ on: true }))).json()).tracking).toBe(true);
  });

  it("asks for on as a boolean, and answers a failure", async () => {
    expect((await call(trackingEndpoint, PERSON, JSON.stringify({ on: "yes" }))).status).toBe(400);
    expect((await call(trackingEndpoint, PERSON, "{")).status).toBe(400);
    failWrite = true;
    expect((await call(trackingEndpoint, PERSON, JSON.stringify({ on: false }))).status).toBe(500);
  });
});

describe("an agent reading text nobody has confirmed", () => {
  beforeEach(() => {
    doc = createDoc(TEXT);
    checkpoint(doc, { author: "Jessie" });
  });

  const change = () => {
    setMarkdown(doc, TEXT.replace("Check the queue.", "Check the queue twice."));
    checkpoint(doc, { author: "Jessie", agents: ["codex"] });
  };

  it("is told to ask the person, before anything else in the answer", async () => {
    change();
    const body = await (await call(readDocEndpoint, AGENT, undefined, "", { "X-MCP-Request": "1" })).json();
    expect(Object.keys(body)[0]).toBe("unconfirmed");
    expect(body.unconfirmed.note).toMatch(/1 change in this document yet: see revisions.*ask them.*docs_acceptRevisions/);
    expect(body.unconfirmed).not.toHaveProperty("passages");
    expect(body.revisions).toHaveLength(1);
  });

  it("is told the same over the plain API, and a person's app is not", async () => {
    change();
    expect((await read(AGENT)).unconfirmed.note).toMatch(/1 change/);
    expect(await read(PERSON)).not.toHaveProperty("unconfirmed");
  });

  it("is told which passages when it may only view, and not what they said before", async () => {
    change();
    const viewer: Caller = { via: "api_key", ownerId: "owner_1", key: { id: "key_1", provider: "claude_desktop", capability: "viewer" } };
    const body = await read(viewer);
    expect(body.capability).toBe("viewer");
    expect(body.unconfirmed.passages).toEqual(["Check the queue twice."]);
    expect(body.unconfirmed.note).not.toContain("docs_acceptRevisions");
    expect(body).not.toHaveProperty("revisions");
  });

  it("is told nothing when everything is accepted, or when all a viewer could be told is what was removed", async () => {
    expect(await read(AGENT)).not.toHaveProperty("unconfirmed");
    setMarkdown(doc, "# Runbook\n\nRestart the worker.\n");
    checkpoint(doc, { author: "Jessie", agents: ["codex"] });
    expect((await read(AGENT)).unconfirmed.note).toMatch(/1 change/);
    memberCapability = "viewer";
    expect(await read({ ...AGENT, ownerId: "user_9" })).not.toHaveProperty("unconfirmed");
  });

  it("is told when all of the document was replaced, and by which one, if it can open that", async () => {
    const mark = { reason: "Moved to the new queue.", other: { docId: "doc_2" } };
    replacementOf.mockResolvedValue(mark);
    try {
      expect((await read(AGENT)).out_of_date).toEqual({ note: expect.stringContaining("out of date"), reason: mark.reason, replaced_by: { id: "doc_2", title: "Runbook 2027", url: expect.stringContaining("/dashboard/documents/doc_2") } });
      expect(await read(PERSON)).not.toHaveProperty("out_of_date");
      replacementOf.mockResolvedValue({ ...mark, other: { docId: "gone" } });
      expect(await read(AGENT)).not.toHaveProperty("out_of_date");
      // The document can be read when nobody can say.
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      replacementOf.mockRejectedValue(new Error("x"));
      expect((await read(AGENT)).doc.id).toBe("doc_1");
      log.mockRestore();
    } finally {
      replacementOf.mockReset().mockResolvedValue(null);
    }
  });

  it("counts several", async () => {
    setMarkdown(doc, "# Runbook\n\nRestart the worker now.\n\nCheck the queue twice.\n");
    checkpoint(doc, { author: "Jessie", agents: ["codex"] });
    expect((await read(AGENT)).unconfirmed.note).toMatch(/2 changes/);
  });
});
