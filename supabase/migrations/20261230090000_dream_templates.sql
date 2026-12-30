-- Templates: files people lay out in dream/Template for the dream to fill in
-- (packages/shared/src/docs/templates.ts). In a team's vault they are the
-- team's, as the files filled in from them are: everyone can open and edit one.
--
-- Two functions are replaced. No table changes and no row is written.

-- Is a document at this path everyone's in a team vault? The same rule as
-- isPrivate() in packages/shared/src/docs/knowledge.ts, for a team.
create or replace function docs.shared_in_team(path text, is_dream boolean)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(path, '') like 'Knowledge/%'
      or coalesce(path, '') like 'dream/Template/%'
      or (is_dream and lower(regexp_replace(replace(coalesce(path, ''), '\', '/'), '^(\.?/)+', '')) not like 'private/%');
$$;

-- As in 20261224160000_team_vaults.sql, with the templates made private too.
create or replace function docs.make_team_vault(vault uuid, owner uuid, share jsonb)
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

  -- Templates are the team's from now on, and nobody chose to share these.
  update docs.documents d
     set path = 'Private/' || substr(d.path, length('dream/') + 1)
   where d.vault_id = vault and d.path like 'dream/Template/%';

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
