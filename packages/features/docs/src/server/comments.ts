import { supabase } from "@markbase/server/supabase";
import { addComment, addReply, getMarkdown, listCommentThreads, offsetForQuote, resolveComment, type CommentView } from "@markbase/shared/docs";
import { accountOf } from "@markbase/shared/docs/types";
import type { Doc as YDoc } from "yjs";
import type { Actor } from "./auth";
import { changeDocComments, readDocCrdt } from "./doc-crdt";

// Comments as the API makes and reads them, which is how agents comment.
//
// A document holds its own comments: the panel beside it reads and writes them
// there (ui/use-doc-comments.ts), and so does this. Until 2026-12-24 the API
// kept its own in the table docs.comments, so a person never saw what an agent
// said about their document, and an agent never saw what a person said.
//
// The table is not written to any more, except to say that a comment has been
// moved. The comments from before are still in it. The API answers them with
// the rest, and a thread goes into the document when it is next answered or
// resolved.

const db = () => supabase.schema("docs").from("comments");

const COLS =
  "id, doc_id, parent_id, anchor_from, anchor_to, anchor_version, quoted_text, body, author_kind, author_id, author_name, resolved, created_at";

/** `anchor_version` of a row that is in its document now. If it is not there either, someone deleted it. */
const MOVED = -1;

export interface CommentRow {
  id: string;
  doc_id: string;
  parent_id: string | null;
  anchor_from: number;
  anchor_to: number;
  anchor_version: number;
  quoted_text: string;
  body: string;
  author_kind: string;
  author_id: string | null;
  author_name: string;
  resolved: boolean;
  created_at: string;
}

/** The document commented on: its id, and its row's text, for one whose content was never opened. */
interface CommentedDoc {
  id: string;
  content: string;
}

/** The document's comments that are only in the table, oldest first. */
async function outsideDoc(docId: string): Promise<CommentRow[]> {
  const { data, error } = await db().select(COLS).eq("doc_id", docId).neq("anchor_version", MOVED).order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as CommentRow[];
}

const flat = (threads: CommentView[]): CommentView[] => threads.flatMap((t) => [t, ...t.replies]);

/** A comment in the document, in the shape the API has always answered. */
function asRow(docId: string, c: CommentView): CommentRow {
  return {
    id: c.id,
    doc_id: docId,
    parent_id: c.parentId,
    anchor_from: c.range?.from ?? 0,
    anchor_to: c.range?.to ?? 0,
    anchor_version: 0,
    quoted_text: c.quote,
    body: c.body,
    author_kind: c.agent ? "agent" : c.authorId ? "user" : "guest",
    author_id: c.authorId,
    author_name: c.authorName,
    resolved: c.resolved,
    created_at: new Date(c.at).toISOString(),
  };
}

/** Every comment on a document, a person's and an agent's alike, oldest first. */
export async function listComments(doc: CommentedDoc): Promise<CommentRow[]> {
  const [old, threads] = await Promise.all([outsideDoc(doc.id), readDocCrdt(doc.id, doc.content, listCommentThreads)]);
  const inside = flat(threads).map((c) => asRow(doc.id, c));
  const known = new Set(inside.map((c) => c.id));
  return [...inside, ...old.filter((r) => !known.has(r.id))].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/** The id of the thread a comment is in, bringing the thread into the document if it is only in the table. Null: no such comment. */
function threadIn(doc: YDoc, commentId: string, old: readonly CommentRow[], moved: string[]): string | null {
  const here = flat(listCommentThreads(doc)).find((c) => c.id === commentId);
  if (here) return here.parentId ?? here.id;
  const row = old.find((r) => r.id === commentId);
  const root = row && (old.find((r) => r.id === row.parent_id) ?? row);
  if (!root) return null;
  for (const r of old.filter((r) => r === root || r.parent_id === root.id)) {
    const said = { id: r.id, body: r.body, at: Date.parse(r.created_at), author: { name: r.author_name, userId: r.author_id, agent: r.author_kind === "agent" } };
    if (r === root) addComment(doc, { ...said, ...offsetForQuote(getMarkdown(doc), r.quoted_text) });
    else addReply(doc, { ...said, parentId: root.id });
    moved.push(r.id);
  }
  if (root.resolved) resolveComment(doc, root.id, true);
  return root.id;
}

/** Change something in one of the document's threads. Null when no comment has that id. */
async function inThread<T>(doc: CommentedDoc, commentId: string, by: Actor, fn: (y: YDoc, rootId: string) => T): Promise<T | null> {
  const old = await outsideDoc(doc.id);
  const moved: string[] = [];
  const result = await changeDocComments(doc.id, doc.content, by, (y) => {
    const rootId = threadIn(y, commentId, old, moved);
    return rootId === null ? null : fn(y, rootId);
  });
  // After the save, not before: a thread is never in neither place.
  if (moved.length > 0) {
    const { error } = await db().update({ anchor_version: MOVED }).in("id", moved);
    if (error) throw error;
  }
  return result;
}

const madeIn = (doc: CommentedDoc, y: YDoc, id: string): CommentRow => asRow(doc.id, flat(listCommentThreads(y)).find((c) => c.id === id)!);

/**
 * Comment on a document, or answer a comment on it. `quotedText` anchors it to
 * a passage; words that are not in the text leave it about the whole document.
 * Null when there is no comment `parentId` to answer.
 */
export async function createComment(input: {
  doc: CommentedDoc;
  parentId?: string | null;
  quotedText?: string;
  body: string;
  author: Actor;
}): Promise<CommentRow | null> {
  const { doc, author } = input;
  const said = { body: input.body, author: { name: author.name, userId: accountOf(author), agent: author.kind === "agent" } };
  if (input.parentId) {
    return inThread(doc, input.parentId, author, (y, rootId) => madeIn(doc, y, addReply(y, { ...said, parentId: rootId }).id));
  }
  return changeDocComments(doc.id, doc.content, author, (y) => madeIn(doc, y, addComment(y, { ...said, ...offsetForQuote(getMarkdown(y), input.quotedText ?? "") }).id));
}

/** Resolve or reopen the thread a comment is in. False when no comment has that id. */
export async function setCommentResolved(doc: CommentedDoc, commentId: string, resolved: boolean, by: Actor): Promise<boolean> {
  return (await inThread(doc, commentId, by, (y, rootId) => (resolveComment(y, rootId, resolved), true))) ?? false;
}
