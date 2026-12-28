import type { SupabaseClient } from "@supabase/supabase-js";
import type { FlagName } from "@markbase/shared/flags";

/** Let an account start as many dreams as it likes. Returns what puts the limit back. */
export async function unlimitedDreams(admin: SupabaseClient, userId: string): Promise<() => Promise<void>> {
  await flagFor(admin, "dreams", userId);
  // A Markdream needs these, though a run without a limit is not charged.
  process.env.MARKDREAM_CREDIT ||= "1";
  process.env.MARKDREAM_RATE ||= "1";
  process.env.MARKDREAM_LIVE_SINCE ||= "2026-01-01";
  return flagFor(admin, "unlimited-dreams", userId);
}

/** Turn a flag on for an account. Returns what turns it off again. */
export async function flagFor(admin: SupabaseClient, name: FlagName, userId: string): Promise<() => Promise<void>> {
  const flags = () => admin.from("feature_flags");
  const made = await flags().upsert({ name, description: name }, { onConflict: "name", ignoreDuplicates: true });
  if (made.error) throw made.error;
  const change = async (to: (ids: string[]) => string[]) => {
    const { data, error } = await flags().select("user_ids").eq("name", name).single();
    if (error) throw error;
    const saved = await flags().update({ user_ids: to(data.user_ids ?? []) }).eq("name", name);
    if (saved.error) throw saved.error;
  };
  await change((ids) => [...new Set([...ids, userId])]);
  return () => change((ids) => ids.filter((id) => id !== userId));
}

/** Set the most one run may spend, in dollars, or have the fixed steps do the runs (null). Returns what puts it back. It holds for every test on this database. */
export async function limitRuns(admin: SupabaseClient, dollars: number | null): Promise<() => Promise<void>> {
  const config = () => admin.schema("docs").from("app_config");
  const { data, error } = await config().select("value").eq("key", "dream_run_limit").maybeSingle();
  if (error) throw error;
  const put = async (value: string | null) => {
    const saved = value === null ? await config().delete().eq("key", "dream_run_limit") : await config().upsert({ key: "dream_run_limit", value });
    if (saved.error) throw saved.error;
  };
  await put(dollars === null ? null : String(dollars));
  return () => put(data?.value ?? null);
}
