-- The most a dream may spend (20261228100000_dream_run_limit.sql).
--
-- Run: `supabase test db` (local stack, all migrations applied).

begin;
select * from no_plan();

select throws_ok(format($$ update docs.app_config set value = %L where key = 'dream_run_limit' $$, v), '23514', null, format('%L is no limit', v))
from unnest(array['', '0', '0.00', '-1', '$1', '1,50', 'NaN', '1e3']) v;
select lives_ok(format($$ update docs.app_config set value = %L where key = 'dream_run_limit' $$, v), format('%s dollars is one', v))
from unnest(array['0.50', '2', '10.25']) v;
select lives_ok($$ insert into docs.app_config (key, value) values ('something_else', 'any text') $$, 'other settings are as they were');

select * from finish();
rollback;
