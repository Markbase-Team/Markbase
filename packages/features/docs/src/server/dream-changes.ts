import { supabase } from "@markbase/server/supabase";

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

/** What the dream just wrote to its own pages is no news to the next run. What a person changed in them (`edited`) is. */
export async function forgetOwnChanges(vaultId: string, edited: readonly string[]): Promise<void> {
  let own = db().from(TABLE).delete().eq("vault_id", vaultId).not("page_id", "is", null);
  if (edited.length > 0) own = own.not("doc_id", "in", `(${edited.join(",")})`);
  const { error } = await own;
  if (error) throw error;
}
