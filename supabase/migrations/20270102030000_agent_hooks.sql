-- Agents that run on their maker's servers, and are started by a webhook: Grok
-- Bot. Its tasks wait in docs.agent_tasks like any other agent's, and Marknet
-- calls the address here to say that there is one
-- (packages/features/docs/src/server/agent-hooks.ts).
--
-- One new table. Nothing that exists changes.

create table docs.agent_hooks (
  owner_id   uuid not null references auth.users (id) on delete cascade,
  -- Its id on Marknet, such as grok-bot.
  agent      text not null,
  url        text not null,
  -- The key the webhook asks for, encrypted (AES-256-GCM, SECRETS_ENCRYPTION_KEY).
  key_ciphertext text not null,
  key_iv         text not null,
  key_tag        text not null,
  -- The connection it uses Markbase with, known from the first task it opens.
  connection_id uuid references public.api_keys (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (owner_id, agent)
);

alter table docs.agent_hooks enable row level security;
revoke all on docs.agent_hooks from public, anon, authenticated;
grant select, insert, update, delete on docs.agent_hooks to service_role;
