import type { SupabaseClient } from "@supabase/supabase-js";

/** Let an account start as many dreams as it likes. Returns what puts the limit back. */
export async function unlimitedDreams(admin: SupabaseClient, userId: string): Promise<() => Promise<void>> {
  const flags = () => admin.from("feature_flags");
  const made = await flags().upsert({ name: "unlimited-dreams", description: "Past the one free dream." }, { onConflict: "name", ignoreDuplicates: true });
  if (made.error) throw made.error;
  const change = async (to: (ids: string[]) => string[]) => {
    const { data, error } = await flags().select("user_ids").eq("name", "unlimited-dreams").single();
    if (error) throw error;
    const saved = await flags().update({ user_ids: to(data.user_ids ?? []) }).eq("name", "unlimited-dreams");
    if (saved.error) throw saved.error;
  };
  await change((ids) => [...ids, userId]);
  return () => change((ids) => ids.filter((id) => id !== userId));
}
