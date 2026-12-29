import { logFailure } from "@markbase/shared/failure";
import { supabase } from "@markbase/server/supabase";
import { dreamsOnFor } from "./dream-runs";
import { getVault, listVaultsForUser } from "./vaults";

// The words agents searched a vault for, for its dream and nobody else.
//
// Kept only where a dream can use them: in a personal vault whose owner has
// dreams. In a team's vault, what one person's agent looked for could end up on
// a page that everyone reads, so nothing is kept there, and what was kept
// before a vault became a team's is not read any more.

/** Days they are kept. The privacy policy names this number. */
export const SEARCHES_KEPT_DAYS = 30;
const LONGEST = 200;
/** Searches a dream is told about, and the rows they are counted from. */
const MOST = 20;
const ROWS = 1000;

const db = () => supabase.schema("docs").from("agent_searches");
const oldest = () => new Date(Date.now() - SEARCHES_KEPT_DAYS * 86_400_000).toISOString();
const flat = (words: string) => words.replace(/\s+/g, " ").trim();

/**
 * Keep what an agent searched its owner's vaults for. `vaultId`: the one it
 * asked for, or null for all of them. `foundIn`: the vaults of what it was
 * given. A search that gave nothing is kept for each vault it looked in.
 * Never fails: a search is not refused because it could not be noted.
 */
export async function noteSearch(userId: string, words: string, vaultId: string | null, foundIn: readonly (string | null)[]): Promise<void> {
  const text = flat(words);
  if (!text || text.length > LONGEST) return;
  try {
    if (!(await dreamsOnFor(userId))) return;
    const own = (await listVaultsForUser(userId)).filter((v) => v.kind === "personal" && (vaultId === null || v.id === vaultId));
    const found = new Set(foundIn);
    const kept = foundIn.length > 0 ? own.filter((v) => found.has(v.id)) : own;
    if (kept.length === 0) return;
    const { error } = await db().insert(kept.map((v) => ({ vault_id: v.id, searched_by: userId, words: text, found: foundIn.length > 0 })));
    if (error) throw error;
  } catch (e) {
    logFailure("noting an agent's search", e);
  }
}

/** What agents searched a vault for: what gave nothing first, then what was searched on the most days. Nothing for a team's vault. */
export async function searchesOf(vaultId: string): Promise<{ words: string; days: number; found: boolean }[]> {
  if ((await getVault(vaultId))?.kind !== "personal") return [];
  const { data, error } = await db().select("words, found, created_at").eq("vault_id", vaultId).gte("created_at", oldest()).order("created_at", { ascending: false }).limit(ROWS);
  if (error) throw error;
  const all = new Map<string, { words: string; on: Set<string>; found: boolean }>();
  for (const { words, found, created_at } of data as { words: string; found: boolean; created_at: string }[]) {
    const key = words.toLowerCase();
    const one = all.get(key) ?? { words, on: new Set<string>(), found: false };
    one.on.add(created_at.slice(0, 10));
    one.found ||= found;
    all.set(key, one);
  }
  return [...all.values()]
    .map(({ words, on, found }) => ({ words, days: on.size, found }))
    .sort((a, b) => Number(a.found) - Number(b.found) || b.days - a.days)
    .slice(0, MOST);
}

/** Delete the ones that were kept long enough, and those of vaults that became a team's. */
export async function forgetOldSearches(): Promise<void> {
  const old = await db().delete().lt("created_at", oldest());
  if (old.error) throw old.error;
  const { data, error } = await db().select("vault_id, vaults!inner(kind)").eq("vaults.kind", "team").limit(ROWS);
  if (error) throw error;
  const teams = [...new Set(data.map((row) => row.vault_id as string))];
  if (teams.length === 0) return;
  const gone = await db().delete().in("vault_id", teams.slice(0, 100));
  if (gone.error) throw gone.error;
}
