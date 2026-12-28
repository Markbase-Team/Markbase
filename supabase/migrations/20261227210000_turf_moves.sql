-- Infinite Turf War (packages/shared/src/docs/turf-war.ts): who took which square of
-- the game's page, and when. The page itself says who holds what now; this is
-- what the rules need besides: how many squares a player took this hour, which
-- squares are safe, and what became of a player's squares while they were away.
--
-- Adds only. Nothing reads or writes it unless TURF_WAR_DOC names a page.

create table docs.turf_moves (
  id      bigint generated always as identity primary key,
  doc_id  uuid not null references docs.documents (id) on delete cascade,
  -- Null for our own bots.
  user_id uuid references auth.users (id) on delete cascade,
  -- Made by the account's agent, which has moves of its own.
  agent   boolean not null default false,
  player  text not null,
  team    text not null,
  square  text not null,
  was     text,
  line    text not null default '',
  -- A bot's turn. Everyone watching asks for the next one; the first to write it makes the move.
  turn    text,
  at      timestamptz not null default now(),
  unique (doc_id, turn)
);

create index turf_moves_player on docs.turf_moves (doc_id, user_id, at desc);
create index turf_moves_latest on docs.turf_moves (doc_id, at desc);

alter table docs.turf_moves enable row level security;
revoke all on table docs.turf_moves from public, anon, authenticated;
grant all on table docs.turf_moves to service_role;
