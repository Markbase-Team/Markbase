// An account's plan, backed by public.user_plans (one row per account, "free"
// without one). Nobody can pay online yet, so a plan is given by hand: the
// statement is in supabase/migrations/20261228090000_monthly_dreams.sql. What a
// plan costs and holds is in ./pricing.
export type Plan = "free" | "pro" | "team";

export interface AccountPlan {
  plan: Plan;
  /** Who a Team plan is paid for. */
  people: number;
  /** Its months are counted from here. */
  since: Date;
}

/** The same day and time `months` later, in UTC. In a shorter month, its last day. */
function monthsAfter(since: Date, months: number): Date {
  const at = new Date(since);
  at.setUTCDate(1);
  at.setUTCMonth(at.getUTCMonth() + months);
  const days = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
  at.setUTCDate(Math.min(since.getUTCDate(), days));
  return at;
}

/** The month of a plan that `now` is in: from the day of the month it began on, to the next. */
export function planMonth(since: Date, now = new Date()): { from: Date; until: Date } {
  let months = (now.getUTCFullYear() - since.getUTCFullYear()) * 12 + now.getUTCMonth() - since.getUTCMonth();
  if (monthsAfter(since, months) > now) months--;
  return { from: monthsAfter(since, months), until: monthsAfter(since, months + 1) };
}
