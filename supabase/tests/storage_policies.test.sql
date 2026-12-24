-- What the public key (anon) and a signed-in session (authenticated) can do
-- with files. Run: `supabase test db` (local stack, all migrations applied).
begin;
select * from no_plan();

select is_empty(
  $$ select policyname from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and roles && array['anon', 'public']::name[] $$,
  'no storage policy admits a visitor');

insert into storage.objects (bucket_id, name) values
  ('ticket-images', 'probe/a.png'), ('reader-pdfs', 'probe/a.pdf'), ('vault-assets', 'probe/a');

set local role anon;
select is((select count(*) from storage.objects), 0::bigint, 'a visitor lists no files');
select throws_ok(format('insert into storage.objects (bucket_id, name) values (%L, %L)', b, 'probe/anon'),
  '42501', null, format('a visitor cannot upload to %s', b))
from unnest(array['ticket-images', 'reader-pdfs', 'vault-assets']) as b;
reset role;

set local role authenticated;
select is((select count(*) from storage.objects), 0::bigint, 'a signed-in session lists no files');
select lives_ok(format('insert into storage.objects (bucket_id, name) values (%L, %L)', b, 'probe/user'),
  format('a signed-in session uploads to %s', b))
from unnest(array['ticket-images', 'reader-pdfs']) as b;
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('vault-assets', 'probe/user') $$,
  '42501', null, 'vault files are uploaded through the API only');
reset role;

select * from finish();
rollback;
