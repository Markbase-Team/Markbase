import { PRIVATE_FOLDER } from "@markbase/shared/docs";
import { supabase } from "@markbase/server/supabase";
import { minCapability, type Actor, type Capability } from "./auth";

// Which documents belong to Infinite Turf War, and who may write to them.
// Apart from the game itself (turf-war.ts) because every request about a
// document asks (docs-auth.ts).

/** The document the game is played on, or null when this instance has none. */
export const turfWarDoc = (): string | null => process.env.TURF_WAR_DOC || null;
export const isTurfWar = (docId: string): boolean => docId === turfWarDoc();

/** Where the game puts its diaries and papers. In Private, so that the vault's dream does not read what strangers write. */
export const TURF_FOLDER = `${PRIVATE_FOLDER}/Infinite Turf War`;

/** Is this one of the game's diaries or papers? The folder says where to look; the game's own list says yes. */
async function isTurfPage(doc: { id: string; path: string | null }): Promise<boolean> {
  const game = turfWarDoc();
  if (!game || !doc.path?.startsWith(`${TURF_FOLDER}/`)) return false;
  const { data, error } = await supabase.schema("docs").from("turf_pages").select("key").eq("doc_id", game).eq("page", doc.id).maybeSingle();
  if (error) throw error;
  return data !== null;
}

/**
 * What an actor may do to a document, once the game has had its say: its pages
 * change by moves and diary entries, so to everyone else they are pages to
 * read. That includes the owner's own agents and sync, whatever their key
 * allows. The owner, signed in, still edits them by hand, which is how a line
 * is removed or the board put right. Anyone with an account may read all of
 * them, and so may their agent: diaries and papers are published, the board is
 * on /play, and an agent sent here by its owner's prompt arrives before the
 * owner has opened that page.
 */
export async function onTurfWar(doc: { id: string; owner_id: string; path: string | null }, actor: Actor, capability: Capability | null): Promise<Capability | null> {
  const board = isTurfWar(doc.id);
  if (!board && !(await isTurfPage(doc))) return capability;
  if (actor.kind === "user" && actor.userId === doc.owner_id) return capability;
  if (capability === null) return actor.kind !== "guest" ? "viewer" : null;
  return minCapability(capability, "viewer");
}
