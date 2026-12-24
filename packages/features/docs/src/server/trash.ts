import type { TrashedDoc, VaultTrash } from "@markbase/shared/docs";
import { collapseToPrimary } from "@markbase/shared/docs/tab-group";
import { supabase } from "@markbase/server/supabase";
import { getTrashedDocument, type DocumentRow } from "./documents";
import { docDreamOf, trashedDocuments } from "./dream-files";
import { teamDocs } from "./members";

// A person's trash in a vault: the documents that are theirs. In a team's vault
// nobody sees what someone else deleted, which may have been private. Deleting a document keeps its row, so its text, comments,
// history and links are all still there, and restoring it brings them back.
//
// The dream's files are left out: the dream removes one when what it quoted
// is not its to read any more, and restoring it would bring the quote back.

const db = () => supabase.schema("docs").from("documents");

/** The most rows one look at the trash reads, newest first. */
const NEWEST = 200;

/** What a person's trash in a vault holds, newest first. The tabs deleted with their document are one entry. */
export async function trashOf(vaultId: string, userId: string): Promise<VaultTrash> {
  const rows = await trashedDocuments(vaultId, userId, NEWEST);
  // The tabs that went in one go: the same document at the same moment.
  const entries = collapseToPrimary(rows.map((r) => ({ ...r, group: r.tab_group_id, tab_group_id: `${r.deleted_at} ${r.tab_group_id}` })));
  const documents = await liveDocuments(userId, [...new Set(entries.map((e) => e.group))]);
  return {
    docs: entries.map((e): TrashedDoc => ({ id: e.id, title: e.title, path: e.path, deleted_at: e.deleted_at, tab_of: documents.get(e.group) ?? null })),
    more: rows.length === NEWEST,
  };
}

/**
 * The titles of the documents among these that are not in the trash themselves:
 * a deleted tab goes back into its document. Only the ones the person can open.
 */
async function liveDocuments(userId: string, groups: string[]): Promise<Map<string, string>> {
  const rows: Pick<DocumentRow, "id" | "owner_id" | "title" | "tab_group_id" | "position" | "created_at">[] = [];
  for (let i = 0; i < groups.length; i += 50) {
    const { data, error } = await db().select("id, owner_id, title, tab_group_id, position, created_at").in("tab_group_id", groups.slice(i, i + 50)).is("deleted_at", null);
    if (error) throw error;
    rows.push(...data);
  }
  const documents = collapseToPrimary(rows);
  const team = await teamDocs(userId, documents);
  return new Map(documents.filter((d) => d.owner_id === userId || team.has(d.id)).map((d) => [d.tab_group_id, d.title]));
}

/**
 * Take a document out of its owner's trash, with the tabs deleted along with
 * it. A tab deleted earlier than its document brings the document back too: it
 * has no place without it. Null when this account has no such document there.
 */
export async function restoreFromTrash(docId: string, ownerId: string): Promise<DocumentRow | null> {
  const doc = await getTrashedDocument(docId);
  if (!doc || doc.owner_id !== ownerId || (await docDreamOf(docId)).written) return null;
  const { data, error } = await db().select("id, deleted_at").eq("tab_group_id", doc.tab_group_id);
  if (error) throw error;
  const tabs = data as { id: string; deleted_at: string | null }[];
  const times = new Set([tabs.find((t) => t.id === docId)?.deleted_at]);
  if (tabs.every((t) => t.deleted_at)) times.add(tabs.map((t) => t.deleted_at!).sort().at(-1));
  const back = tabs.filter((t) => t.deleted_at && times.has(t.deleted_at)).map((t) => t.id);
  const restored = await db().update({ deleted_at: null }).in("id", back);
  if (restored.error) throw restored.error;
  return doc;
}
