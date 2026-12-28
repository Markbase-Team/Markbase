-- How many API requests an account's keys make in a day, for its owner to see
-- on the Developer page.
--
-- Adds only, and no code reads it yet. It fills from the requests that are
-- already counted for the free limits (20261228050000_free_limits.sql), so
-- there is one place that counts.

-- A key's requests in one UTC day. It stays when the key is removed, so a day's
-- total does not shrink: key_id names a key that may be gone.
create table public.api_usage (
  owner_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  key_id uuid not null,
  used bigint not null,
  primary key (owner_id, day, key_id)
);
alter table public.api_usage enable row level security;
revoke all on table public.api_usage from public, anon, authenticated;
grant select, insert, update, delete on table public.api_usage to service_role;

-- As before, and what is counted as `api` also goes to that day's total. The
-- apps' own requests (`app`) are not the owner's use of the API.
create or replace function public.count_key_requests(key uuid, what text, this_minute bigint, n integer) returns integer language sql set search_path = '' as $$
  insert into public.api_usage as u (owner_id, day, key_id, used)
  select k.owner_id, date '1970-01-01' + (this_minute / 1440)::integer, k.id, n
  from public.api_keys k
  where k.id = key and k.owner_id is not null and what = 'api'
  on conflict (owner_id, day, key_id) do update set used = u.used + excluded.used;

  insert into public.api_key_requests as r (key_id, kind, minute, used)
  values (key, what, this_minute, n)
  on conflict (key_id, kind) do update
    set used = case when r.minute >= excluded.minute then r.used + excluded.used else excluded.used end,
        minute = greatest(r.minute, excluded.minute)
  returning used;
$$;
