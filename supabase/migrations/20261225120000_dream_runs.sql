-- A row for each run of a vault's dream, kept after the run is over.
--
-- docs.dreams knows only the run in progress and when the last one ended, and
-- Zeroth forgets a result once it is saved here. So this is what answers "what
-- did that run change?", and how many runs an account has had.
--
-- Ids only, never a title or a text: a document made private or deleted since
-- is looked up when someone asks, and left out.
--
-- Adds only. No code reads or writes it yet.

create table docs.dream_runs (
  -- Zeroth's id for the run.
  id                uuid primary key,
  -- Null once the vault is deleted: the run still counts for its owner.
  vault_id          uuid references docs.vaults (id) on delete set null,
  -- The vault's owner, who the run counts for.
  owner_id          uuid not null references auth.users (id) on delete cascade,
  -- Was it the free one an account may try? Written by the code that starts it.
  free              boolean not null default false,
  -- running until what it found is saved, not only until Zeroth is done.
  status            text not null default 'running' check (status in ('running', 'completed', 'failed', 'stopped')),
  -- Why it did not finish, in words for a person.
  error             text,
  -- What cut a finished run short: its spending limit, or the model giving up. Null when it read everything.
  ended_by          text check (ended_by in ('limit', 'model')),
  started_at        timestamptz not null default now(),
  ended_at          timestamptz,
  documents_read    int not null default 0,
  -- What the run cost us, in dollars. Null when Zeroth did not say.
  cost              numeric,
  -- People's documents it corrected, as tracked changes.
  changed_documents uuid[] not null default '{}',
  -- The dream's own pages it wrote, merged or put away: [{ id, status }].
  changed_pages     jsonb not null default '[]',
  -- Findings it was the first to report, and how many it no longer found.
  new_findings      text[] not null default '{}',
  resolved_findings int not null default 0,
  -- Documents it could not read: [{ id, error }].
  failed_documents  jsonb not null default '[]'
);

create index dream_runs_vault on docs.dream_runs (vault_id, started_at desc);
create index dream_runs_owner on docs.dream_runs (owner_id);
-- Runs of a day, across accounts.
create index dream_runs_started on docs.dream_runs (started_at);

alter table docs.dream_runs enable row level security;
revoke all on table docs.dream_runs from public, anon, authenticated;
grant all on table docs.dream_runs to service_role;
