-- What the dream has already done about each place two documents disagree.
--
-- Zeroth reports a disagreement on every run until one side is fixed. Without
-- this, a change a person rejected would come back on the next run, and a
-- question they closed would be asked again.
--
-- Adds only: no code reads or writes it yet. The code that does ships after.
-- Written and read only by the web API with the secret key, so the public
-- roles get nothing.

create table docs.dream_findings (
  vault_id   uuid not null references docs.dreams (vault_id) on delete cascade,
  -- Zeroth's id for the disagreement: the same two passages always have the same one.
  finding_id text not null,
  -- The document that was changed or asked about, and the one it disagrees with.
  doc_id     uuid not null references docs.documents (id) on delete cascade,
  other_id   uuid not null references docs.documents (id) on delete cascade,
  -- A fingerprint of the passage in doc_id. A passage is changed once, however many documents disagree with it.
  passage    text not null,
  -- changed: the text was corrected, as a tracked change. asked: a comment asks a person.
  -- skipped: nothing could be done on this run; the next one tries again. Null while it is worked on.
  outcome    text check (outcome in ('changed', 'asked', 'skipped')),
  created_at timestamptz not null default now(),
  primary key (vault_id, finding_id)
);

create index dream_findings_doc on docs.dream_findings (doc_id);
create index dream_findings_other on docs.dream_findings (other_id);

alter table docs.dream_findings enable row level security;
revoke all on table docs.dream_findings from anon, authenticated;
grant all on table docs.dream_findings to service_role;
