-- Outside events on a document's timeline, and the webhooks that bring them.
-- Design: "Doc Timeline Panel" (the canvas) and "Doc freshness: linking code
-- and docs", step 3, in the Markbase vault.
--
-- A tool tells Markbase what happened (a PR merged on GitHub, an incident on
-- Grafana OnCall) by calling a webhook URL the vault's owner made. Each call
-- carries the vault's secret, so the receiver knows which vault it is for and
-- that the sender is the tool. The event is linked to the documents it is
-- about (a changed file under `covers` or named in the text; the incident's
-- service; a document the agent read during the incident) and kept once per
-- document, with the tool's own timestamp. The timeline's words are worked
-- out from these rows by the app; nothing here is prose anyone wrote.
--
-- Both tables are the API's alone, like the rest of the docs schema since
-- security lockdown stage 2: no grants, no policies for the public roles.

-- The webhooks a vault's owner made: one per source per vault. The secret is
-- shown once, when it is made; it is kept as it is because GitHub signs each
-- delivery with it, and the signature can only be checked with the secret
-- itself. The table is the API's alone, like a key's row.
create table docs.webhooks (
  id            uuid primary key default gen_random_uuid(),
  vault_id      uuid not null references docs.vaults (id) on delete cascade,
  owner_id      uuid not null,
  source        text not null check (source in ('github', 'grafana')),
  secret        text not null,
  created_at    timestamptz not null default now(),
  last_received_at timestamptz,
  unique (vault_id, source)
);

alter table docs.webhooks enable row level security;
revoke all on table docs.webhooks from anon, authenticated;

-- One row per outside event per document it was linked to. `external_id` is
-- the tool's own id for the thing (a PR number, an alert group id), so the
-- same delivery twice is one row.
create table docs.doc_events (
  id            uuid primary key default gen_random_uuid(),
  vault_id      uuid not null references docs.vaults (id) on delete cascade,
  doc_id        uuid not null references docs.documents (id) on delete cascade,
  source        text not null check (source in ('github', 'grafana')),
  kind          text not null check (kind in ('pr.merged', 'commit.pushed', 'incident.triggered', 'incident.resolved')),
  external_id   text not null,
  -- The tool's time for the event, never the time it arrived.
  at            timestamptz not null,
  actor_name    text not null,
  title         text,
  ref           text,
  url           text,
  fields        jsonb not null default '{}'::jsonb,
  link_reason   text not null check (link_reason in ('covers', 'mentions', 'service', 'read_during')),
  link_detail   text,
  created_at    timestamptz not null default now(),
  unique (doc_id, source, kind, external_id)
);

create index doc_events_doc_idx on docs.doc_events (doc_id, at);

alter table docs.doc_events enable row level security;
revoke all on table docs.doc_events from anon, authenticated;

-- A confirmation already records the version it was made against; the
-- timeline reads it back, so it gets an index with the document.
create index if not exists doc_confirmations_doc_version_idx on docs.doc_confirmations (doc_id, version);
