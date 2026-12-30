import { supabase } from "@markbase/server/supabase";
import { filesToRead } from "./dream-files";

// The files of a vault that changed since its last dream. The database adds
// one whenever a document changes (docs.note_dream_change), so a run finds
// what is new without reading the vault.
//
// A run takes the list as it is when it begins, and is done with it when its
// result is saved. A file that changes in between, or could not be read, is
// on the next run's list too.

const TABLE = "dream_changes";
/** Files of the list read at a time. */
const BATCH = 1000;
const db = () => supabase.schema("docs");

/** A file on the list. `page_id`: the dream's own id of it, when it is one of its pages. */
export interface DreamChange {
  doc_id: string;
  page_id: string | null;
}

/** The list as it is now becomes the next run's. */
export async function takeChanges(vaultId: string): Promise<void> {
  const { error } = await db().rpc("take_dream_changes", { vault: vaultId });
  if (error) throw error;
}

/** Is there anything on the list for a run to read? */
export async function hasChanges(vaultId: string): Promise<boolean> {
  const { data, error } = await db().from(TABLE).select("doc_id").eq("vault_id", vaultId).limit(1);
  if (error) throw error;
  return data.length > 0;
}

/** People's documents asked about at a time. */
const DOCS = 200;

/** Leave at most this many documents of people's on the list that was just taken. The ones that changed last wait for the next run. */
export async function takeAtMost(vaultId: string, most: number): Promise<void> {
  const taken = () => db().from(TABLE).select("doc_id, taken").eq("vault_id", vaultId).is("page_id", null).order("taken").limit(DOCS);
  for (let seen = 0, after = 0; ; ) {
    const { data, error } = await taken().gt("taken", after);
    if (error) throw error;
    const files = await filesToRead(vaultId, data.map((r) => r.doc_id));
    const docs = data.filter((r) => files.has(r.doc_id));
    const over = docs[most - seen];
    if (over) {
      const left = await db().from(TABLE).update({ taken: null }).eq("vault_id", vaultId).is("page_id", null).gte("taken", over.taken);
      if (left.error) throw left.error;
    }
    if (over || data.length < DOCS) return;
    seen += docs.length;
    after = data.at(-1)!.taken;
  }
}

/** The documents of people's on the run's list, without the ones it may not read. */
export async function documentsOnList(vaultId: string): Promise<string[]> {
  const ids: string[] = [];
  for (let after: string | null = null; ; ) {
    const part: DreamChange[] = await takenChanges(vaultId, after, DOCS);
    const own = part.filter((c) => !c.page_id).map((c) => c.doc_id);
    const files = await filesToRead(vaultId, own);
    ids.push(...own.filter((id) => files.has(id)));
    if (part.length < DOCS) return ids;
    after = part.at(-1)!.doc_id;
  }
}

/** Keep all of the list for the run after this one too: this one began before the list was taken. */
export async function keepChanges(vaultId: string): Promise<void> {
  const { error } = await db().from(TABLE).update({ taken: 0 }).eq("vault_id", vaultId).not("taken", "is", null);
  if (error) throw error;
}

/** Files on the run's list, in order of their id, from `after` on. */
export async function takenChanges(vaultId: string, after: string | null, limit: number): Promise<DreamChange[]> {
  let query = db().from(TABLE).select("doc_id, page_id").eq("vault_id", vaultId).not("taken", "is", null).order("doc_id").limit(limit);
  if (after) query = query.gt("doc_id", after);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

/** The documents on the run's list that are not in `done`, which names each file by the id the run knows it by. */
export async function leftOfChanges(vaultId: string, done: ReadonlySet<string>): Promise<string[]> {
  const left: string[] = [];
  for (let after: string | null = null; ; ) {
    const part: DreamChange[] = await takenChanges(vaultId, after, BATCH);
    left.push(...part.filter((c) => !done.has(c.page_id ?? c.doc_id)).map((c) => c.doc_id));
    if (part.length < BATCH) return left;
    after = part.at(-1)!.doc_id;
  }
}

/** The run is done with its list, but for the documents in `failed`. Returns the dream's pages still on it: a person changed them during the run. */
export async function doneWithChanges(vaultId: string, failed: readonly string[]): Promise<string[]> {
  const done = await db().rpc("done_dream_changes", { vault: vaultId, failed });
  if (done.error) throw done.error;
  const { data, error } = await db().from(TABLE).select("doc_id").eq("vault_id", vaultId).not("page_id", "is", null);
  if (error) throw error;
  return data.map((row) => row.doc_id as string);
}

/** Put files on the next run's list that this one did not come to. They are not news, so a vault that dreams by itself does not start for them alone. */
export async function leaveForNext(vaultId: string, docIds: readonly string[]): Promise<void> {
  if (docIds.length === 0) return;
  const { error } = await db().from(TABLE).upsert(docIds.map((doc_id) => ({ vault_id: vaultId, doc_id, seq: 0, taken: 0 })), { onConflict: "vault_id,doc_id", ignoreDuplicates: true });
  if (error) throw error;
}

/** Of these files, the ones on the run's list. */
export async function takenOf(vaultId: string, docIds: readonly string[]): Promise<Set<string>> {
  if (docIds.length === 0) return new Set();
  const { data, error } = await db().from(TABLE).select("doc_id").eq("vault_id", vaultId).not("taken", "is", null).in("doc_id", docIds);
  if (error) throw error;
  return new Set(data.map((r) => r.doc_id as string));
}

/** A document's place on the list, before the dream corrects it. Null: a person changed it since the run began, so it stays for the next run whatever the dream does. */
export interface ListedAt {
  seq: number | null;
}

/** Ask after reading the document's row: an edit in between is then in the text the dream changes, and not in the row. */
export async function listedAt(vaultId: string, docId: string): Promise<ListedAt | null> {
  const row = await placeOf(vaultId, docId);
  if (!row) return { seq: null };
  return row.taken === row.seq ? { seq: row.seq } : null;
}

async function placeOf(vaultId: string, docId: string): Promise<{ seq: number; taken: number | null } | null> {
  const { data, error } = await db().from(TABLE).select("seq, taken").eq("vault_id", vaultId).eq("doc_id", docId).maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * The dream's own correction of a document is no news to the next run: put the
 * document back where it was on the list. `same` reads the row again and says
 * whether it holds the dream's text and nothing else. It is asked after the
 * number is read, and the list changes only while it has that number, so a
 * person's edit at any moment keeps the document on the list.
 */
export async function forgetOwnEdit(vaultId: string, docId: string, before: ListedAt, same: () => Promise<boolean>): Promise<void> {
  const now = await placeOf(vaultId, docId);
  if (!now || now.seq === before.seq || !(await same())) return;
  const change = before.seq === null ? db().from(TABLE).delete() : db().from(TABLE).update({ taken: now.seq });
  const { error } = await change.eq("vault_id", vaultId).eq("doc_id", docId).eq("seq", now.seq);
  if (error) throw error;
}

/** What the dream just wrote to its own pages is no news to the next run. What a person changed in them (`edited`) is. */
export async function forgetOwnChanges(vaultId: string, edited: readonly string[]): Promise<void> {
  let own = db().from(TABLE).delete().eq("vault_id", vaultId).not("page_id", "is", null);
  if (edited.length > 0) own = own.not("doc_id", "in", `(${edited.join(",")})`);
  const { error } = await own;
  if (error) throw error;
}

/** Take one of the dream's own pages off the list. */
export async function forgetPage(vaultId: string, docId: string): Promise<void> {
  const { error } = await db().from(TABLE).delete().eq("vault_id", vaultId).eq("doc_id", docId);
  if (error) throw error;
}
