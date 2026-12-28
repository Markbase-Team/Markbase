-- What monthly dreams are counted from (20261228090000_monthly_dreams.sql).
--
-- Run: `supabase test db` (local stack, all migrations applied).

begin;
select * from no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'olga@test.local', 'authenticated', 'authenticated');

set local role service_role;

-- What the code before this writes still goes in.
insert into public.user_plans (user_id, plan) values ('00000000-0000-0000-0000-0000000000a1', 'pro');
select results_eq(
  $$ select people, since = now() from public.user_plans where user_id = '00000000-0000-0000-0000-0000000000a1' $$,
  $$ values (1, true) $$, 'a plan is for one person, from the day it is given');
select throws_ok(
  $$ update public.user_plans set people = 0 where user_id = '00000000-0000-0000-0000-0000000000a1' $$,
  '23514', null, 'a plan is for at least one person');

insert into docs.dream_runs (id, owner_id) values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a1');
select is((select monthly_documents from docs.dream_runs where id = '00000000-0000-0000-0000-0000000000d1'), null, 'a run is not from a monthly amount unless it says so');
select throws_ok($$ update docs.dream_runs set monthly_documents = -1 $$, '23514', null, 'a run cannot give documents back');

select * from finish();
rollback;
