import { dreamPrice, dreamsOnFor } from "@markbase/docs/server";
import { planComparison, plansWithDreams, PRICING_PLANS, type PricingPlan } from "@markbase/shared/pricing";
import { getCurrentUser } from "@/lib/supabase/server";

/**
 * The plans to show whoever is looking: the ones with dreams to someone who has dreams, and to everyone once dreams are on for all.
 * `comparison`: the rows that set the plans with dreams against each other; two plans need none.
 */
export async function plansToShow(): Promise<{ plans: PricingPlan[]; comparison: ReturnType<typeof planComparison> | null }> {
  const user = await getCurrentUser();
  // No flag names an empty id, so signed out this asks whether dreams are on for everyone.
  if (!(await dreamsOnFor(user?.id ?? ""))) return { plans: PRICING_PLANS, comparison: null };
  const { credit } = dreamPrice();
  return { plans: plansWithDreams(credit), comparison: planComparison(credit) };
}
