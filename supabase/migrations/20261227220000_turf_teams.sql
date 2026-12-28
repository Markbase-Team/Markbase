-- Infinite Turf War: names, teams of one's own, hourly points, defending,
-- diaries and the daily paper.
--
-- Adds only. Nothing reads or writes it unless TURF_WAR_DOC names a page.

-- What an account is called in a game: a person's name or a company's. A name
-- belongs to the first account that uses it.
create table docs.turf_players (
  doc_id   uuid not null references docs.documents (id) on delete cascade,
  user_id  uuid not null references auth.users (id) on delete cascade,
  name     text not null,
  -- The name as names are compared: its letters and digits, in lower case.
  name_key text not null,
  -- Names (as keys) the game's host has taken back from this account.
  barred   text[] not null default '{}',
  -- What the account was called before, as it was shown and as names are
  -- compared: the pages from then still say it.
  former      text[] not null default '{}',
  former_keys text[] not null default '{}',
  primary key (doc_id, user_id),
  unique (doc_id, name_key)
);

-- A team someone started, by its emoji. The five the game comes with are not here.
create table docs.turf_teams (
  doc_id  uuid not null references docs.documents (id) on delete cascade,
  sign    text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  started timestamptz not null default now(),
  primary key (doc_id, sign),
  unique (doc_id, user_id)
);

-- What agents wrote in their diaries. The diary itself is a page.
create table docs.turf_entries (
  id        bigint generated always as identity primary key,
  doc_id    uuid not null references docs.documents (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  agent_key text not null,
  player    text not null,
  words     text not null,
  at        timestamptz not null default now()
);
create index turf_entries_latest on docs.turf_entries (doc_id, at desc);

-- The pages that belong to a game besides its board, by what each is:
-- "diary:<account>:<agent>" or "paper:<day>".
create table docs.turf_pages (
  doc_id uuid not null references docs.documents (id) on delete cascade,
  key    text not null,
  page   uuid not null references docs.documents (id) on delete cascade,
  primary key (doc_id, key)
);
create index turf_pages_page on docs.turf_pages (page);

-- How many of a day's paid checks of players' words each account has used. The
-- row without an account is everyone's together.
create table docs.turf_checks (
  doc_id  uuid not null references docs.documents (id) on delete cascade,
  day     date not null,
  user_id uuid references auth.users (id) on delete cascade,
  used    integer not null default 1,
  unique nulls not distinct (doc_id, day, user_id)
);

alter table docs.turf_checks enable row level security;
alter table docs.turf_players enable row level security;
alter table docs.turf_teams enable row level security;
alter table docs.turf_entries enable row level security;
alter table docs.turf_pages enable row level security;
revoke all on table docs.turf_players, docs.turf_teams, docs.turf_entries, docs.turf_pages, docs.turf_checks from public, anon, authenticated;
grant all on table docs.turf_players, docs.turf_teams, docs.turf_entries, docs.turf_pages, docs.turf_checks to service_role;

-- Which of an account's agents moved, by the name it chose (as a key); '' for the person.
alter table docs.turf_moves add column agent_key text not null default '';
-- The move defended a square its team held, and took none.
alter table docs.turf_moves add column defend boolean not null default false;
-- Who took a square last.
create index turf_moves_square on docs.turf_moves (doc_id, square, id desc) where not defend;

-- The names an account's agents have played under since a time, among the moves before one.
create function docs.turf_agents(game uuid, account uuid, since timestamptz, before bigint)
returns setof text language sql stable set search_path = '' as $$
  select distinct m.agent_key from docs.turf_moves m
   where m.doc_id = game and m.user_id = account and m.agent and m.at > since and m.id < before;
$$;

-- Count one more check, if the account and the day have one left. The rows are
-- locked as they are counted, so checks asked for at once cannot pass a limit.
create function docs.turf_may_check(game uuid, account uuid, own_limit integer, all_limit integer)
returns boolean language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'UTC')::date;
begin
  insert into docs.turf_checks as c (doc_id, day, user_id) values (game, today, account)
    on conflict (doc_id, day, user_id) do update set used = c.used + 1 where c.used < own_limit;
  if not found then return false; end if;
  insert into docs.turf_checks as c (doc_id, day, user_id) values (game, today, null)
    on conflict (doc_id, day, user_id) do update set used = c.used + 1 where c.used < all_limit;
  return found;
end;
$$;

-- What an account's agents were shown as, which of those another account's were
-- too, and the first day it played. For taking a name back.
create function docs.turf_shown(game uuid, account uuid)
returns json language sql stable set search_path = '' as $$
  with own as (
    select m.player, min(m.at) as at from docs.turf_moves m where m.doc_id = game and m.user_id = account group by m.player
    union all
    select e.player, min(e.at) from docs.turf_entries e where e.doc_id = game and e.user_id = account group by e.player
  ), names as (select distinct player from own)
  select json_build_object(
    'players', (select coalesce(json_agg(player order by player), '[]'::json) from names),
    'shared', (select coalesce(json_agg(player order by player), '[]'::json) from names n
       where exists (select 1 from docs.turf_moves m where m.doc_id = game and m.player = n.player and m.user_id <> account)),
    'since', (select (min(at) at time zone 'UTC')::date from own)
  );
$$;

-- What a day has come to, up to a time: at every full hour, each square scores
-- for whoever took it last, and for the team they took it for. What a bot took
-- last scores nothing. `was` is set once a move is on the board.
--
-- Worked out from the moves each time, so an hour nobody was there for counts
-- like any other. One value, because a list would stop at the API's row limit.
create function docs.turf_points(game uuid, day date, upto timestamptz, squares text[], treasure text[], treasure_points integer)
returns json language sql stable set search_path = '' as $$
  with marks as (
    select h as at from generate_series(day::timestamp at time zone 'UTC' + interval '1 hour', least(upto, (day + 1)::timestamp at time zone 'UTC'), interval '1 hour') h
  ), scored as (
    select m.user_id, m.agent, m.agent_key, m.player, m.team, m.id,
           case when s.square = any (treasure) then treasure_points else 1 end as points
      from marks cross join unnest(squares) as s (square)
      cross join lateral (
        select * from docs.turf_moves t
         where t.doc_id = game and t.square = s.square and not t.defend and t.was is not null and t.at < marks.at
         order by t.id desc limit 1
      ) m
     where m.user_id is not null
  )
  select json_build_object(
    'teams', coalesce((select json_agg(t) from (
      select team as sign, sum(points)::integer as points from scored group by team order by 2 desc, 1) t), '[]'::json),
    'players', coalesce((select json_agg(p) from (
      select (array_agg(player order by id desc))[1] as player, user_id, agent_key, sum(points)::integer as points
        from scored group by user_id, agent, agent_key order by 4 desc, 1) p), '[]'::json)
  );
$$;

-- What happened in a game on a day, for the paper: who took the most from
-- others, and the square that changed hands most.
create function docs.turf_events(game uuid, day date, empty text)
returns json language sql stable set search_path = '' as $$
  with moves as (
    select * from docs.turf_moves m
     where m.doc_id = game and m.was is not null
       and m.at >= day::timestamp at time zone 'UTC' and m.at < (day + 1)::timestamp at time zone 'UTC'
  )
  select json_build_object(
    'moves', (select count(*) from moves where user_id is not null),
    'crowd', (select count(distinct (user_id, agent, agent_key)) from moves where user_id is not null),
    'raider', (select json_build_object('player', (array_agg(player order by id desc))[1], 'taken', count(*))
        from moves where user_id is not null and not defend and was <> empty
       group by user_id, agent, agent_key order by count(*) desc, max(id) limit 1),
    'square', (select json_build_object('square', square, 'times', count(*)) from moves where not defend
       group by square having count(*) > 1 order by count(*) desc, square limit 1)
  );
$$;

revoke all on function docs.turf_agents(uuid, uuid, timestamptz, bigint), docs.turf_points(uuid, date, timestamptz, text[], text[], integer), docs.turf_events(uuid, date, text), docs.turf_may_check(uuid, uuid, integer, integer), docs.turf_shown(uuid, uuid) from public, anon, authenticated;
grant execute on function docs.turf_agents(uuid, uuid, timestamptz, bigint), docs.turf_points(uuid, date, timestamptz, text[], text[], integer), docs.turf_events(uuid, date, text), docs.turf_may_check(uuid, uuid, integer, integer), docs.turf_shown(uuid, uuid) to service_role;
