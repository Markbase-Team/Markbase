import { beforeEach, describe, expect, it, vi } from "vitest";
import { TOUR_DOC_PATH, TOUR_LINK_LINE, TOUR_OUTDATED_LINE, checkpoint, createDoc, getMarkdown, setMarkdown } from "@markbase/shared/docs";
import type { Doc as YDoc } from "yjs";

// A new account's first documents: one an agent has edited, with the edits to
// accept or reject, a comment and a conflict with the other. The store is faked
// with in-memory Y.Docs that record a version when the text changes, as the
// real one does; the revisions are worked out by the real code.

const docs = new Map<string, YDoc>();
const created: { id: string; content: string; path: string | null | undefined }[] = [];
const comments: { doc: { id: string }; quotedText: string; author: { name: string } }[] = [];
const conflicts: { vaultId: string; sides: { docId: string; quote: string; correction: string }[] }[] = [];

const shown: { who: string; doing: string; quote?: string }[] = [];
vi.mock("../src/server/crdt-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server/crdt-store")>()),
  broadcastActivity: async (_id: string, a: (typeof shown)[number]) => void shown.push(a),
}));
vi.mock("../src/server/documents", () => ({
  createDocument: async (input: { content: string; path?: string | null; by: { name: string } }) => {
    const id = `doc_${created.length + 1}`;
    created.push({ id, content: input.content, path: input.path });
    const doc = createDoc(input.content);
    checkpoint(doc, { agents: [input.by.name], label: "Created" });
    docs.set(id, doc);
    return { id, version: 1, content: input.content };
  },
}));
vi.mock("../src/server/doc-crdt", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/server/doc-crdt")>();
  return {
    ...real,
    readDocCrdt: async (id: string, _seed: string, fn: (d: YDoc) => unknown) => fn(docs.get(id)!),
    editDocCrdt: async (id: string, _seed: string, by: { actor: Parameters<typeof real.versionCredit>[0] }, fn: (d: YDoc) => void) => {
      const doc = docs.get(id)!;
      const before = getMarkdown(doc);
      fn(doc);
      if (getMarkdown(doc) !== before) checkpoint(doc, real.versionCredit(by.actor));
      return { result: undefined, markdown: getMarkdown(doc) };
    },
  };
});
vi.mock("../src/server/comments", () => ({ createComment: async (c: (typeof comments)[number]) => void comments.push(c) }));
vi.mock("../src/server/conflicts", () => ({
  openConflictBetween: async (vaultId: string, found: { sides: (typeof conflicts)[number]["sides"] }) => void conflicts.push({ vaultId, sides: found.sides }),
}));

const { playWelcomeEdit, seedWelcomeDoc, welcomeAfterAgentEdit, WELCOME_AGENT_EDIT, WELCOME_LIVE_EDIT } = await import("../src/server/welcome");
const { revisionsOf } = await import("@markbase/shared/docs");

beforeEach(async () => {
  docs.clear();
  for (const list of [created, comments, conflicts, shown]) list.length = 0;
  await seedWelcomeDoc("user_1", "vault_1");
});
const tour = () => created.find((d) => d.path === TOUR_DOC_PATH)!;

describe("a new account's first documents", () => {
  it("arrive with an agent's edits to accept or reject, credited to Markbase's Claude", () => {
    const { revisions, tracking } = revisionsOf(docs.get(tour().id)!, null);
    expect(tracking).toBe(true);
    expect(revisions).toHaveLength(WELCOME_AGENT_EDIT.length);
    expect(revisions.map((r) => r.kind).sort()).toEqual(["changed", "removed", "removed"]);
    // The one the tour points at, by the line it is on.
    expect(revisions.find((r) => r.now?.startsWith(TOUR_OUTDATED_LINE))?.was).toContain("50");
    for (const r of revisions) expect(r.by).toEqual([{ name: "Markbase's Claude", agent: true }]);
  });

  it("keep one edit for the tour, which the agent makes with its cursor at the passage, once", async () => {
    const doc = { id: tour().id, content: tour().content, owner_id: "user_1" };
    const y = docs.get(doc.id)!;
    expect(getMarkdown(y)).toContain(WELCOME_LIVE_EDIT.was);
    expect(await playWelcomeEdit(doc)).toBe(true);
    expect(shown).toEqual(["thinking", "writing"].map((doing) => ({ who: "Markbase's Claude", doing, quote: WELCOME_LIVE_EDIT.was })));
    const link = revisionsOf(y, null).revisions.find((r) => r.now?.startsWith(TOUR_LINK_LINE));
    expect(link).toMatchObject({ kind: "changed", by: [{ name: "Markbase's Claude", agent: true }] });
    expect(link?.now).toContain("[[Beta FAQ]]");
    // Words are only added, so none of the line's own shows as replaced.
    const [before, after] = WELCOME_LIVE_EDIT.now.split(" in the [[Beta FAQ]]");
    expect(before + after).toBe(WELCOME_LIVE_EDIT.was);
    // Rejected, it is not made again.
    setMarkdown(y, getMarkdown(y).replace(WELCOME_LIVE_EDIT.now, WELCOME_LIVE_EDIT.was));
    expect(await playWelcomeEdit(doc)).toBe(false);
    expect(getMarkdown(y)).not.toContain(WELCOME_LIVE_EDIT.now);
  }, 10_000);

  it("hold every passage the edit changes, so none is silently skipped", () => {
    for (const { was, now } of WELCOME_AGENT_EDIT) {
      expect(tour().content).toContain(was);
      expect(welcomeAfterAgentEdit(tour().content)).toContain(now);
    }
  });

  it("have the document the link names, which says the number the agent wrote", () => {
    const faq = created.find((d) => d.path === "Beta FAQ.md")!;
    expect(faq.content).toContain(`${TOUR_OUTDATED_LINE} 80 people`);
  });

  it("have a comment, and a conflict, on words that are still there after the edit", () => {
    const text = getMarkdown(docs.get(tour().id)!);
    expect(comments).toHaveLength(1);
    expect(comments[0].doc.id).toBe(tour().id);
    expect(text).toContain(comments[0].quotedText);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].vaultId).toBe("vault_1");
    const [here, there] = conflicts[0].sides;
    expect(getMarkdown(docs.get(here.docId)!)).toContain(here.quote);
    expect(getMarkdown(docs.get(there.docId)!)).toContain(there.quote);
    expect([here.correction, there.correction]).toEqual([there.quote, here.quote]);
  });
});
