import { lastDays, type MeUsage } from "@markbase/shared/account-keys";
import { supabase } from "./supabase";

/** Rows read at once: the database answers no more than this. */
const PAGE = 1000;

/**
 * How many requests an account's keys made, by day and by key, for its owner
 * to see. Read from public.api_usage, which count_key_requests fills as
 * requests are counted (./limits.ts). Requests of our own apps are not in it,
 * and a removed key's still are, so the days can add up to more than the keys
 * an account has now.
 */
export async function apiUsage(ownerId: string, now = Date.now()): Promise<MeUsage> {
  const days = new Map(lastDays(now).map((day) => [day, 0]));
  const [first] = days.keys();
  const keys: Record<string, number> = {};
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("api_usage")
      .select("day, key_id, used")
      .eq("owner_id", ownerId)
      .gte("day", first)
      .order("day")
      .order("key_id")
      .range(from, from + PAGE - 1)
      .returns<{ day: string; key_id: string; used: number }[]>();
    if (error) throw error;
    for (const { day, key_id, used } of data) {
      // A request counted just after `now`, in a day that began meanwhile.
      if (!days.has(day)) continue;
      days.set(day, days.get(day)! + used);
      keys[key_id] = (keys[key_id] ?? 0) + used;
    }
    if (data.length < PAGE) break;
  }
  return { days: [...days].map(([day, calls]) => ({ day, calls })), keys };
}
