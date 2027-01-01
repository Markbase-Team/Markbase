-- Credit for Markbase's own agent (20270101010000_agent_top_ups.sql).
--
-- Run: `supabase test db` (local stack, all migrations applied).

begin;
select * from no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'olga@test.local', 'authenticated', 'authenticated');

set local role service_role;

create function pg_temp.take(n integer, rate numeric, most_today numeric default 1000000)
returns table (outcome text, granted numeric, paying boolean) language sql as $$
  select * from docs.take_hosted_request(('00000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
    '00000000-0000-0000-0000-0000000000a1', null, null, 'k', 2, 1, most_today, 0.3, 0.1, rate)
$$;
create function pg_temp.finish(cost numeric, paid numeric) returns void language sql as $$
  update docs.hosted_requests set ended_at = now(), cost = $1, paid = $2 where ended_at is null
$$;
create function pg_temp.balance() returns numeric language sql as $$
  select balance from docs.hosted_standing('00000000-0000-0000-0000-0000000000a1')
$$;

-- What the code before this calls still answers.
select results_eq(
  $$ select outcome, granted from docs.take_hosted_request(
       request => '00000000-0000-0000-0000-000000000001', person => '00000000-0000-0000-0000-0000000000a1', vault => null, chat => null,
       key_hash => 'k', most_requests => 2, most_spent => 1, most_today => 1000000, hold => 0.3, least_hold => 0.1) $$,
  $$ values ('taken', 0.3) $$, 'without a rate it gives a free request');
select pg_temp.finish(0.05, null);

insert into docs.agent_top_ups (session, payment, owner_id, amount, live) values ('s1', 'p1', '00000000-0000-0000-0000-0000000000a1', 0.5, true);
select is(pg_temp.balance(), 0.5, 'what was bought is the balance');
select throws_ok($$ insert into docs.agent_top_ups (session, owner_id, amount, live) values ('s1', '00000000-0000-0000-0000-0000000000a1', 5, true) $$, '23505', null, 'a payment counts once');
select throws_ok($$ update docs.agent_top_ups set returned = 0.6 $$, '23514', null, 'no more is taken back than was given');

select results_eq($$ select * from pg_temp.take(2, 1.25) $$, $$ values ('taken', 0.3, false) $$, 'the free ones come first');
select pg_temp.finish(0.05, null);
select is(pg_temp.balance(), 0.5, 'a free one takes nothing');
select results_eq($$ select outcome, paying from pg_temp.take(3, null) $$, $$ values ('used', false) $$, 'without a rate nothing is paid');

select results_eq($$ select * from pg_temp.take(3, 1.25) $$, $$ values ('taken', 0.3, true) $$, 'then the balance pays');
select is(pg_temp.balance(), 0.125, 'what it may cost is held, at the rate');
select results_eq($$ select outcome from pg_temp.take(4, 1.25) $$, $$ values ('running') $$, 'one at a time');
select pg_temp.finish(0.04, 0.05);
select is(pg_temp.balance(), 0.45, 'it takes what it cost, at the rate');
select results_eq(
  $$ select used, spent, today from docs.hosted_standing('00000000-0000-0000-0000-0000000000a1') $$,
  $$ values (2, 0.10, 0.10) $$, 'a paid one is not a free one, nor in the free limits');

select results_eq($$ select outcome, paying from pg_temp.take(4, 1.25, 0) $$, $$ values ('taken', true) $$, 'the limit of the day is for the free ones');
update docs.hosted_requests set started_at = now() - interval '7 minutes' where ended_at is null;
select is(pg_temp.balance(), 0.45, 'one that never ended is not theirs to pay for');

update docs.agent_top_ups set returned = 0.35;
select results_eq($$ select * from pg_temp.take(5, 1.25) $$, $$ values ('used', 0::numeric, false) $$, 'too little is left for a request');

set local role authenticated;
select throws_ok('select * from docs.agent_top_ups', '42501', null, 'nobody reads the payments with a public key');
select throws_ok($$ select * from docs.hosted_standing('00000000-0000-0000-0000-0000000000a1') $$, '42501', null, 'nor asks for a balance');

reset role;
select * from finish();
rollback;
