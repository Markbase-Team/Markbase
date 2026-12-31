-- The short links of AI boss badges.
begin;
select plan(7);

select is(public.keep_boss_badge('abcdefgh1', 'BgBADg', 2), true, 'a badge is kept');
select is(public.keep_boss_badge('abcdefgh1', 'BgBADg', 2), true, 'and has the same link the next time');
select is(public.keep_boss_badge('abcdefgh1', 'BAAA', 2), false, 'a link never opens another badge');
select is(public.keep_boss_badge('abcdefgh2', 'BAAA', 2), true, 'a second one is kept');
select is(public.keep_boss_badge('abcdefgh3', 'BQAA', 2), false, 'none is over the day''s limit');
select is(public.keep_boss_badge('abcdefgh2', 'BAAA', 2), true, 'which leaves the ones already kept');
select is(
  has_table_privilege('anon', 'public.boss_badges', 'select') or has_function_privilege('anon', 'public.keep_boss_badge(text, text, int)', 'execute'),
  false, 'nobody reads or writes them past the server');

select * from finish();
rollback;
