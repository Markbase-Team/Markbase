// The database half of @markbase/shared/plans: every query here runs on the web
// server with the secret key. The shapes these return stay in @markbase/shared.

import type { AccountPlan, Plan } from "@markbase/shared/plans";
import { supabase } from "../supabase";

// The user's plan, defaulting to 'free' when they have no row yet.
export async function getUserPlan(userId: string): Promise<string> {
  const { data, error } = await supabase
    .from("user_plans")
    .select("plan")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const row = data as { plan?: string } | null;
  return row?.plan ?? "free";
}

/** The account's plan, with who it is for and since when. Null for one that is free. */
export async function paidPlanOf(userId: string): Promise<AccountPlan | null> {
  const { data, error } = await supabase.from("user_plans").select("plan, people, since").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  const row = data as { plan: string; people: number; since: string } | null;
  return row && isPaid(row.plan) ? { plan: row.plan, people: row.people, since: new Date(row.since) } : null;
}

const isPaid = (plan: string): plan is Exclude<Plan, "free"> => plan === "pro" || plan === "team";

// True for paid users. Gates the live-streaming worker narration.
export async function isPaidUser(userId: string): Promise<boolean> {
  return isPaid(await getUserPlan(userId));
}
