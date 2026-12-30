-- How many templates a day the server writes (20261230100000_template_drafts.sql).
--
-- Run: `supabase test db` (local stack, all migrations applied).

begin;
select * from no_plan();

delete from docs.template_drafts;
insert into auth.users (id, email) values
  ('d0000000-0000-4000-8000-000000000001', 'drafts-1@example.com'),
  ('d0000000-0000-4000-8000-000000000002', 'drafts-2@example.com');
create function pg_temp.may(n integer) returns boolean language sql as $$
  select docs.may_draft_template(('d0000000-0000-4000-8000-00000000000' || n)::uuid, 2, 3);
$$;

select is(array[pg_temp.may(1), pg_temp.may(1), pg_temp.may(1)], array[true, true, false], 'an account has its own limit');
select is(array[pg_temp.may(2), pg_temp.may(2)], array[true, false], 'and everyone has one together');
select is((select used from docs.template_drafts where user_id is null), 3, 'one refused for its account is not counted for everyone');
select ok(not has_function_privilege('authenticated', 'docs.may_draft_template(uuid, integer, integer)', 'execute'), 'only the server may ask');
select ok(not has_table_privilege('anon', 'docs.template_drafts', 'select'), 'and only it reads the counts');

select * from finish();
rollback;
