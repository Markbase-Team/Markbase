-- What Markbase remembers about each vault's dream.
--
-- Zeroth reads a vault's documents and writes pages about them. It keeps no
-- document's text, so Markbase remembers what each one said when it was last
-- read, and sends that along when the document has changed.
--
-- Adds only: no code reads or writes these yet. The code that does ships after.
-- Written and read only by the web API with the secret key, so the public
-- roles get nothing.

create table docs.dreams (
  vault_id    uuid primary key references docs.vaults (id) on delete cascade,
  -- The vault's project in Zeroth.
  project_id  uuid not null,
  -- The run in progress, or null.
  run_id      uuid,
  -- Why the last run did not finish, in words for a person. Null when it did.
  error       text,
  started_at  timestamptz,
  finished_at timestamptz
);

create table docs.dream_texts (
  vault_id uuid not null references docs.dreams (vault_id) on delete cascade,
  doc_id   uuid not null references docs.documents (id) on delete cascade,
  -- What the document said when the dream last read it. Null before it has.
  read     text,
  -- What was sent to the run in progress. Null for a document left out of it.
  sent     text,
  primary key (vault_id, doc_id)
);

create index dream_texts_doc on docs.dream_texts (doc_id);

alter table docs.dreams enable row level security;
alter table docs.dream_texts enable row level security;
revoke all on table docs.dreams, docs.dream_texts from anon, authenticated;

-- A person's choice to keep a document out of the dream.
alter table docs.documents
  add column dream_excluded boolean not null default false;

-- End a vault's run in one step: what was sent becomes what was read, except
-- for documents that could not be, and the next run may start. `all_failed`
-- is a run that ended without saying which documents it read.
create function docs.finish_dream(vault uuid, run uuid, failed uuid[], all_failed boolean, reason text)
returns void language sql set search_path = '' as $$
  with ended as (
    update docs.dreams set run_id = null, error = reason, finished_at = now()
    where vault_id = vault and run_id = run
    returning vault_id
  ), gone as (
    delete from docs.dream_texts t using ended
    where t.vault_id = ended.vault_id and t.sent is null and not all_failed
  )
  update docs.dream_texts t
  set read = case when all_failed or t.doc_id = any (failed) then t.read else t.sent end, sent = null
  from ended
  where t.vault_id = ended.vault_id and t.sent is not null;
$$;

revoke all on function docs.finish_dream from public, anon, authenticated;
grant execute on function docs.finish_dream to service_role;
grant all on table docs.dreams, docs.dream_texts to service_role;
