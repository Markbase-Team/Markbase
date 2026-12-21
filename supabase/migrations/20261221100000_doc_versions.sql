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
-- Written and read only by the web API with the secret key, so the public
-- roles get nothing: no grants and no policies. Who may read a version is
-- decided where a document's capability is, in the API.

create table docs.doc_versions (
  doc_id     uuid not null references docs.documents (id) on delete cascade,
  idx        integer not null check (idx >= 0),
  entry      jsonb not null,
  created_at timestamptz not null default now(),
  primary key (doc_id, idx)
);

alter table docs.doc_versions enable row level security;
revoke all on table docs.doc_versions from anon, authenticated;
