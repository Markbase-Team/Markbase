-- Accounts a partner sent us.
--
-- A partner (Hirey, first) shares a tagged link, markbase.so/?utm_source=hirey.
-- The sign-up source cookie keeps the tag, and when that browser turns into a
-- NEW account the server writes a row here: the OAuth callback, or
-- POST /api/signup-source after an email sign-up. One row per account,
-- written once; an existing account that opens the link gets none.
--
-- The row is the account's perk, not analytics (signup_sources is that): the
-- dashboard shows a partner's account its perk, and the sync engine will let
-- it sync that partner's allowance of files (@markbase/shared/partners holds
-- the allowance, so changing it needs no migration).
--
-- The table is the API's alone, like signup_sources: the server reads and
-- writes it with the secret key, and no browser key can list who came from where.
create table public.partner_signups (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  partner    text not null check (partner ~ '^[a-z][a-z0-9-]*$'),
  created_at timestamptz not null default now()
);

alter table public.partner_signups enable row level security;

revoke all on public.partner_signups from public, anon, authenticated;
grant select, insert, update, delete on public.partner_signups to service_role;
