-- The archive of a document's older versions.
--
-- A document's versions live in its CRDT (docs.doc_crdt.state, the "versions"
-- Y.Array), so every open, sync and save loads all of them. A document edited
-- a thousand times carried 3.5 MB of history to change one word. The server
-- now moves a document's oldest versions here when it saves, and the CRDT
-- keeps only the recent ones (@markbase/shared/docs version-archive.ts).
--
-- One row per archived version, keyed by its index in the document's whole
-- history, holding the entry exactly as the CRDT stored it: a full copy of
-- the text or a patch from the version before. Rows are only ever added; an
-- index once archived never changes.
--
-- No answer reads every row: a version's text is read from its keyframe (at
-- most 20 rows), the timeline reads its newest 200 versions, and what the
-- archived versions add to whole-history answers is kept as running totals
-- in the CRDT. `changes` is one of those totals as of this version (the
-- timeline's edits and property changes from version 1 on), so the timeline
-- can count the changes since a check older than the versions it lists.
--
-- Written and read only by the web API with the secret key, so the public
-- roles get nothing: no grants and no policies. Who may read a version is
-- decided where a document's capability is, in the API.

create table docs.doc_versions (
  doc_id     uuid not null references docs.documents (id) on delete cascade,
  idx        integer not null check (idx >= 0),
  entry      jsonb not null,
  changes    integer not null check (changes >= 0),
  created_at timestamptz not null default now(),
  primary key (doc_id, idx)
);

alter table docs.doc_versions enable row level security;
revoke all on table docs.doc_versions from anon, authenticated;
