-- Which agent runs a vault's dream, and which agents each computer has.
--
-- A dream can be done by an agent on its owner's computer (Claude Code,
-- Codex) in place of the server's own model. Markbase remembers which one was
-- picked, and what each of the owner's computers says it has.
--
-- Adds only: no code reads or writes these yet. The code that does ships after.

-- An agent's id (AGENT_IDS in @markbase/shared/connect-links). Null: the server's own model.
alter table docs.dreams add column agent text;

-- What the computer that uses this key can run, as it last said: when it said
-- so, and a list of { agent, version, problem }. Null until it has said anything.
alter table public.api_keys add column local_agents jsonb;

comment on column public.api_keys.local_agents is
  'Agents the computer using this key can run, as it last reported: {at, agents: [{agent, version, problem}]}.';

-- Off for everyone until it has been tried.
insert into public.feature_flags (name, description)
values ('local-agents', 'The dream can run on an agent on its owner''s computer (Claude Code, Codex, Cursor)');
