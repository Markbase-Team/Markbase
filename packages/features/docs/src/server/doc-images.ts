import { supabase } from "@markbase/server/supabase";
import { namesAdded, refNames } from "@markbase/shared/asset-refs";
import { getMarkdown, restore } from "@markbase/shared/docs";
import type { DocumentRow } from "./documents";

// Which images of its vault a document shows to people other than its owner.
//
// A document shows an image by naming it: `![](assets/image.png)`. Anyone who
// may edit the document can type a name, and the names are easy to guess, so
// the text alone cannot say what its owner chose to show. An editor of one
// shared document could otherwise open any image in its owner's vault.
//
// So a name counts for others when the document's owner put it there: they, an
// agent of theirs, or their synced folder. One another person adds shows
// nothing to anyone but the owner.
//
// `docs.documents.shown_images` holds the names that count (`refNames`). It is
// null for nearly every document, which means all of them: only its owner has
// changed what it shows. The first save that would make that untrue fills it
// in with what the text showed until then. A name is never taken off it, so an
// image an editor cuts and pastes back is still shown.

/** Who a save is by. */
export interface Saver {
  /** Their account; null for a guest. */
  account: string | null;
  /**
   * The names they added, when their client also hears other people's edits
   * live (a browser). Its save carries those edits too, sometimes before their
   * authors' own do, so the client says which are its person's. Left out,
   * everything the save adds is. Only the owner's word counts.
   */
  images?: string[];
}

export const NOBODY: Saver = { account: null };

/** The names a reader may follow in this document; null for all. */
export function shownTo(account: string | null, doc: Pick<DocumentRow, "owner_id" | "shown_images">): ReadonlySet<string> | null {
  return account === doc.owner_id || !doc.shown_images ? null : new Set(doc.shown_images);
}

type Held = Pick<DocumentRow, "owner_id" | "shown_images" | "content">;

/** What the rule needs of a document's row. */
export async function imagesHeld(docId: string): Promise<Held> {
  const { data, error } = await supabase.schema("docs").from("documents").select("owner_id, shown_images, content").eq("id", docId).single();
  if (error) throw error;
  return data as Held;
}

function namesIn(state: Uint8Array): string[] {
  const doc = restore(state);
  try {
    return refNames(getMarkdown(doc));
  } finally {
    doc.destroy();
  }
}

/**
 * Keep `shown_images` true through one save, before the save lands: `stored`
 * is the state it is merged into (null for a document's first), `merged` the
 * state it leaves.
 */
export async function keepImages(docId: string, held: Held, by: Saver, stored: Uint8Array | null, merged: Uint8Array): Promise<void> {
  const owner = by.account === held.owner_id;
  const { shown_images: shown } = held;
  if (owner && !by.images && !shown) return;

  const before = stored ? namesIn(stored) : refNames(held.content);
  const after = namesIn(merged);
  const added = namesAdded(before, after);
  const own = !owner ? [] : by.images ? after.filter((n) => by.images!.includes(n)) : added;

  // Null still says it all when nobody else changed what the document shows.
  const theirs = added.some((n) => !own.includes(n)) || (!owner && namesAdded(after, before).length > 0);
  if (shown ? own.every((n) => shown.includes(n)) : !theirs) return;
  const { error } = await supabase.schema("docs").rpc("show_images", { doc: docId, base: [...new Set(before)], added: [...new Set(own)] });
  if (error) throw error;
}
