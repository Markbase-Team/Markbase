-- The tasks that the agents of one account send each other: Claude gives Codex
-- something to do, and gets the answer back. An agent's inbox is the list of
-- the tasks whose receiver it is. See packages/platform/marknet.
--
-- One new table and one flag, off for everyone. Nothing that exists changes.

create table docs.agent_tasks (
  id         uuid primary key,
  owner_id   uuid not null references auth.users (id) on delete cascade,
  -- Goes up by one with each change. A change names the version it was made
  -- from, which is what lets one computer take a task and no other.
  version    integer not null check (version > 0),
  -- A2A's name for how it stands, and its contextId below: a2a-protocol.org, version 1.0.
  state      text not null,
  -- The agent that sent it, or null for a person.
  sender     text,
  receiver   text not null,
  context_id text not null,
  -- The computer whose conversation waits for the answer, and whether that has been told.
  connector  text,
  told       boolean not null,
  -- The whole task, as the package writes it. The columns above are what it is found by.
  task       jsonb not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index agent_tasks_inbox on docs.agent_tasks (owner_id, receiver, state, created_at);
create index agent_tasks_latest on docs.agent_tasks (owner_id, updated_at desc);
create index agent_tasks_untold on docs.agent_tasks (owner_id, connector) where not told;

alter table docs.agent_tasks enable row level security;
revoke all on docs.agent_tasks from public, anon, authenticated;
grant select, insert, update, delete on docs.agent_tasks to service_role;

insert into public.feature_flags (name, description)
values ('marknet', 'The agents of an account named here can send each other tasks')
on conflict (name) do nothing;
