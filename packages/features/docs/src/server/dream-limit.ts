import { supabase } from "@markbase/server/supabase";

/**
 * The most one run may spend, in dollars, when an agent does it. It is a row
 * of docs.app_config (20261228100000_dream_run_limit.sql), asked for each run,
 * so a new amount holds from the next one on. Null without the row: Markdream's
 * fixed steps do the runs.
 */
export async function runLimit(): Promise<number | null> {
  const { data, error } = await supabase.schema("docs").from("app_config").select("value").eq("key", "dream_run_limit").maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const dollars = Number(data.value);
  // The database lets no other in.
  if (!(dollars > 0)) throw new Error(`dream_run_limit in docs.app_config is not an amount: ${data.value}`);
  return dollars;
}
