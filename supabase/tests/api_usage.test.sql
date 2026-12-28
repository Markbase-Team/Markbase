-- An account's API requests by day (20261228070000_api_usage.sql).
--
-- Run: `supabase test db` (local stack, all migrations applied).

begin;
select * from no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'olga@test.local', 'authenticated', 'authenticated');
insert into public.api_keys (id, name, key_prefix, key_hash, owner_id) values
  ('00000000-0000-0000-0000-0000000000e1', 'one', 'jsk_1', 'hash-1', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000e2', 'two', 'jsk_2', 'hash-2', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000e3', 'nobody''s', 'jsk_3', 'hash-3', null);

set local role service_role;

-- 1440 minutes make a day: minute 1439 is the last of January 1, 1970.
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'api', 1439, 10), 10, 'the minute''s count is answered as before');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'api', 1439, 5), 15, 'and adds up in its minute');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'api', 1440, 1), 1, 'and starts over in the next');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e2', 'api', 1440, 7), 7, 'another key has its own');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'app', 1440, 100), 100, 'an app''s requests are counted for the minute');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e3', 'api', 1440, 3), 3, 'a key without an owner is counted for the minute too');

select results_eq(
  $$ select day, key_id, used from public.api_usage where owner_id = '00000000-0000-0000-0000-0000000000a1' order by day, key_id $$,
  $$ values (date '1970-01-01', '00000000-0000-0000-0000-0000000000e1'::uuid, 15::bigint),
            (date '1970-01-02', '00000000-0000-0000-0000-0000000000e1'::uuid, 1::bigint),
            (date '1970-01-02', '00000000-0000-0000-0000-0000000000e2'::uuid, 7::bigint) $$,
  'each key''s days add up, by the day of the minute, without the apps'' requests');

delete from public.api_keys where id = '00000000-0000-0000-0000-0000000000e1';
select is((select sum(used) from public.api_usage where owner_id = '00000000-0000-0000-0000-0000000000a1'), 23::numeric, 'a removed key''s days stay');

reset role;
delete from auth.users where id = '00000000-0000-0000-0000-0000000000a1';
select is((select count(*) from public.api_usage where owner_id = '00000000-0000-0000-0000-0000000000a1'), 0::bigint, 'an account takes its days with it');
select ok(not has_table_privilege(r, 'public.api_usage', 'select,insert,update,delete'), r || ' cannot touch the days')
  from unnest(array['anon', 'authenticated']) r;
select ok(not has_function_privilege(r, 'public.count_key_requests(uuid, text, bigint, integer)', 'execute'), r || ' still cannot count requests')
  from unnest(array['anon', 'authenticated']) r;

select * from finish();
rollback;
