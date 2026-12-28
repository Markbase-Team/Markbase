-- Which email domains may not make an account. A throwaway inbox
-- (mailinator.com) is how a script makes accounts by the dozen, and nobody can
-- be reached at one later.
--
-- Supabase Auth asks refuse_disposable_signup before it creates a user, once
-- the "Before User Created" hook is turned on in the project (SELF-HOSTING.md,
-- "Throwaway email addresses"). Until then nothing here has an effect. The
-- check is there and not in the web form because the browser signs up with
-- Supabase directly: a script would never load the form.
--
-- Two kinds of row. `list` rows are the public list of disposable domains,
-- replaced whole each week by GET /api/cron/signup-domains. `manual` rows are
-- ours, and the refresh never touches them:
--
--   -- refuse one more domain (and its subdomains)
--   insert into public.signup_domains (domain, blocked, source) values ('example.org', true, 'manual')
--     on conflict (domain) do update set blocked = excluded.blocked, source = excluded.source;
--   -- let one in that the list refuses: the same with blocked = false

create table public.signup_domains (
  domain text primary key check (domain = lower(domain) and domain ~ '^[^\s@.]+(\.[^\s@.]+)+$'),
  blocked boolean not null default true,
  source text not null default 'manual' check (source in ('list', 'manual')),
  created_at timestamptz not null default now()
);

alter table public.signup_domains enable row level security;
revoke all on public.signup_domains from public, anon, authenticated;
grant select, insert, update, delete on public.signup_domains to service_role;
-- The role Supabase Auth runs a hook as.
grant select on public.signup_domains to supabase_auth_admin;
create policy "auth reads the domains" on public.signup_domains for select to supabase_auth_admin using (true);

-- Refused from the first day, before the first refresh.
insert into public.signup_domains (domain) values ('mailinator.com');

-- The hook. The nearest row decides: for a@x.mail.example.org it looks for
-- x.mail.example.org, then mail.example.org, then example.org. No row, or no
-- email (a phone sign-up), lets the account be made.
create function public.refuse_disposable_signup(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  labels text[] := string_to_array(
    rtrim(lower(split_part(coalesce(event->'user'->>'email', ''), '@', -1)), '.'), '.');
  refused boolean;
begin
  select d.blocked into refused
  from generate_subscripts(labels, 1) as i
  join public.signup_domains d on d.domain = array_to_string(labels[i:], '.')
  order by i
  limit 1;

  if refused then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Temporary email addresses cannot be used here. Sign up with your regular email.'));
  end if;
  return '{}'::jsonb;
end;
$$;

revoke execute on function public.refuse_disposable_signup(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.refuse_disposable_signup(jsonb) to supabase_auth_admin;

-- The weekly refresh, in one transaction, so a sign-up never meets half a
-- list. A domain with a manual row keeps it. Returns how many the list holds.
create function public.replace_listed_signup_domains(domains text[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  listed integer;
begin
  delete from public.signup_domains where source = 'list';
  insert into public.signup_domains (domain, blocked, source)
    select distinct d, true, 'list' from unnest(domains) as d
    on conflict (domain) do nothing;
  get diagnostics listed = row_count;
  return listed;
end;
$$;

revoke execute on function public.replace_listed_signup_domains(text[]) from public, anon, authenticated;
grant execute on function public.replace_listed_signup_domains(text[]) to service_role;
