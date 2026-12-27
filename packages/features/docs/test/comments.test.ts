import { beforeEach, describe, expect, it, vi } from "vitest";
import { addComment, createDoc, listCommentThreads, offsetForQuote } from "@markbase/shared/docs";
import type { Doc as YDoc } from "yjs";
import type { CommentRow } from "../src/server/comments";
import { fakeCommentsTable } from "./helpers/fake-comments-table";

// Comments made through the API are the ones in the document, which is where
// the panel beside it reads them. The document is one in-memory Y.Doc; the
// table of comments from before is a list.

let doc: YDoc;
let table: Partial<CommentRow>[] = [];
vi.mock("../src/server/doc-crdt", () => ({
  readDocCrdt: async (_id: string, _seed: string, fn: (d: YDoc) => object) => fn(doc),
  changeDocComments: async (_id: string, _seed: string, _by: object, fn: (d: YDoc) => object) => fn(doc),
}));
vi.mock("@markbase/server/supabase", () => ({ supabase: { schema: () => ({ from: () => fakeCommentsTable(() => table) }) } }));

const { createComment, listComments, setCommentResolved } = await import("../src/server/comments");

const TEXT = "# Plan\n\nShip on Friday.\n";
const on = { id: "d1", content: TEXT };
const claude = { kind: "agent" as const, userId: "u1", name: "Ada's Claude" };
const ada = { kind: "user" as const, userId: "u1", name: "Ada" };
const old = (over: Partial<CommentRow>): Partial<CommentRow> => ({
  doc_id: "d1", parent_id: null, anchor_from: 0, anchor_to: 0, anchor_version: 3, quoted_text: "", body: "", author_kind: "agent",
  author_id: "u1", author_name: "Ada's Claude", resolved: false, created_at: "2026-01-01T00:00:00.000Z", ...over,
});

beforeEach(() => {
  doc = createDoc(TEXT);
  table = [];
});

describe("comments through the API", () => {
  it("an agent's comment is in the document, on the words it quoted, marked as an agent's", async () => {
    const made = await createComment({ doc: on, quotedText: "Ship on Friday", body: "Which one?", author: claude });
    expect(made).toMatchObject({ doc_id: "d1", quoted_text: "Ship on Friday", author_kind: "agent", author_name: "Ada's Claude", resolved: false });
    const [thread] = listCommentThreads(doc);
    expect(thread).toMatchObject({ id: made!.id, body: "Which one?", agent: true, quote: "Ship on Friday" });
    expect(thread.range).not.toBeNull();
    expect(table).toEqual([]);
  });

  it("words that are not in the text leave the comment about the whole document", async () => {
    await createComment({ doc: on, quotedText: "Not there", body: "Hm", author: ada });
    expect(listCommentThreads(doc)[0]).toMatchObject({ body: "Hm", range: null });
  });

  it("lists what a person wrote in the panel, and answers it", async () => {
    const said = addComment(doc, { body: "Friday?", author: { name: "Ada", userId: "u1" }, ...offsetForQuote(TEXT, "Friday") });
    expect(await listComments(on)).toMatchObject([{ id: said.id, body: "Friday?", author_kind: "user" }]);
    const reply = await createComment({ doc: on, parentId: said.id, body: "Yes", author: claude });
    expect(reply).toMatchObject({ parent_id: said.id });
    // An answer to the answer is in the same thread.
    expect(await createComment({ doc: on, parentId: reply!.id, body: "Good", author: ada })).toMatchObject({ parent_id: said.id });
    expect(listCommentThreads(doc)[0].replies.map((r) => r.body)).toEqual(["Yes", "Good"]);
    expect(await setCommentResolved(on, said.id, true, claude)).toBe(true);
    expect(listCommentThreads(doc)[0].resolved).toBe(true);
  });

  it("refuses a comment that is not there", async () => {
    expect(await createComment({ doc: on, parentId: "nope", body: "x", author: ada })).toBeNull();
    expect(await setCommentResolved(on, "nope", true, ada)).toBe(false);
    expect(listCommentThreads(doc)).toEqual([]);
  });

  it("still lists a comment from the table, and moves its thread into the document when it is answered, once", async () => {
    table = [
      old({ id: "a", quoted_text: "Friday", body: "Old question" }),
      old({ id: "b", parent_id: "a", body: "Old answer", created_at: "2026-01-02T00:00:00.000Z" }),
      old({ id: "c", body: "Another thread" }),
    ];
    expect((await listComments(on)).map((c) => c.id)).toEqual(["a", "c", "b"]);
    await createComment({ doc: on, parentId: "b", body: "New answer", author: ada });
    const [thread, ...others] = listCommentThreads(doc);
    expect(others).toEqual([]);
    expect(thread).toMatchObject({ id: "a", body: "Old question", quote: "Friday", agent: true });
    expect(thread.replies.map((r) => r.body)).toEqual(["Old answer", "New answer"]);
    expect(table.map((r) => r.anchor_version)).toEqual([-1, -1, 3]);
    expect((await listComments(on)).filter((c) => c.id === "a")).toHaveLength(1);
  });
});
