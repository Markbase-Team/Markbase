-- The most one dream may spend, in dollars, kept here so that it can be changed
-- at any time. The next dream that starts goes by it, with no deploy:
--
--   update docs.app_config set value = '1.50', updated_at = now() where key = 'dream_run_limit';
--
-- With the row, an agent does each dream. Without it, Markdream's fixed steps
-- do, which read all that changed: a plan's documents of the month (Pro, Team)
-- cannot hold them.
--
-- It takes the place of the setting MARKDREAM_AGENT_LIMIT. 0.50 is what the
-- tests of December 2026 ran with. A build from before this does not read it.

-- A slip of the hand is refused, not a dream started with it.
alter table docs.app_config add constraint app_config_dream_run_limit
  check (case when key = 'dream_run_limit' then case when value ~ '^\d{1,6}(\.\d{1,4})?$' then value::numeric > 0 else false end else true end);

insert into docs.app_config (key, value) values ('dream_run_limit', '0.50') on conflict (key) do nothing;
