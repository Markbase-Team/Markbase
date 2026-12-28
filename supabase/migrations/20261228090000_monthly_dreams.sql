-- Dreams by the month, for the plans that have them: Pro, and Team with one
-- amount for all its people. How many documents each is, is in
-- packages/shared/src/pricing.ts, which the pricing page shows.
--
-- Nobody can pay online yet, so a plan is given by hand. An account's month
-- begins on the day of `since`, and starting or changing one is:
--
--   insert into public.user_plans (user_id, plan, people, since)
--     values ('<account id>', 'team', 4, now())
--     on conflict (user_id) do update set plan = excluded.plan, people = excluded.people, since = excluded.since, updated_at = now();
--
-- Leave `since` as it is to change a plan without starting its month again.
-- Set `plan` to 'free' to end it.
--
-- Adds only. No code reads or writes any of it yet.

alter table public.user_plans
  -- Who a Team plan is paid for. Its amount grows with them.
  add column people int not null default 1 constraint user_plans_people check (people > 0),
  -- When the plan began: its months are counted from here.
  add column since timestamptz not null default now();

-- How many documents a run counted of its owner's month. Null: it was not
-- started from a monthly amount.
alter table docs.dream_runs add column monthly_documents int constraint dream_runs_monthly check (monthly_documents >= 0);
