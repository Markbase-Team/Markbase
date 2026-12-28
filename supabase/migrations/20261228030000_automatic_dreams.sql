-- Dreams that start by themselves at night, and the flag that says whose
-- dreams are on.
--
-- Adds only. No code reads any of it yet.

-- On, for a vault whose owner wants it to dream by itself: the time zone whose
-- night it is, like America/Los_Angeles. Null is off. Only a zone that this
-- database knows is let in, so asking for the hour there cannot fail.
alter table docs.dreams add column auto_zone text check (timezone(auto_zone, timestamptz 'epoch') is not null or auto_zone is null);

-- The vaults to dream now, the longest without one first: it is between 2 and
-- 5 at night there, no run is going, none began this night, and files changed
-- since the last. `changed` are the ones that changed last. A vault that never
-- had a dream is not one of them: a person starts the first.
create function docs.dreams_due() returns table (vault_id uuid, changed uuid[]) language sql stable set search_path = '' as $$
  select d.vault_id, news.ids
  from docs.dreams d
  cross join lateral (
    select array_agg(c.doc_id) as ids
    from (
      select x.doc_id from docs.dream_changes x
      -- What a run took and could not finish is not new.
      where x.vault_id = d.vault_id and x.taken is distinct from x.seq
      order by x.seq desc
      limit 500
    ) c
  ) news
  where d.auto_zone is not null
    and d.run_id is null
    and d.started_at < now() - interval '6 hours'
    and extract(hour from now() at time zone d.auto_zone) between 2 and 4
    and news.ids is not null
  order by d.started_at;
$$;
revoke all on function docs.dreams_due from public, anon, authenticated;
grant execute on function docs.dreams_due to service_role;

-- Who has dreams at all, on an instance that can run them. Off for everyone
-- until an account is added, or `enabled` is set for all:
--
--   update public.feature_flags
--     set user_ids = array_append(user_ids, '<account id>'), updated_at = now()
--     where name = 'dreams';
insert into public.feature_flags (name, description)
values ('dreams', 'Dreams, for the vaults of the accounts named here, or of everyone when enabled')
on conflict (name) do nothing;
