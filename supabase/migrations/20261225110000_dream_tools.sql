-- What a run of the dream reads a vault with: what changed since the last
-- run, the folders, and a search that ranks. None of them reads the whole
-- vault, so a run costs what changed and what it chose to open.
--
-- Adds only. No code reads any of it yet.

-- Each file of a vault that has a dream, from when it changed until a run is
-- done with it. A row a file, however often it changes.
create sequence docs.dream_change_seq;
create table docs.dream_changes (
  vault_id uuid not null references docs.dreams (vault_id) on delete cascade,
  -- Not a reference: a document that is gone for good is a change too.
  doc_id   uuid not null,
  -- The dream's own id of the page, when it is one.
  page_id  text,
  -- A new number each time the file changes.
  seq      bigint not null default nextval('docs.dream_change_seq'),
  -- The number it had when the run in progress began. A file that has another by the end changed again.
  taken    bigint,
  primary key (vault_id, doc_id)
);
alter sequence docs.dream_change_seq owned by docs.dream_changes.seq;

create function docs.note_dream_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Gone from a vault: deleted for good, or moved to another one.
  if tg_op <> 'INSERT' and (tg_op = 'DELETE' or old.vault_id is distinct from new.vault_id) then
    insert into docs.dream_changes as c (vault_id, doc_id, page_id)
    select v.vault_id, old.id, old.dream_page_id from docs.dreams v where v.vault_id = old.vault_id
    on conflict (vault_id, doc_id) do update set seq = excluded.seq, page_id = excluded.page_id;
  end if;
  if tg_op = 'DELETE' then
    return null;
  end if;
  insert into docs.dream_changes as c (vault_id, doc_id, page_id)
  select v.vault_id, d.id, d.dream_page_id
  from docs.dreams v join docs.documents d on d.vault_id = v.vault_id
  where v.vault_id = new.vault_id
    -- A second tab has no path of its own: it goes where its document goes.
    and d.tab_group_id = new.tab_group_id
    and (d.id = new.id or (tg_op = 'UPDATE' and (old.path, old.deleted_at) is distinct from (new.path, new.deleted_at)))
  on conflict (vault_id, doc_id) do update set seq = excluded.seq, page_id = excluded.page_id;
  return null;
end;
$$;
create trigger note_dream_change after insert or delete on docs.documents
  for each row execute function docs.note_dream_change();
create trigger note_dream_change_to after update on docs.documents
  for each row when ((old.content, old.title, old.path, old.deleted_at, old.vault_id, old.tab_group_id, old.is_dream, old.dream_page_id)
    is distinct from (new.content, new.title, new.path, new.deleted_at, new.vault_id, new.tab_group_id, new.is_dream, new.dream_page_id))
  execute function docs.note_dream_change();

-- To a vault's first run, every file is new.
create function docs.note_first_dream() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into docs.dream_changes (vault_id, doc_id, page_id)
  select new.vault_id, d.id, d.dream_page_id from docs.documents d where d.vault_id = new.vault_id and d.deleted_at is null
  on conflict do nothing;
  return null;
end;
$$;
create trigger note_first_dream after insert on docs.dreams
  for each row execute function docs.note_first_dream();

-- A dream that is there already gets its list now.
insert into docs.dream_changes (vault_id, doc_id, page_id)
select v.vault_id, d.id, d.dream_page_id from docs.dreams v join docs.documents d on d.vault_id = v.vault_id where d.deleted_at is null;

-- The list as it is now is the next run's.
create function docs.take_dream_changes(vault uuid) returns void language sql set search_path = '' as $$
  update docs.dream_changes set taken = seq where vault_id = vault;
$$;

-- The run is done with its list, but for the files it could not read (`failed`)
-- and the ones that changed since it began.
create function docs.done_dream_changes(vault uuid, failed uuid[]) returns void language sql set search_path = '' as $$
  delete from docs.dream_changes where vault_id = vault and taken = seq and not doc_id = any (failed);
$$;

-- Words of any language, and parts of words, found in one vault without
-- reading every document. The search box asks with the same ilike, so it gets
-- faster too.
create extension if not exists pg_trgm with schema extensions;
create extension if not exists btree_gin with schema extensions;
create index documents_words on docs.documents using gin (vault_id, title extensions.gin_trgm_ops, content extensions.gin_trgm_ops);

-- The documents of a vault that have the most of these words, closest first.
-- A word few documents have counts for more, one in the title counts twice,
-- and a long document has to have more of them. `dream`: only the dream's own
-- files, or none of them; null for both.
--
-- However large the vault, it looks at a bounded number of documents: a word
-- that more than `common` of them have finds none by itself, unless every word
-- is like that. It still counts for the documents the others found.
create function docs.search_vault(vault uuid, words text[], dream boolean, skip int, most int)
returns table (id uuid, score float8) language plpgsql stable set search_path = '' as $$
declare
  common constant int := 2000;
  pool constant int := 1000;
  total float8;
  word text;
  pattern text;
  found uuid[];
  patterns text[] := '{}';
  weights float8[] := '{}';
  rare uuid[] := '{}';
  rare_weights float8[] := '{}';
  others uuid[] := '{}';
begin
  select count(*) into total from docs.documents d where d.vault_id = vault and d.deleted_at is null;
  foreach word in array words loop
    pattern := '%' || replace(replace(replace(word, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    -- Planned anew for each word: the index is worth it for a rare one.
    execute 'select array(select d.id from docs.documents d where d.vault_id = $1 and (d.title ilike $2 or d.content ilike $2) and d.deleted_at is null and ($3 is null or d.is_dream = $3) limit $4)'
      into found using vault, pattern, dream, common + 1;
    continue when cardinality(found) = 0;
    patterns := patterns || pattern;
    weights := weights || ln(1 + total / cardinality(found));
    if cardinality(found) <= common then
      rare := rare || found;
      rare_weights := rare_weights || array_fill(weights[cardinality(weights)], array[cardinality(found)]);
    else
      others := others || found;
    end if;
  end loop;
  return query
  with candidate as (
    select c.doc from unnest(rare, rare_weights) c(doc, value) group by c.doc order by sum(c.value) desc, c.doc limit pool
  ), looked_at as (
    select candidate.doc from candidate
    union (select distinct o.doc from unnest(others) o(doc) where cardinality(rare) = 0 limit pool)
  )
  select d.id, (
    select sum(w.value * case when d.title ilike w.pattern then 2 when d.content ilike w.pattern then 1 else 0 end) from unnest(patterns, weights) w(pattern, value)
  ) / (1 + ln(1 + octet_length(d.content) / 4000.0)::float8)
  from looked_at join docs.documents d on d.id = looked_at.doc
  order by 2 desc, 1 offset skip limit most;
end;
$$;

-- A vault's documents a page at a time, without sorting all of them for each.
create index documents_vault_order on docs.documents (vault_id, id) where deleted_at is null;

-- Files of a vault in order of their id, from `after` on: the ones in one
-- folder, or everywhere when it is null. A second tab is where its document is.
create function docs.vault_files(vault uuid, folder text, after uuid, most int)
returns setof uuid language sql stable set search_path = '' as $$
  select d.id
  from docs.documents d
  cross join lateral (
    select coalesce(t.path, '') as path from docs.documents t
    where t.tab_group_id = d.tab_group_id and t.vault_id = d.vault_id
    order by t.deleted_at is not null, t.created_at, t.position, t.id limit 1
  ) place
  where d.vault_id = vault and d.deleted_at is null and (after is null or d.id > after)
    and (folder is null or (starts_with(place.path, folder) and position('/' in substr(place.path, length(folder) + 1)) = 0))
  order by d.id limit most;
$$;

-- The names of the folders right inside a folder ('' is the vault, others end in a slash).
create function docs.vault_folders(vault uuid, folder text)
returns setof text language sql stable set search_path = '' as $$
  select distinct split_part(substr(d.path, length(folder) + 1), '/', 1) from docs.documents d
  where d.vault_id = vault and d.deleted_at is null and starts_with(d.path, folder) and position('/' in substr(d.path, length(folder) + 1)) > 0
  order by 1 limit 1000;
$$;

alter table docs.dream_changes enable row level security;
revoke all on table docs.dream_changes from public, anon, authenticated;
grant all on table docs.dream_changes to service_role;
grant usage on sequence docs.dream_change_seq to service_role;
revoke all on function docs.note_dream_change, docs.note_first_dream, docs.take_dream_changes, docs.done_dream_changes, docs.search_vault, docs.vault_files, docs.vault_folders from public, anon, authenticated;
grant execute on function docs.take_dream_changes, docs.done_dream_changes, docs.search_vault, docs.vault_files, docs.vault_folders to service_role;
