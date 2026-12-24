-- What became of each place two documents disagree.
--
-- Zeroth reports a disagreement on every run until one side is fixed. This
-- keeps what was done about each, so a change a person rejected does not come
-- back on the next run, and a conflict they settled is not shown again. The
-- open ones are what a document's page marks in its text.
--
-- Not kept in the document itself: a row quotes both documents, and someone
-- who can open one of them may not be allowed to open the other.
--
-- Adds only: no code reads or writes it yet. The code that does ships after.
-- Written and read only by the web API with the secret key, so the public
-- roles get nothing.

create table docs.dream_findings (
  vault_id         uuid not null references docs.dreams (vault_id) on delete cascade,
  -- Zeroth's id for the disagreement: the same two passages always have the same one.
  finding_id       text not null,
  -- conflict: nothing says which stands. outdated: the other document is the newer one.
  kind             text not null check (kind in ('conflict', 'outdated')),
  -- One document, its passage word for word, and what the passage should say if the other stands.
  -- For an outdated finding, this is the outdated one.
  doc_id           uuid not null references docs.documents (id) on delete cascade,
  quote            text not null,
  correction       text,
  -- The other document, the same way.
  other_id         uuid not null references docs.documents (id) on delete cascade,
  other_quote      text not null,
  other_correction text,
  -- Why they disagree, in a sentence.
  reason           text not null,
  -- open: a person has yet to choose. changed: the dream corrected the text, as a tracked change.
  -- settled: a person chose. skipped: the text had moved on; the next run tries again.
  state            text not null check (state in ('open', 'changed', 'settled', 'skipped')),
  settled_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  primary key (vault_id, finding_id)
);

create index dream_findings_doc on docs.dream_findings (doc_id);
create index dream_findings_other on docs.dream_findings (other_id);

alter table docs.dream_findings enable row level security;
revoke all on table docs.dream_findings from anon, authenticated;
grant all on table docs.dream_findings to service_role;

-- When a call began saving what a run found. Two open windows ask how a run is
-- going at the same time, and only one of them may save it.
alter table docs.dreams add column saving_at timestamptz;
