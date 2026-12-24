-- Vaults with more than one person in them.
--
-- A vault is personal, one person's, or a team's. In a team vault everyone in
-- it can open and edit what is in the Knowledge folder and what the dream
-- wrote. Everything else is its author's alone, the vault's owner included: a
-- file nobody has put anywhere is private, so nothing is shared by accident.
--
-- docs.doc_access is the one answer to "who else may open this document". It
-- is worked out from where the document is and who is in its vault, not kept
-- beside them, so a document moved to Private, or a person who leaves, is out
-- at once. Every function here that asked docs.members now asks it, and the
-- API does too, once its code ships after this.
--
-- Adds only. Every vault that is there stays personal and nothing changes
-- until the first one is made a team's.

alter table docs.vaults
  add column kind text not null default 'personal' constraint vaults_kind check (kind in ('personal', 'team'));

-- Everyone in a team vault but its owner.
create table docs.vault_members (
  vault_id   uuid not null references docs.vaults (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (vault_id, user_id)
);
create index vault_members_user on docs.vault_members (user_id);

-- An invite is for one address: the link alone lets nobody in.
create table docs.vault_invites (
  id          uuid primary key default gen_random_uuid(),
  vault_id    uuid not null references docs.vaults (id) on delete cascade,
  email       text not null check (email = lower(btrim(email)) and email <> ''),
  token       text not null unique,
  invited_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null
);
create unique index vault_invites_waiting on docs.vault_invites (vault_id, email) where accepted_at is null;
create index vault_invites_invited_by on docs.vault_invites (invited_by);
create index vault_invites_accepted_by on docs.vault_invites (accepted_by);

alter table docs.vault_members enable row level security;
alter table docs.vault_invites enable row level security;
revoke all on table docs.vault_members, docs.vault_invites from public, anon, authenticated;
grant all on table docs.vault_members, docs.vault_invites to service_role;

-- An image's bytes are stored under the vault it was uploaded to. When its
-- owner takes it along to another vault they stay there, and this says where.
-- Null: under the image's own vault, as every one is today.
alter table docs.assets add column stored_in uuid;

-- Is a document at this path everyone's in a team vault? The same rule as
-- inKnowledge() in packages/shared/src/docs/knowledge.ts, for a team. A path
-- that is not written the way the API writes it is private, and a page of the
-- dream's in Private is, however that is written.
create function docs.shared_in_team(path text, is_dream boolean)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(path, '') like 'Knowledge/%'
      or (is_dream and lower(regexp_replace(replace(coalesce(path, ''), '\', '/'), '^(\.?/)+', '')) not like 'private/%');
$$;

-- Who may open a document besides its author, and what they may do: because it
-- was shared with them by itself ('share'), or because they are in the team
-- whose vault it is in ('team'). A person can have a row for each: the highest
-- counts.
create view docs.doc_access with (security_invoker = true) as
  select m.doc_id, m.user_id, m.capability, 'share'::text as through from docs.members m
  union all
  select d.id, p.user_id, p.capability, 'team'::text
  from (
    select vm.vault_id, vm.user_id, 'editor'::text as capability from docs.vault_members vm
    union all
    select o.id, o.owner_id, 'owner'::text from docs.vaults o
  ) p
  join docs.vaults v on v.id = p.vault_id and v.kind = 'team'
  join docs.documents d on d.vault_id = v.id and d.owner_id <> p.user_id
  -- A second tab has no path of its own. It is where its document is: the tab
  -- made first (packages/shared/src/docs/tab-group.ts). One left behind when
  -- its document went to another vault is nowhere, so private.
  cross join lateral (
    select t.path, t.is_dream from docs.documents t
    where t.tab_group_id = d.tab_group_id and t.vault_id = d.vault_id
    order by t.deleted_at is not null, t.created_at, t.position, t.id
    limit 1
  ) place
  where docs.shared_in_team(place.path, place.is_dream);

revoke all on table docs.doc_access from public, anon, authenticated;
grant select on table docs.doc_access to service_role;

-- The documents a person can open. In one vault, that is their own and what is
-- its team's: one shared with them by itself is in "Shared with me" instead,
-- because it can be in its author's Private folder.
create function docs.visible_documents(me uuid, vault uuid default null)
returns setof docs.documents language sql stable security invoker set search_path = '' as $$
  select d.* from docs.documents d
   where d.owner_id = me and (vault is null or d.vault_id = vault)
  union all
  select d.* from docs.documents d
   where d.owner_id <> me and (vault is null or d.vault_id = vault)
     and d.id in (select a.doc_id from docs.doc_access a where a.user_id = me and (vault is null or a.through = 'team'));
$$;

-- ---------------------------------------------------------------------------
-- The three functions that asked docs.members.

create or replace function docs.crdt_topic_capability(topic text)
returns text
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select case
    when d.owner_id = auth.uid() then 'owner'
    else (
      select a.capability from docs.doc_access a
      where a.doc_id = d.id and a.user_id = auth.uid()
      order by array_position(array['owner', 'editor', 'commenter', 'viewer'], a.capability)
      limit 1
    )
  end
  from docs.documents d
  where d.id = docs.crdt_topic_doc(topic)
    and d.deleted_at is null;
$$;

create or replace function docs.crdt_changes(
  p_user uuid,
  p_since timestamptz,
  p_vault uuid default null,
  p_shared boolean default false
)
returns table (doc_id uuid, version bigint, updated_at timestamptz)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select c.doc_id, c.version, c.updated_at
  from docs.doc_crdt c
  join docs.documents d on d.id = c.doc_id
  where c.updated_at > p_since
    and d.deleted_at is null
    and case
      when p_shared then
        d.owner_id <> p_user
        and exists (select 1 from docs.doc_access a where a.doc_id = d.id and a.user_id = p_user and a.through = 'share')
        and not exists (select 1 from docs.doc_access a where a.doc_id = d.id and a.user_id = p_user and a.through = 'team')
      else
        (p_vault is null or d.vault_id = p_vault)
        and (
          d.owner_id = p_user
          or exists (
            select 1 from docs.doc_access a
            where a.doc_id = d.id and a.user_id = p_user and (p_vault is null or a.through = 'team')
          )
        )
    end
  order by c.updated_at
  limit 500;
$$;

create or replace function docs.query_documents(me uuid, contains jsonb, max_rows integer default 1000, vault uuid default null)
returns table (
  id uuid,
  title text,
  path text,
  vault_id uuid,
  owner_id uuid,
  updated_at timestamptz,
  properties jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select d.id, d.title, d.path, d.vault_id, d.owner_id, d.updated_at, d.properties
    from docs.documents d
   where d.deleted_at is null
     and d.properties @> coalesce(contains, '{}'::jsonb)
     and (vault is null or d.vault_id = vault)
     and (d.path is null or d.path not like '.markbase/%')
     and (d.owner_id = me or exists (select 1 from docs.doc_access a where a.doc_id = d.id and a.user_id = me))
   order by d.updated_at desc
   limit greatest(1, least(max_rows, 5000));
$$;

-- ---------------------------------------------------------------------------
-- The changes that must happen whole or not at all.

-- Make a personal vault a team's. `share` is what the owner chose to share,
-- [{"id", "from", "to"}]: each goes to its new path in Knowledge, unless it
-- was moved since they chose. What else is under Knowledge goes to Private,
-- in the trash or not, so what they chose is all that is shared. The old
-- dream pages become the owner's own files: even an older version of one can
-- quote a file that was not chosen. Returns the vault's project in Zeroth,
-- for the caller to delete, or null. The dream starts again from nothing.
create function docs.make_team_vault(vault uuid, owner uuid, share jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  project uuid;
begin
  perform 1 from docs.vaults v where v.id = vault and v.owner_id = owner and v.kind = 'personal' for update;
  if not found then
    raise exception 'Not a personal vault of theirs' using errcode = 'P0002';
  end if;

  -- A run's pages may be being saved right now, and quote anything.
  if exists (select 1 from docs.dreams r where r.vault_id = vault and r.run_id is not null) then
    raise exception 'Its dream is running' using errcode = '55006';
  end if;

  update docs.documents d
     set is_dream = false, dream_page_id = null,
         path = 'Private/Old dream pages/' || regexp_replace(coalesce(d.path, d.id || '.md'), '^(dream|Knowledge|[Pp]rivate)/', '')
   where d.vault_id = vault and d.is_dream;

  update docs.documents d
     set path = 'Private/' || d.path
   where d.vault_id = vault and d.path like 'Knowledge/%'
     and not exists (
       select 1 from jsonb_to_recordset(share) as s (id uuid, "from" text)
       where s.id = d.id and d.deleted_at is null and d.path is not distinct from s."from"
     );

  update docs.documents d
     set path = s."to"
    from jsonb_to_recordset(share) as s (id uuid, "from" text, "to" text)
   where d.id = s.id and d.vault_id = vault and d.owner_id = owner and d.deleted_at is null
     and d.path is not distinct from s."from" and s."to" like 'Knowledge/%';

  delete from docs.dreams r where r.vault_id = vault returning r.project_id into project;
  update docs.vaults v set kind = 'team', updated_at = now() where v.id = vault;
  return project;
end;
$$;

-- Make a team vault with nobody else in it its owner's own again. What was
-- private stays out of the dream: a file that is nowhere goes to Private.
create function docs.make_personal_vault(vault uuid, owner uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from docs.vaults v where v.id = vault and v.owner_id = owner and v.kind = 'team' for update;
  if not found then
    raise exception 'Not a team vault of theirs' using errcode = 'P0002';
  end if;
  if exists (select 1 from docs.vault_members m where m.vault_id = vault) then
    raise exception 'Someone else is in the vault' using errcode = '23503';
  end if;
  delete from docs.vault_invites i where i.vault_id = vault and i.accepted_at is null;
  update docs.documents d
     set path = 'Private/' || coalesce(d.path, coalesce(nullif(btrim(regexp_replace(d.title, '[/\\:*?"<>|]+', '-', 'g')), ''), 'untitled') || '.md')
   where d.vault_id = vault and not d.is_dream
     and coalesce(d.path, '') not like 'Knowledge/%' and coalesce(d.path, '') not like 'dream/%'
     and lower(coalesce(d.path, '')) not like 'private/%';
  update docs.vaults v set kind = 'personal', updated_at = now() where v.id = vault;
end;
$$;

-- Let the person an invite is for into its vault. Null when the link is not
-- one, is used or too old, or is for another address.
create function docs.accept_vault_invite(invite text, member uuid, member_email text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  joined uuid;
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
     and i.email = lower(btrim(member_email));
  if not found then
    return null;
  end if;
  insert into docs.vault_members (vault_id, user_id)
  select v.id, member from docs.vaults v where v.id = joined and v.owner_id <> member
  on conflict do nothing;
  return joined;
end;
$$;

-- A person's private files in a vault go home: to their own oldest vault, made
-- if they have none, and are private there. The images they uploaded go along,
-- at the same path, or in Private when something else is at it, and under a
-- name of their own when that is taken too. The vault keeps its row of each: the
-- API, which can tell which ones the documents they shared show, gives those to
-- the vault's owner and drops the rest.
create function docs.send_private_home(vault uuid, member uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  home uuid;
  gone uuid[];
begin
  select array_agg(d.id) into gone
    from docs.documents d
    cross join lateral (
      select t.path, t.is_dream from docs.documents t
      where t.tab_group_id = d.tab_group_id and t.vault_id = d.vault_id
      order by t.deleted_at is not null, t.created_at, t.position, t.id
      limit 1
    ) place
   where d.vault_id = vault and d.owner_id = member and not docs.shared_in_team(place.path, place.is_dream);
  if gone is null and not exists (select 1 from docs.assets a where a.vault_id = vault and a.owner_id = member) then
    return;
  end if;
  select v.id into home from docs.vaults v where v.owner_id = member and v.id <> vault order by v.created_at, v.id limit 1;
  if home is null then
    insert into docs.vaults (name, owner_id) values ('My Vault', member) returning id into home;
  end if;
  update docs.documents d
     set vault_id = home,
         path = case
           when lower(coalesce(d.path, '')) like 'private/%' then d.path
           else 'Private/' || coalesce(d.path, coalesce(nullif(btrim(regexp_replace(d.title, '[/\\:*?"<>|]+', '-', 'g')), ''), 'untitled') || '.md')
         end
   where d.id = any (gone);

  insert into docs.assets (vault_id, path, sha256, size_bytes, content_type, owner_id, stored_in)
  select home, free.path, a.sha256, a.size_bytes, a.content_type, member, coalesce(a.stored_in, a.vault_id)
    from docs.assets a
    cross join lateral (
      select p.path from (values
        (1, a.path),
        (2, 'Private/' || a.path),
        (3, 'Private/' || regexp_replace(a.path, '(\.[^./]*)?$', '-' || left(a.id::text, 8) || '\1'))
      ) p (nth, path)
      where p.nth = 3
         or not exists (select 1 from docs.assets h where h.vault_id = home and h.path = p.path and h.sha256 <> a.sha256)
            and (p.nth = 1 or not exists (select 1 from docs.assets o where o.vault_id = vault and o.owner_id = member and o.path = p.path))
      order by p.nth
      limit 1
    ) free
   where a.vault_id = vault and a.owner_id = member
  on conflict (vault_id, path) do nothing;
end;
$$;

-- Take a person out of a vault. What they shared stays with the team, as the
-- owner's. What was private goes with them. The ways back in close: the share
-- links they made to what stays, a share of it they gave themselves, and an
-- invite still waiting at an address they came in by.
create function docs.remove_vault_member(vault uuid, member uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  keeper uuid;
begin
  select v.owner_id into keeper from docs.vaults v where v.id = vault for update;
  delete from docs.vault_members m where m.vault_id = vault and m.user_id = member;
  if not found then
    return;
  end if;
  delete from docs.vault_invites i
   where i.vault_id = vault and i.accepted_at is null
     and i.email in (select u.email from docs.vault_invites u where u.vault_id = vault and u.accepted_by = member);
  perform docs.send_private_home(vault, member);
  update docs.links l set revoked_at = now()
    from docs.documents d
   where d.id = l.doc_id and d.vault_id = vault and l.revoked_at is null
     and (l.created_by = member or (l.created_by is null and d.owner_id = member));
  delete from docs.members m using docs.documents d
   where d.id = m.doc_id and d.vault_id = vault and d.owner_id = member and m.user_id = member;
  update docs.documents d set owner_id = keeper where d.vault_id = vault and d.owner_id = member;
end;
$$;

-- A vault that is deleted takes the documents in it along. Not the ones its owner could not even open.
create function docs.vault_deleted() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  perform docs.send_private_home(old.id, m.user_id) from docs.vault_members m where m.vault_id = old.id;
  return old;
end;
$$;
create trigger vault_deleted before delete on docs.vaults
  for each row when (old.kind = 'team') execute function docs.vault_deleted();

revoke all on function
  docs.shared_in_team(text, boolean), docs.make_team_vault(uuid, uuid, jsonb), docs.make_personal_vault(uuid, uuid),
  docs.accept_vault_invite(text, uuid, text), docs.remove_vault_member(uuid, uuid),
  docs.visible_documents(uuid, uuid), docs.send_private_home(uuid, uuid), docs.vault_deleted()
  from public, anon, authenticated;
grant execute on function
  docs.shared_in_team(text, boolean), docs.make_team_vault(uuid, uuid, jsonb), docs.make_personal_vault(uuid, uuid),
  docs.accept_vault_invite(text, uuid, text), docs.remove_vault_member(uuid, uuid),
  docs.visible_documents(uuid, uuid), docs.send_private_home(uuid, uuid), docs.vault_deleted()
  to service_role;
