-- Release A of renaming "claim" to "statement" in the doc flags tables
-- (docs/doc-flags-pipeline.md). The code calls them statements since
-- https://github.com/Markbase-Team/Markbase/pull/165; this moves the schema
-- to match, without breaking the build that still says claims.
--
-- Migrate runs before Vercel promotes the new build, and a rollback brings the
-- old build back against this schema, so for one release both must work:
--
--   docs.claims                     becomes docs.statements; a view named
--                                   docs.claims stands in for it, so the old
--                                   build's reads and writes still land.
--   doc_flag_evidence.claim_id      stays, and gains a twin, statement_id.
--                                   A trigger keeps the two equal whichever
--                                   one a build writes. (Renaming the column
--                                   would break the old build's inserts and
--                                   selects, and no view can cover a column of
--                                   a table that keeps its name.)
--
-- Release B, once this release's code is in production, drops the view, the
-- trigger, its function and claim_id. It is the last reader of none of them:
-- this release's code reads and writes only docs.statements and statement_id.
-- Nothing here drops, retypes or truncates, so it is not a destructive
-- migration (scripts/destructive-migrations.mjs); release B is.

alter table docs.claims rename to statements;

alter table docs.statements rename constraint claims_pkey to statements_pkey;
alter table docs.statements rename constraint claims_vault_id_fkey to statements_vault_id_fkey;
alter table docs.statements rename constraint claims_doc_id_fkey to statements_doc_id_fkey;
alter table docs.statements rename constraint claims_signal_id_fkey to statements_signal_id_fkey;
alter table docs.statements rename constraint claims_check to statements_check;

alter index docs.claims_fact_idx rename to statements_fact_idx;
alter index docs.claims_doc_idx rename to statements_doc_idx;
alter index docs.claims_subject_idx rename to statements_subject_idx;

-- RLS, its (absent) policies and the revokes move with the table. Said again
-- so this file reads whole: the public roles get nothing.
alter table docs.statements enable row level security;
revoke all on table docs.statements from anon, authenticated;

-- The old name, for the old build. A plain select of one table, so Postgres
-- writes through it (insert ... returning, update, select). security_invoker
-- makes it check the caller's rights on docs.statements, not the owner's.
create view docs.claims with (security_invoker = true) as
  select * from docs.statements;

revoke all on table docs.claims from anon, authenticated;

-- The evidence column, under both names until release B.
alter table docs.doc_flag_evidence
  add column statement_id uuid references docs.statements (id) on delete set null;

update docs.doc_flag_evidence set statement_id = claim_id where claim_id is not null;

create function docs.doc_flag_evidence_statement_twin() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.statement_id := coalesce(new.statement_id, new.claim_id);
    new.claim_id := new.statement_id;
  elsif new.statement_id is distinct from old.statement_id then
    new.claim_id := new.statement_id;
  elsif new.claim_id is distinct from old.claim_id then
    new.statement_id := new.claim_id;
  end if;
  return new;
end;
$$;

revoke all on function docs.doc_flag_evidence_statement_twin() from public, anon, authenticated;

create trigger doc_flag_evidence_statement_twin
  before insert or update on docs.doc_flag_evidence
  for each row execute function docs.doc_flag_evidence_statement_twin();
