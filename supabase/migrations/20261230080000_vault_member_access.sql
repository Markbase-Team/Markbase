-- What a person may do in a team's vault: edit its shared documents, comment
-- on them, or only read them. Until now everyone could edit, and still can:
-- both columns start at 'editor', and nothing writes another value yet.
--
-- It is about what the team shares. A person's own files in the vault are
-- theirs whatever they may do with the team's.

alter table docs.vault_members
  add column capability text not null default 'editor' check (capability in ('editor', 'commenter', 'viewer'));
-- What the invite gives whoever takes it up.
alter table docs.vault_invites
  add column capability text not null default 'editor' check (capability in ('editor', 'commenter', 'viewer'));

-- As in 20261224160000_team_vaults.sql, but a member has the access they were given.
create or replace view docs.doc_access with (security_invoker = true) as
  select m.doc_id, m.user_id, m.capability, 'share'::text as through from docs.members m
  union all
  select d.id, p.user_id, p.capability, 'team'::text
  from (
    select vm.vault_id, vm.user_id, vm.capability from docs.vault_members vm
    union all
    select o.id, o.owner_id, 'owner'::text from docs.vaults o
  ) p
  join docs.vaults v on v.id = p.vault_id and v.kind = 'team'
  join docs.documents d on d.vault_id = v.id and d.owner_id <> p.user_id
  cross join lateral (
    select t.path, t.is_dream from docs.documents t
    where t.tab_group_id = d.tab_group_id and t.vault_id = d.vault_id
    order by t.deleted_at is not null, t.created_at, t.position, t.id
    limit 1
  ) place
  where docs.shared_in_team(place.path, place.is_dream);

-- As before, and the member gets what the invite gives.
create or replace function docs.accept_vault_invite(invite text, member uuid, member_email text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  joined uuid;
  given text;
begin
  -- The vault first, as the functions above do: it cannot stop being a team's halfway.
  select v.id into joined from docs.vaults v
   where v.kind = 'team' and v.id = (select i.vault_id from docs.vault_invites i where i.token = invite)
     for update;
  if joined is null then
    return null;
  end if;
  update docs.vault_invites i set accepted_at = now(), accepted_by = member
   where i.token = invite and i.accepted_at is null and i.expires_at > now()
     and i.email = lower(btrim(member_email))
  returning i.capability into given;
  if not found then
    return null;
  end if;
  insert into docs.vault_members (vault_id, user_id, capability)
  select v.id, member, given from docs.vaults v where v.id = joined and v.owner_id <> member
  on conflict do nothing;
  return joined;
end;
$$;

-- Putting a file where the team reads it is editing what the team shares, so
-- it takes an editor. Here because documents get a place in more ways than
-- one: made, moved, brought back, synced from a folder. The API asks first and
-- says why; this is what holds if one way in forgets to.
create function docs.sharing_takes_an_editor() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if docs.shared_in_team(new.path, new.is_dream)
     and (tg_op = 'INSERT' or old.vault_id is distinct from new.vault_id or not docs.shared_in_team(old.path, old.is_dream))
     and exists (
       select 1 from docs.vault_members m
        where m.vault_id = new.vault_id and m.user_id = new.owner_id and m.capability <> 'editor')
  then
    raise exception 'only an editor can add to what this vault shares' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger sharing_takes_an_editor before insert or update of path, vault_id, is_dream on docs.documents
  for each row execute function docs.sharing_takes_an_editor();
revoke all on function docs.sharing_takes_an_editor() from public, anon, authenticated;
grant execute on function docs.sharing_takes_an_editor() to service_role;
