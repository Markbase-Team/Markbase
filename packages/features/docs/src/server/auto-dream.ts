import { supabase } from "@markbase/server/supabase";
import { logFailure } from "@markbase/shared/failure";
import { startDream } from "./dream";
import { keepChanges } from "./dream-changes";
import { filesToRead, wentAway } from "./dream-files";
import { hasTemplate } from "./dream-templates";
import { dreamsOnFor, runsOf } from "./dream-runs";
import { getVault } from "./vaults";

// "Keep this vault organized": a vault whose owner turned it on dreams by
// itself, at night, when a person added, edited or deleted a document it reads. It is a dream like
// any other: from the owner's month or credit, and one at a time. While neither
// has anything left it waits, and goes on when the next month begins.

/**
 * Start the dreams that are due. Called on a schedule, all through the night:
 * one that has to wait for another vault of the same owner starts later that
 * night. `url` is where this instance answers a run's reads. Starts no other
 * once `until` has passed.
 */
export async function startDueDreams(url: string, until: number): Promise<{ started: number; failed: number }> {
  const { data, error } = await supabase.schema("docs").rpc("dreams_due");
  if (error) throw error;
  const counts = { started: 0, failed: 0 };
  for (const { vault_id: vaultId, changed } of data as { vault_id: string; changed: string[] }[]) {
    if (Date.now() > until) break;
    try {
      const vault = await getVault(vaultId);
      if (!vault || !(await dreamsOnFor(vault.owner_id)) || !(await isNews(vaultId, changed))) continue;
      const started = await startDream(vault, url);
      if ("run" in started && !started.already) counts.started++;
    } catch (e) {
      counts.failed++;
      logFailure(`startDueDreams: the dream of vault ${vaultId} did not start`, e, "upstream");
      // They may count as taken by the run that never was.
      await keepChanges(vaultId).catch(() => {});
    }
  }
  return counts;
}

/** Documents asked about at a time. */
const CHUNK = 50;

/**
 * Did a person add, edit or delete any of these, in what a dream reads? Not one
 * in Private, not one that only the last dream has changed since, and not a
 * page of the dream's own: what a person does to one of those is as they want
 * it, and waits for the next dream.
 */
async function isNews(vaultId: string, changed: readonly string[]): Promise<boolean> {
  const [last] = await runsOf(vaultId, 1);
  const corrected = new Set<string>(last?.changed_documents);
  for (let i = 0; i < changed.length; i += CHUNK) {
    const ids = changed.slice(i, i + CHUNK);
    const files = await filesToRead(vaultId, ids);
    for (const [id, file] of files) if (file.pageId === null && (!corrected.has(id) || !last?.ended_at || Date.parse(file.updated_at) > Date.parse(last.ended_at))) return true;
    if (await hasTemplate(vaultId, ids)) return true;
    if (last && (await wentAway(vaultId, ids.filter((id) => !files.has(id)), last.started_at))) return true;
  }
  return false;
}
