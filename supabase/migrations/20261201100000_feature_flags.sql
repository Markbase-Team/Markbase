-- Feature flags: a feature that is built and shipped, but shown only to the
-- people a row here names, or to everyone once the row is turned on.
--
-- The build decides what a release contains (packages/*/markbase.json). A flag
-- decides who sees a part of it while it is being tried out, without a deploy:
-- turn `enabled` on and everyone has it; leave it off and add people's ids to
-- `user_ids` to let them try it first. A name the app does not know is ignored,
-- and a name the app knows with no row is off.
--
-- The row is the API's alone, like instance_settings: the server reads it with
-- the secret key and answers GET /api/v1/me/flags with the flags that are on
-- for the caller. No browser key can see who else has a flag.
create table public.feature_flags (
  name        text primary key check (name ~ '^[a-z][a-z0-9-]*$'),
  enabled     boolean not null default false,
  user_ids    uuid[] not null default '{}',
  description text,
  updated_at  timestamptz not null default now()
);

alter table public.feature_flags enable row level security;

revoke all on public.feature_flags from public, anon, authenticated;
grant select, insert, update, delete on public.feature_flags to service_role;

-- The Connections page (GitHub and Grafana OnCall per vault): off for everyone
-- until it has been tried. To try it yourself:
--   update public.feature_flags
--      set user_ids = array_append(user_ids, (select id from auth.users where email = '<you>'))
--    where name = 'connections';
insert into public.feature_flags (name, description)
values ('connections', 'The Connections page: GitHub and Grafana OnCall, per vault');
