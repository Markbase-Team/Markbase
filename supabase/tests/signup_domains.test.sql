-- Who may not make an account: the function Supabase Auth asks before it
-- creates a user, and the weekly refresh of the list behind it.
begin;
select plan(27);

create function pg_temp.refused(email text) returns boolean language sql as
  $$ select public.refuse_disposable_signup(jsonb_build_object('user', jsonb_build_object('email', email))) ? 'error' $$;

insert into public.signup_domains (domain, blocked) values ('blocked.test', true), ('ok.blocked.test', false);

select is(pg_temp.refused('a@mailinator.com'), true, 'mailinator.com is refused from the start');
select is(pg_temp.refused('A@Mailinator.COM'), true, 'whatever the case');
select is(pg_temp.refused('a@mailinator.com.'), true, 'and with a trailing dot');
select is(pg_temp.refused('a@x.y.mailinator.com'), true, 'a subdomain of a refused domain is refused');
select is(pg_temp.refused('a@notblocked.test'), false, 'a domain that only ends the same is not');
select is(pg_temp.refused('mailinator.com@gmail.com'), false, 'nor one named before the @');
select is(pg_temp.refused('a@gmail.com'), false, 'an ordinary address is let in');
select is(pg_temp.refused('a@ok.blocked.test'), false, 'the nearest row decides: a subdomain let in');
select is(pg_temp.refused('a@x.ok.blocked.test'), false, 'and what is under it');
select is(pg_temp.refused('a@other.blocked.test'), true, 'while its siblings are refused');
select is(pg_temp.refused(''), false, 'no address (a phone sign-up) is let in');
select is(public.refuse_disposable_signup('{}'::jsonb), '{}'::jsonb, 'an event without a user is let in');
select is(
  public.refuse_disposable_signup('{"user":{"email":"a@mailinator.com"}}')->'error'->>'http_code', '403',
  'a refusal carries a status');

select is(public.replace_listed_signup_domains(array['one.test', 'two.test', 'two.test', 'ok.blocked.test']), 2,
  'a refresh adds each new domain once, and none that has a manual row');
select is(pg_temp.refused('a@one.test'), true, 'a listed domain is refused');
select is(pg_temp.refused('a@ok.blocked.test'), false, 'a manual row outlives a list that disagrees');
select is(public.replace_listed_signup_domains(array['two.test']), 1, 'the next refresh replaces the list');
select is(pg_temp.refused('a@one.test'), false, 'a domain that left the list is let in again');
select is(pg_temp.refused('a@mailinator.com'), true, 'manual rows stay');

select is(has_table_privilege(r, 'public.signup_domains', 'SELECT'), false, format('%s cannot read the domains', r))
from unnest(array['anon', 'authenticated']) as r;
select is(has_function_privilege(r, 'public.replace_listed_signup_domains(text[])', 'EXECUTE'), false,
  format('%s cannot replace the list', r))
from unnest(array['anon', 'authenticated']) as r;
select is(has_function_privilege('service_role', 'public.replace_listed_signup_domains(text[])', 'EXECUTE'), true,
  'the API can');

-- Supabase Auth runs the hook as its own role, which needs all three.
select is(has_function_privilege('supabase_auth_admin', 'public.refuse_disposable_signup(jsonb)', 'EXECUTE'), true,
  'Supabase Auth can ask');
select is(has_table_privilege('supabase_auth_admin', 'public.signup_domains', 'SELECT'), true,
  'and read the domains');
select is((select roles::text[] from pg_policies where tablename = 'signup_domains'), array['supabase_auth_admin'],
  'past row security, which lets in no one else');

select * from finish();
rollback;
