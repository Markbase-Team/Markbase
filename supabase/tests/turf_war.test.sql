-- Infinite Turf War's points and names (docs.turf_points, docs.turf_agents, docs.turf_events).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

insert into auth.users (id, email) values
  ('70000000-0000-0000-0000-000000000001', 'turf-a@example.com'),
  ('70000000-0000-0000-0000-000000000002', 'turf-b@example.com');
insert into docs.documents (id, title, content, owner_id)
  values ('70000000-0000-0000-0000-0000000000aa', 'Turf', '', '70000000-0000-0000-0000-000000000001');

create function pg_temp.mv(who text, agent text, team text, square text, was text, at timestamptz, defend boolean default false) returns void language sql as $$
  insert into docs.turf_moves (doc_id, user_id, agent, agent_key, player, team, square, was, at, defend)
  values ('70000000-0000-0000-0000-0000000000aa', case who when 'a' then '70000000-0000-0000-0000-000000000001' when 'b' then '70000000-0000-0000-0000-000000000002' end::uuid,
          agent <> '', agent, coalesce(who, 'bot') || agent, team, square, was, at, defend);
$$;
create function pg_temp.points(day date, upto timestamptz) returns json language sql as $$
  select docs.turf_points('70000000-0000-0000-0000-0000000000aa', day, upto, array['Aa', 'Ab', 'Ac', 'Ad'], array['Ab'], 5);
$$;

select is(pg_temp.points('2026-12-27', '2026-12-28')::text, '{"teams" : [], "players" : []}', 'nobody scores before anyone plays');

-- a holds Aa from 09:30 and loses it to b at 11:30. a's agent takes the treasure Ab at 10:15.
select pg_temp.mv('a', '', '🦊', 'Aa', '⬜', '2026-12-27 09:30+00');
select pg_temp.mv('a', 'nova', '🦊', 'Ab', '⬜', '2026-12-27 10:15+00');
select is((pg_temp.points('2026-12-27', '2026-12-27 09:59+00')->'teams')::text, '[]', 'a square scores nothing before the hour');
select is(pg_temp.points('2026-12-27', '2026-12-27 10:00+00')#>>'{teams,0,points}', '1', 'and one point on it');
select is(pg_temp.points('2026-12-27', '2026-12-27 11:00+00')#>>'{teams,0,points}', '7', 'a treasure square scores five');
select is(pg_temp.points('2026-12-27', '2026-12-27 11:00+00')#>>'{players,0,agent_key}', 'nova', 'an agent has points of its own');

select pg_temp.mv('b', '', '🟥', 'Aa', '🦊', '2026-12-27 11:30+00');
-- A defence takes nothing from whoever took the square, and a bot's square scores nothing.
select pg_temp.mv('a', '', '🦊', 'Ab', '🦊', '2026-12-27 11:40+00', true);
select pg_temp.mv(null, '', '🟦', 'Ac', '⬜', '2026-12-27 11:45+00');
-- A move that never reached the board.
select pg_temp.mv('b', '', '🟥', 'Ad', null, '2026-12-27 11:46+00');
select is((select json_object_agg(p->>'player', p->'points')::text from json_array_elements(pg_temp.points('2026-12-27', '2026-12-27 12:00+00')->'players') p),
  '{ "anova" : 10, "a" : 2, "b" : 1 }', 'each square scores for whoever took it last');
select is((select sum((t->>'points')::int)::int from json_array_elements(pg_temp.points('2026-12-27', '2026-12-27 12:00+00')->'teams') t), 13, 'and for their team, and nothing for the bot or the lost move');
select is(pg_temp.points('2026-12-27', '2026-12-30')#>>'{teams,0,points}', '72', 'hours nobody was there count, until midnight and no further');
select is((select sum((t->>'points')::int)::int from json_array_elements(pg_temp.points('2026-12-28', '2026-12-28 01:00+00')->'teams') t), 6, 'and the next day starts again on the same board');

select is((select array_agg(k) from docs.turf_agents('70000000-0000-0000-0000-0000000000aa', '70000000-0000-0000-0000-000000000001', '2026-12-27', 9223372036854775807) k), array['nova'], 'the names an account''s agents played under');
select is(docs.turf_events('70000000-0000-0000-0000-0000000000aa', '2026-12-27', '⬜')->>'moves', '4', 'a day''s moves, without the bots'' and the lost one');
select throws_ok($$ set local role authenticated; select docs.turf_points('70000000-0000-0000-0000-0000000000aa', '2026-12-27', now(), '{}', '{}', 5) $$, '42501', null, 'only the server counts');
reset role;
select pg_temp.mv('b', 'nova', '🟥', 'Ad', '⬜', '2026-12-28 09:00+00');
update docs.turf_moves set player = 'anova' where player = 'bnova';
select is(docs.turf_shown('70000000-0000-0000-0000-0000000000aa', '70000000-0000-0000-0000-000000000001')::text, '{"players" : ["a", "anova"], "shared" : ["anova"], "since" : "2026-12-27"}', 'what an account was shown as, and what another was too');
select is(docs.turf_shown('70000000-0000-0000-0000-0000000000aa', '70000000-0000-0000-0000-0000000000ff')::text, '{"players" : [], "shared" : [], "since" : null}', 'and nothing for one that never played');
select is((select array_agg(docs.turf_may_check('70000000-0000-0000-0000-0000000000aa', '70000000-0000-0000-0000-000000000001', 3, 5)) from generate_series(1, 5)), array[true, true, true, false, false], 'an account has so many paid checks a day');
select is((select array_agg(docs.turf_may_check('70000000-0000-0000-0000-0000000000aa', '70000000-0000-0000-0000-000000000002', 3, 5)) from generate_series(1, 3)), array[true, true, false], 'and so has everyone together');
select is((select used from docs.turf_checks where user_id is null), 5, 'which refused checks do not add to');
update docs.turf_checks set day = day - 1;
select ok(docs.turf_may_check('70000000-0000-0000-0000-0000000000aa', '70000000-0000-0000-0000-000000000001', 3, 5), 'the next day has its own');
select throws_ok($$ set local role authenticated; select docs.turf_may_check('70000000-0000-0000-0000-0000000000aa', null, 5, 5) $$, '42501', null, 'only the server spends them');
reset role;
select throws_ok($$ set local role anon; select * from docs.turf_checks $$, '42501', null, 'or sees them');
select * from finish();
rollback;
