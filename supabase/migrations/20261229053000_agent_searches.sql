-- What agents searched a vault for, so that its dream can lead people there in
-- the words they look for, and say what the documents do not answer.
--
-- The activity record (public.user_analytics_events) keeps that a search
-- happened and never its words. These are the words, so they are kept for less:
-- only of a personal vault whose owner has dreams, only for that vault's
-- dream, and for 30 days (GET /api/cron/dreams deletes them). See
-- packages/features/docs/src/server/agent-searches.ts.

create table docs.agent_searches (
  id          bigint generated always as identity primary key,
  vault_id    uuid not null references docs.vaults (id) on delete cascade,
  -- Whose agent it was: the vault's owner, today.
  searched_by uuid not null references auth.users (id) on delete cascade,
  words       text not null check (char_length(words) between 1 and 200),
  -- Whether it gave a document of this vault.
  found       boolean not null,
  created_at  timestamptz not null default now()
);

create index agent_searches_vault on docs.agent_searches (vault_id, created_at desc);
create index agent_searches_created on docs.agent_searches (created_at);

alter table docs.agent_searches enable row level security;
revoke all on docs.agent_searches from public, anon, authenticated;
grant select, insert, delete on docs.agent_searches to service_role;
