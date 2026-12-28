-- What the free limits (@markbase/shared/limits) are counted from: how much an
-- account holds, and how many requests a key has made this minute.
--
-- Adds only. No code reads any of it yet, and no number is here: the limits
-- themselves are in the code.

-- What the owner of a vault holds, in all the vaults they own: documents that
-- are not in the trash and that a dream did not write, and the bytes of their
-- images and files.
create function docs.held_by_owner(vault uuid) returns table (owner_id uuid, documents bigint, bytes bigint) language sql stable set search_path = '' as $$
  select v.owner_id,
    (select count(*) from docs.documents d
      join docs.vaults o on o.id = d.vault_id
      where o.owner_id = v.owner_id and d.deleted_at is null and not d.is_dream),
    (select coalesce(sum(a.size_bytes), 0)::bigint from docs.assets a
      join docs.vaults o on o.id = a.vault_id
      where o.owner_id = v.owner_id)
  from docs.vaults v
  where v.id = vault;
$$;
revoke all on function docs.held_by_owner from public, anon, authenticated;
grant execute on function docs.held_by_owner to service_role;

-- The requests a key made in the latest minute it made any. One row for a key
-- and each kind of request that has a limit of its own, written over when a new
-- minute begins, so there is nothing to clean up.
create table public.api_key_requests (
  key_id uuid not null references public.api_keys (id) on delete cascade,
  kind text not null,
  -- Minutes since 1970.
  minute bigint not null,
  used integer not null,
  primary key (key_id, kind)
);
alter table public.api_key_requests enable row level security;
revoke all on table public.api_key_requests from public, anon, authenticated;
grant select, insert, update, delete on table public.api_key_requests to service_role;

-- Add `n` requests to a key's minute, and answer how many it has made in it.
-- A server whose clock is a minute behind adds to the newer minute.
create function public.count_key_requests(key uuid, what text, this_minute bigint, n integer) returns integer language sql set search_path = '' as $$
  insert into public.api_key_requests as r (key_id, kind, minute, used)
  values (key, what, this_minute, n)
  on conflict (key_id, kind) do update
    set used = case when r.minute >= excluded.minute then r.used + excluded.used else excluded.used end,
        minute = greatest(r.minute, excluded.minute)
  returning used;
$$;
revoke all on function public.count_key_requests from public, anon, authenticated;
grant execute on function public.count_key_requests to service_role;

-- The switch that lifts the free limits for the accounts it names. Off for
-- everyone until an account is added:
--
--   update public.feature_flags
--     set user_ids = array_append(user_ids, '<account id>'), updated_at = now()
--     where name = 'higher-limits';
insert into public.feature_flags (name, description)
values ('higher-limits', 'Lifts the free limits on documents, storage and requests for the accounts named here')
on conflict (name) do nothing;
