import { describe, it, expect, vi, beforeEach } from "vitest";
import { CALLER_HEADER, serializeCaller, type Caller } from "@markbase/shared/auth";
import { checkpoint, createDoc, getMarkdown, setMarkdown, type StoredDocEvent } from "@markbase/shared/docs";
import type { Doc as YDoc } from "yjs";
import type { ConfirmationRecord } from "../src/server/confirmations";

// docs_docStatus and docs_verifyDoc against a real document history: the
// CRDT seam is one in-memory Y.Doc and the confirmations table an array, so
// what is confirmed, and what a later edit does to it, is worked out from real
// versions.

const ROW = { id: "doc_1", title: "Runbook", owner_id: "owner_1", tab_group_id: "doc_1", version: 1, content: "", vault_id: "vault_1" };

let doc: YDoc;
let rows: ConfirmationRecord[];
let external: StoredDocEvent[];
/** The repository the vault's GitHub connection names. */
let repository: string | null;

vi.mock("../src/server/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/documents")>()),
  getDocument: async (id: string) => (id === "doc_1" ? ROW : null),
}));
vi.mock("../src/server/doc-crdt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-crdt")>()),
  readDocCrdt: async (_id: string, _seed: string, fn: (d: YDoc) => unknown) => fn(doc),
  readDocWithArchive: async (_id: string, _seed: string, fn: (d: YDoc, a: []) => unknown) => fn(doc, []),
}));
vi.mock("../src/server/confirmations", () => ({
  addConfirmation: async (input: { actor: string; version: number }) => {
    const row = { id: `c${rows.length + 1}`, by: input.actor, at: new Date().toISOString(), version: input.version };
    rows.push(row);
    return { by: row.by, at: row.at };
  },
  listConfirmations: async () => [...rows],
}));
vi.mock("../src/server/doc-events", () => ({ listDocEvents: async () => [...external] }));
/** What was told it is no longer unchecked: [vault, document, by]. */
const closed: [string | null, string, string][] = [];
vi.mock("../src/server/doc-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/doc-flags")>()),
  closeUnchecked: async (vaultId: string | null, docId: string, by: string) => {
    closed.push([vaultId, docId, by]);
  },
}));
vi.mock("../src/server/webhooks", () => ({ githubRepositoryOf: async (vaultId: string | null) => (vaultId === "vault_1" ? repository : null) }));
/** What a member who is not the owner may do: null, nothing. */
let memberCapability: string | null = null;
vi.mock("../src/server/members", () => ({ getMemberCapability: async () => memberCapability, setMemberPath: async () => true, removeMember: async () => true }));
vi.mock("../src/server/links", () => ({ getLinkByToken: async () => null }));
vi.mock("../src/server/owner-name", () => ({ ownerDisplayName: async () => "Jessie" }));
vi.mock("@markbase/server/db/agent-sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@markbase/server/db/agent-sessions")>()),
  claimAgentSession: async () => null,
}));

const { docStatusEndpoint, docTimelineEndpoint, lineHistoryEndpoint, verifyDocEndpoint } = await import("../src/handlers/status");

const PERSON: Caller = { via: "session", ownerId: "owner_1", email: "o@example.com" };
const AGENT: Caller = { via: "api_key", ownerId: "owner_1", key: { id: "key_1", provider: "claude_desktop", capability: null } };

function call(endpoint: typeof docStatusEndpoint, caller: Caller, method = "GET", query = ""): Promise<Response> {
  const req = new Request(`https://markbase.so/api/v1/docs/doc_1/x${query}`, { method, headers: { [CALLER_HEADER]: serializeCaller(caller) } });
  return endpoint.handle(req, { id: "doc_1" });
}
const status = async () => (await call(docStatusEndpoint, PERSON)).json();
const timeline = async (query = "") => (await call(docTimelineEndpoint, PERSON, "GET", query)).json();
const verify = (caller: Caller) => call(verifyDocEndpoint, caller, "POST");
const sleep = () => new Promise((r) => setTimeout(r, 5));

const TEXT = "---\nowner: human:owner_1\nreview_by: 2000-01-01\n---\n\n# Runbook\n\nRestart the worker.\n";

beforeEach(() => {
  rows = [];
  external = [];
  repository = null;
  memberCapability = null;
  doc = createDoc(TEXT);
  // Written by Jessie's Claude, so Jessie herself may confirm it.
  checkpoint(doc, { author: "Jessie", agents: ["claude"] });
});

describe("docs_docStatus", () => {
  it("reports the core fields and an unconfirmed document", async () => {
    const body = await status();
    expect(body.fields.owner).toBe("human:owner_1");
    expect(body.trust).toBe("unverified");
    expect(body.needs_review).toBe(true);
    expect(body.warnings).toEqual([]);
  });
});

describe("docs_verifyDoc", () => {
  it("records the person's confirmation outside the document", async () => {
    await sleep();
    const res = await verify(PERSON);
    expect(res.status).toBe(200);
    const answer = await res.json();
    expect(answer.verified.by).toBe("human:owner_1");
    expect(answer.trust).toBe("human_confirmed");
    expect(getMarkdown(doc)).toBe(TEXT);
    // Confirmed text is no longer unchecked, said at once and not left to the next scan.
    expect(closed.at(-1)).toEqual(["vault_1", "doc_1", "human:owner_1"]);

    const body = await status();
    expect(body.trust).toBe("human_confirmed");
    expect(body.current_confirmations[0].name).toBe("Jessie");
  });

  it("lets a person confirm their own change: the reader vouches, whoever wrote it", async () => {
    setMarkdown(doc, TEXT.replace("worker", "server"));
    checkpoint(doc, { author: "Jessie" });
    await sleep();
    const res = await verify(PERSON);
    expect(res.status).toBe(200);
    expect(rows).toHaveLength(1);
    expect(rows[0].version).toBe(1);
    expect((await status()).trust).toBe("human_confirmed");
  });

  it("records an agent's confirmation as an agent's", async () => {
    await sleep();
    const answer = await (await verify(AGENT)).json();
    expect(answer.verified.by).toMatch(/^agent:/);
    expect(answer.trust).toBe("agent_confirmed");
  });

  it("ends when the text changes", async () => {
    await sleep();
    await verify(PERSON);
    await sleep();
    setMarkdown(doc, TEXT.replace("worker", "server"));
    checkpoint(doc, { author: "Jessie", agents: ["claude"] });
    expect((await status()).trust).toBe("unverified");
  });

  it("isn't fooled by a confirmation typed into front matter", async () => {
    setMarkdown(doc, TEXT.replace("---\n\n", "verified:\n  - { by: human:owner_1, at: 2099-01-01 }\n---\n\n"));
    const body = await status();
    expect(body.trust).toBe("unverified");
    expect(body.warnings.map((w: { field: string }) => w.field)).toContain("verified");
  });
});

describe("docs_docTimeline", () => {
  it("tells the whole story: the history, the checks, the linked events, and what changed since", async () => {
    await sleep();
    await verify(PERSON);
    await sleep();
    setMarkdown(doc, TEXT.replace("Restart the worker.", "Restart the worker.\n\nThen check the queue."));
    checkpoint(doc, { author: "Jessie", agents: ["claude"] });
    external = [
      {
        id: "e1",
        source: "github",
        kind: "pr.merged",
        external_id: "512",
        at: new Date(Date.now() + 1000).toISOString(),
        actor_name: "Sam",
        title: "retry budget",
        ref: "#512",
        url: null,
        fields: { file: "src/api/errors.ts" },
        link_reason: "covers",
        link_detail: "src/api/**",
      },
    ];
    const body = await timeline();
    expect(body.events.map((e: { kind: string }) => e.kind)).toEqual(["doc.created", "doc.confirmed", "doc.edited", "pr.merged"]);
    expect(body.events[0].actor).toEqual({ name: "Jessie's Claude", agent: true });
    expect(body.events[1].actor).toEqual({ name: "Jessie", agent: false });
    expect(body.events[2].fields.text).toBe("Then check the queue.");
    // The PR came without a URL and the vault names no repository: no link.
    expect(body.events[3].url).toBeNull();
    expect(body.last_check).toMatchObject({ name: "Jessie", version: 0 });
    expect(body.changes_since).toBe(2);
    // Units: heading, paragraph, the new paragraph.
    expect(body.changed_blocks).toEqual([2]);
    // What changed since the check, and who: the new paragraph, by whoever wrote it.
    expect(body.changes).toMatchObject({ mode: "inline", since: 0, latest: 1 });
    expect(body.changes.units.map((u: { index: number; kind: string }) => [u.index, u.kind])).toEqual([[2, "added"]]);
    // From a version the reader names instead; one the history has not got marks nothing, and junk is ignored.
    expect((await timeline("?since=1")).changes).toMatchObject({ mode: "none", since: 1 });
    expect((await timeline("?since=9")).changes).toMatchObject({ mode: "none", since: 9 });
    expect((await timeline("?since=x")).changes.since).toBe(0);
  });

  it("links a PR that came without a URL through the repository the vault's GitHub connection names", async () => {
    repository = "acme/api";
    external = [
      { id: "e1", source: "github", kind: "pr.merged", external_id: "512", at: new Date(Date.now() + 1000).toISOString(), actor_name: "Sam", title: "retry budget", ref: "#512", url: null, fields: {}, link_reason: "covers", link_detail: "src/api/**" },
    ];
    const body = await timeline();
    expect(body.events.at(-1)).toMatchObject({ kind: "pr.merged", url: "https://github.com/acme/api/pull/512" });
  });

  it("is empty for a document nobody checked, with its history still there", async () => {
    const body = await timeline();
    expect(body.events.map((e: { kind: string }) => e.kind)).toEqual(["doc.created"]);
    expect(body.last_check).toBeNull();
    expect(body.changes_since).toBe(0);
    expect(body.changed_blocks).toEqual([]);
    // The document as made is accepted: no revisions yet.
    expect(body.changes).toMatchObject({ mode: "none", since: 0, from: { kind: "review" }, latest: 0 });
    expect(body.review).toEqual({ tracking: true, base: expect.stringMatching(/^[0-9a-f]{8}$/) });
  });

  it("marks the revisions by default: every edit not accepted yet, whoever made it", async () => {
    setMarkdown(doc, TEXT.replace("Restart the worker.", "Restart the worker now."));
    checkpoint(doc, { author: "Sam" });
    setMarkdown(doc, TEXT.replace("Restart the worker.", "Restart the worker now.\n\nThen check the queue."));
    checkpoint(doc, { author: "Jessie", agents: ["claude"] });
    const body = await timeline();
    expect(body.changes).toMatchObject({ mode: "inline", since: 0, from: { kind: "review" } });
    expect(body.changes.units.map((u: { index: number; kind: string; authors: { name: string }[] }) => [u.index, u.kind, u.authors.map((a) => a.name)])).toEqual([
      [1, "changed", ["Sam"]],
      [2, "added", ["Jessie's Claude"]],
    ]);
    // "Since last check" asks for the check alone: there is none, so nothing.
    expect((await timeline("?since=check")).changes).toMatchObject({ mode: "new", since: null, from: null });
  });

  it("shows a viewer the text as it stands, without revisions to accept", async () => {
    memberCapability = "viewer";
    setMarkdown(doc, TEXT.replace("Restart the worker.", "Restart the worker now."));
    checkpoint(doc, { author: "Sam" });
    const viewer: Caller = { via: "session", ownerId: "user_9", email: "v@example.com" };
    const body = await (await call(docTimelineEndpoint, viewer)).json();
    expect(body.changes).toMatchObject({ mode: "none", units: [], removed: [] });
    expect(body.review).toBeUndefined();
    // Asked from a version, it is the history, which a viewer may read.
    expect((await (await call(docTimelineEndpoint, viewer, "GET", "?since=0")).json()).changes.units).toHaveLength(1);
  });

  it("gives one changed block's history when its popover asks, and refuses a vague or unchanged ask", async () => {
    setMarkdown(doc, TEXT.replace("Restart the worker.", "Restart the worker now."));
    checkpoint(doc, { author: "Jessie", agents: ["claude"] });
    const body = await timeline("?since=0");
    const [unit] = body.changes.units as { index: number; edits: number; history?: object }[];
    // The timeline carries a count, not the texts.
    expect(unit.edits).toBe(1);
    expect(unit.history).toBeUndefined();
    const res = await call(lineHistoryEndpoint, PERSON, "GET", `?since=0&unit=${unit.index}`);
    expect(res.status).toBe(200);
    const found = await res.json();
    expect(found.was).toBe("Restart the worker.");
    expect(found.history.map((h: { version: number; actor: { name: string }; text: string }) => [h.version, h.actor.name, h.text])).toEqual([[1, "Jessie's Claude", "Restart the worker now."]]);
    // Without since: the pending revision's history.
    const pendingRes = await call(lineHistoryEndpoint, PERSON, "GET", `?unit=${unit.index}`);
    expect(await pendingRes.json()).toEqual(found);
    expect((await call(lineHistoryEndpoint, PERSON, "GET", "?unit=0")).status).toBe(404);
    expect((await call(lineHistoryEndpoint, PERSON, "GET", "?since=0&unit=0")).status).toBe(404);
    expect((await call(lineHistoryEndpoint, PERSON, "GET", "?since=0")).status).toBe(400);
    expect((await call(lineHistoryEndpoint, PERSON, "GET", "?since=x&unit=1")).status).toBe(400);
    expect((await call(lineHistoryEndpoint, PERSON, "GET", "?unit=x&since=0")).status).toBe(400);
  });

  it("is a viewer's to read, like the status", async () => {
    const stranger: Caller = { via: "session", ownerId: "user_9", email: "s@example.com" };
    expect((await call(docTimelineEndpoint, stranger)).status).toBe(404);
  });
});
