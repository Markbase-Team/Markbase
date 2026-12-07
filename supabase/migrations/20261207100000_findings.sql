-- Findings: what Markbase works out is wrong with a document (it conflicts
-- with another, something newer made it outdated, nobody has checked it), and
-- the pipeline that gets there. Design: docs/findings-pipeline.md.
--
--   signals          one row per thing that arrived: a document at a version
--                    now; a commit, a chat thread later. One shape for all.
--   scan_cursors     where each source got to in each vault, and the lock
--                    that keeps two scans off one vault.
--   claims           checkable statements ("Pro costs $29"), from documents
--                    and from signals alike.
--   findings         one row per problem. A conflict is one finding however
--                    many documents hold a side.
--   finding_evidence what a finding stands on: each side, with its quote.
--
-- All five are derived: they can be rebuilt from the vault and its sources.
-- They are written only by the web API with the secret key, so the public
-- roles get nothing: no grants and no policies. Who may read a finding is
-- decided where a document's capability is, in the API.
--
-- `source` and `kind` are text checked in code (@markbase/shared/docs), not
-- by a SQL check: a new connector must not need a migration.

create table docs.signals (
  id           uuid primary key default gen_random_uuid(),
  vault_id     uuid not null references docs.vaults (id) on delete cascade,
  source       text not null,
  kind         text not null,
  -- The source's own id for the thing: `<doc id>@<version>`, a commit sha.
  external_id  text not null,
  -- The source's time for it, never the time it arrived.
  at           timestamptz not null,
  actor        text not null,
  title        text,
  url          text,
  -- Set when the signal IS a document; its text is read live, never copied.
  doc_id       uuid references docs.documents (id) on delete cascade,
  -- What it is about, and what the scan needs to remember about it:
  -- { paths, prs, shas, doc_ids, meaning }.
  refs         jsonb not null default '{}'::jsonb,
  state        text not null default 'pending' check (state in ('pending', 'processed', 'skipped', 'failed')),
  attempts     integer not null default 0,
  last_error   text,
  processed_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (vault_id, source, external_id)
);

create index signals_pending_idx on docs.signals (vault_id, state, at);
create index signals_doc_idx on docs.signals (doc_id, processed_at);

alter table docs.signals enable row level security;
revoke all on table docs.signals from anon, authenticated;

create table docs.scan_cursors (
  vault_id     uuid not null references docs.vaults (id) on delete cascade,
  source       text not null,
  -- Opaque to the pipeline: the vault source keeps the newest updated_at seen.
  cursor       text,
  last_run_at  timestamptz,
  last_error   text,
  -- A scan holds the vault until this time; a crashed one lets go by itself.
  locked_until timestamptz,
  primary key (vault_id, source)
);

alter table docs.scan_cursors enable row level security;
revoke all on table docs.scan_cursors from anon, authenticated;

create table docs.claims (
  id          uuid primary key default gen_random_uuid(),
  vault_id    uuid not null references docs.vaults (id) on delete cascade,
  doc_id      uuid references docs.documents (id) on delete cascade,
  signal_id   uuid references docs.signals (id) on delete cascade,
  -- Two claims are about the same fact when they share this. Set from the
  -- subject at first, then pulled together by the judge.
  fact_key    text not null,
  subject     text not null,
  value       text not null,
  -- The sentence it was read from, shown as evidence.
  quote       text not null,
  as_of       timestamptz not null,
  -- The passage changed or went away. Never deleted: evidence points here.
  retired_at  timestamptz,
  created_at  timestamptz not null default now(),
  check (doc_id is not null or signal_id is not null)
);

create index claims_fact_idx on docs.claims (vault_id, fact_key) where retired_at is null;
create index claims_doc_idx on docs.claims (doc_id) where retired_at is null;
create index claims_subject_idx on docs.claims using gin (to_tsvector('simple', subject)) where retired_at is null;

alter table docs.claims enable row level security;
revoke all on table docs.claims from anon, authenticated;

create table docs.findings (
  id           uuid primary key default gen_random_uuid(),
  vault_id     uuid not null references docs.vaults (id) on delete cascade,
  kind         text not null check (kind in ('conflict', 'outdated', 'unchecked')),
  -- The fact a conflict or an outdated finding is about; `doc:<id>` for
  -- unchecked, which is about a document and not a fact.
  fact_key     text not null,
  -- The "How Markbase found this" line.
  how          text not null,
  status       text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  -- The sides as they stood when it was last opened or closed. A closed
  -- finding reopens only when this changes.
  evidence_sig text not null default '',
  resolution   jsonb,
  resolved_by  text,
  resolved_at  timestamptz,
  found_at     timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (vault_id, kind, fact_key)
);

create index findings_open_idx on docs.findings (vault_id, status);

alter table docs.findings enable row level security;
revoke all on table docs.findings from anon, authenticated;

create table docs.finding_evidence (
  id         uuid primary key default gen_random_uuid(),
  finding_id uuid not null references docs.findings (id) on delete cascade,
  -- The document this row labels.
  doc_id     uuid references docs.documents (id) on delete cascade,
  claim_id   uuid references docs.claims (id) on delete set null,
  signal_id  uuid references docs.signals (id) on delete set null,
  -- side: one side of a conflict. outdated: the passage made wrong.
  -- cause: what made it wrong. subject: the document an unchecked finding is about.
  role       text not null check (role in ('side', 'outdated', 'cause', 'subject')),
  quote      text,
  created_at timestamptz not null default now()
);

create index finding_evidence_doc_idx on docs.finding_evidence (doc_id);
create index finding_evidence_finding_idx on docs.finding_evidence (finding_id);

alter table docs.finding_evidence enable row level security;
revoke all on table docs.finding_evidence from anon, authenticated;
