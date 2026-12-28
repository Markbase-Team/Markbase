-- What the free limits are counted from (20261228050000_free_limits.sql).
--
-- Run: `supabase test db` (local stack, all migrations applied).

begin;
select * from no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'olga@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a2', 'tim@test.local', 'authenticated', 'authenticated');
insert into docs.vaults (id, name, owner_id) values
  ('00000000-0000-0000-0000-0000000000f1', 'Work', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f2', 'Home', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f3', 'Tim''s', '00000000-0000-0000-0000-0000000000a2');
insert into docs.documents (title, owner_id, vault_id, is_dream, dream_page_id, deleted_at) values
  ('Mine', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', false, null, null),
  ('Mine, other vault', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f2', false, null, null),
  ('Tim''s in my vault', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000f1', false, null, null),
  ('Trashed', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', false, null, now()),
  ('A dream''s', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000f1', true, 'p1', null),
  ('Tim''s own', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000f3', false, null, null);
insert into docs.assets (vault_id, path, sha256, size_bytes, owner_id) values
  ('00000000-0000-0000-0000-0000000000f1', 'a.png', 'a', 100, '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f2', 'b.png', 'b', 20, '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f1', 'c.png', 'c', 3, '00000000-0000-0000-0000-0000000000a2');
insert into public.api_keys (id, name, key_prefix, key_hash, owner_id) values
  ('00000000-0000-0000-0000-0000000000e1', 'k', 'jsk_k', 'hash-k', '00000000-0000-0000-0000-0000000000a1');

set local role service_role;

select results_eq(
  $$ select owner_id, documents, bytes from docs.held_by_owner('00000000-0000-0000-0000-0000000000f2') $$,
  $$ values ('00000000-0000-0000-0000-0000000000a1'::uuid, 3::bigint, 123::bigint) $$,
  'what is in any of the owner''s vaults counts, whoever made it; not the trash, nor a dream''s pages');
select results_eq(
  $$ select documents, bytes from docs.held_by_owner('00000000-0000-0000-0000-0000000000f3') $$,
  $$ values (1::bigint, 0::bigint) $$, 'an owner with no files holds 0 bytes');
select is_empty($$ select * from docs.held_by_owner(gen_random_uuid()) $$, 'no vault, no answer');

select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'api', 100, 10), 10, 'a key''s first requests');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'api', 100, 10), 20, 'more in the same minute add up');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'app', 100, 5), 5, 'each kind has a count of its own');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'api', 101, 1), 1, 'a new minute starts over');
select is(public.count_key_requests('00000000-0000-0000-0000-0000000000e1', 'api', 100, 1), 2, 'a server a minute behind cannot start the old minute again');

reset role;
select ok(not has_function_privilege(r, 'docs.held_by_owner(uuid)', 'execute'), r || ' cannot ask what an owner holds')
  from unnest(array['anon', 'authenticated']) r;
select ok(not has_function_privilege(r, 'public.count_key_requests(uuid, text, bigint, integer)', 'execute'), r || ' cannot count requests')
  from unnest(array['anon', 'authenticated']) r;
select ok(not has_table_privilege(r, 'public.api_key_requests', 'select,insert,update,delete'), r || ' cannot touch the counts')
  from unnest(array['anon', 'authenticated']) r;

select * from finish();
rollback;
