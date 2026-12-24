import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkpoint, createDoc, getMarkdown } from "@markbase/shared/docs";
import { FIRST_PROMPT } from "@markbase/shared/connect-links";
import type { Doc as YDoc } from "yjs";

// A new account's Welcome document meets track changes in use: it is made,
// then an agent edits it, and the edit shows as two revisions to accept or
// reject. The store is faked with one in-memory Y.Doc that records a version
// when the text changes, as the real one does; the revisions are worked out
// by the real code.

let doc: YDoc;
const created: { content: string; path: string | null | undefined }[] = [];
const comments: { quotedText: string; anchorFrom: number }[] = [];

vi.mock("../src/server/documents", () => ({
  createDocument: async (input: { content: string; path?: string | null; by: { name: string } }) => {
    created.push({ content: input.content, path: input.path });
    doc = createDoc(input.content);
    checkpoint(doc, { agents: [input.by.name], label: "Created" });
    return { id: "doc_1", version: 1, content: input.content };
  },
}));
vi.mock("../src/server/doc-crdt", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/server/doc-crdt")>();
  return {
    ...real,
    editDocCrdt: async (_id: string, _seed: string, by: { actor: Parameters<typeof real.versionCredit>[0] }, fn: (d: YDoc) => void) => {
      const before = getMarkdown(doc);
      fn(doc);
      if (getMarkdown(doc) !== before) checkpoint(doc, real.versionCredit(by.actor));
      return { result: undefined, markdown: getMarkdown(doc) };
    },
  };
});
vi.mock("../src/server/comments", () => ({
  createComment: async (c: { quotedText: string; anchorFrom: number }) => {
    comments.push(c);
  },
}));

const { seedWelcomeDoc, welcomeAfterAgentEdit, WELCOME_AGENT_EDIT, WELCOME_DOC_PATH } = await import("../src/server/welcome");
const { revisionsOf } = await import("../src/server/revisions");

beforeEach(() => {
  created.length = 0;
  comments.length = 0;
});

describe("the Welcome document", () => {
  it("arrives with an agent's edit marked as two revisions, credited to Markbase's Claude", async () => {
    await seedWelcomeDoc("user_1", "vault_1");
    expect(created[0].path).toBe(WELCOME_DOC_PATH);
    const { revisions, tracking } = revisionsOf(doc);
    expect(tracking).toBe(true);
    expect(revisions).toHaveLength(2);
    expect(revisions.map((r) => r.kind).sort()).toEqual(["added", "changed"]);
    expect(revisions.find((r) => r.kind === "changed")?.was).toContain("This is your first document");
    expect(revisions.find((r) => r.kind === "changed")?.now).toContain("Your first document:");
    expect(revisions.find((r) => r.kind === "added")?.now).toContain("An agent just made two edits here");
    expect(revisions.map((r) => r.by)).toEqual([
      [{ name: "Markbase's Claude", agent: true }],
      [{ name: "Markbase's Claude", agent: true }],
    ]);
  });

  it("finds every passage the edit changes in the text as made, so none is silently skipped", async () => {
    await seedWelcomeDoc("user_1", "vault_1");
    for (const { was, now } of WELCOME_AGENT_EDIT) {
      expect(created[0].content).toContain(was);
      expect(welcomeAfterAgentEdit(created[0].content)).toContain(now);
    }
  });

  it("anchors the sample comment in the edited text", async () => {
    await seedWelcomeDoc("user_1", "vault_1");
    expect(comments).toHaveLength(1);
    const text = getMarkdown(doc);
    expect(text).toContain("**Comments.**");
    expect(comments[0].anchorFrom).toBeGreaterThan(0);
  });

  it("sends the person to Connections with the same first prompt, not to the command line", async () => {
    await seedWelcomeDoc("user_1", "vault_1");
    expect(created[0].content).toContain("Open **Connections** in the sidebar");
    expect(created[0].content).toContain(`> ${FIRST_PROMPT}`);
    expect(created[0].content).not.toMatch(/npx|install-service|worker/i);
  });
});
