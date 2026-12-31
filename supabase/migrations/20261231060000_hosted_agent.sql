-- Markbase's Claude, the agent Markbase runs for an account that has none of
-- its own at hand (packages/features/docs/src/server/hosted-agent.ts).
--
-- Two new tables and one function. Nothing that exists changes, and without
-- the setting HOSTED_AGENT_DAILY_LIMIT nothing reads or writes them.

-- The conversations, as the panel shows them. What a tool was given is kept
-- without the text it wrote: that is in the document.
create table docs.hosted_chats (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references auth.users (id) on delete cascade,
  vault_id   uuid not null references docs.vaults (id) on delete cascade,
  title      text not null,
  turns      jsonb not null default '[]'::jsonb,
  doc_ids    uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index hosted_chats_owner on docs.hosted_chats (owner_id, vault_id, updated_at desc);

-- One row for each request, which stays when its conversation or its vault is
-- deleted: an account's free requests are given once.
create table docs.hosted_requests (
  id         uuid primary key,
  owner_id   uuid not null references auth.users (id) on delete cascade,
  vault_id   uuid references docs.vaults (id) on delete set null,
  chat_id    uuid references docs.hosted_chats (id) on delete set null,
  -- sha256 of the key its tools are called with, good while it runs.
  key_hash   text not null,
  -- In dollars: the most it may cost while it runs, what it did cost afterwards.
  cost       numeric not null check (cost >= 0),
  -- False for one that failed before it gave the person anything.
  counted    boolean not null default true,
  stop_asked boolean not null default false,
  started_at timestamptz not null default now(),
  ended_at   timestamptz
);
create index hosted_requests_owner on docs.hosted_requests (owner_id);
create index hosted_requests_started on docs.hosted_requests (started_at);

alter table docs.hosted_chats enable row level security;
alter table docs.hosted_requests enable row level security;
revoke all on docs.hosted_chats, docs.hosted_requests from public, anon, authenticated;
grant select, insert, update, delete on docs.hosted_chats to service_role;
grant select, insert, update on docs.hosted_requests to service_role;

-- What an account has used, and everyone together today (UTC).
create or replace function docs.hosted_standing(person uuid)
returns table (used integer, spent numeric, today numeric, running boolean)
language sql stable security invoker set search_path = '' as $$
  select
    (select count(*)::integer from docs.hosted_requests r where r.owner_id = person and r.counted),
    (select coalesce(sum(r.cost), 0) from docs.hosted_requests r where r.owner_id = person),
    (select coalesce(sum(r.cost), 0) from docs.hosted_requests r
      where r.started_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'),
    -- One whose server went away never ends: after six minutes it is over.
    exists (select 1 from docs.hosted_requests r
      where r.owner_id = person and r.ended_at is null and r.started_at > now() - interval '6 minutes');
$$;

-- Take one of an account's requests, and hold what it may cost. Starts happen
-- one after another, so that two at once cannot both take the last one, or
-- both the last of the day's money.
create or replace function docs.take_hosted_request(
  request uuid, person uuid, vault uuid, chat uuid, key_hash text,
  most_requests integer, most_spent numeric, most_today numeric, hold numeric, least_hold numeric
)
returns table (outcome text, granted numeric)
language plpgsql security invoker set search_path = '' as $$
declare
  now_at record;
  room numeric;
begin
  perform pg_advisory_xact_lock(hashtext('docs.hosted_requests'));
  select * into now_at from docs.hosted_standing(person);
  room := least(hold, most_spent - now_at.spent);
  if now_at.running then
    return query select 'running'::text, 0::numeric;
  elsif now_at.used >= most_requests or room < least_hold then
    return query select 'used'::text, 0::numeric;
  elsif now_at.today + room > most_today then
    return query select 'busy'::text, 0::numeric;
  else
    insert into docs.hosted_requests (id, owner_id, vault_id, chat_id, key_hash, cost)
    values (request, person, vault, chat, key_hash, room);
    return query select 'taken'::text, room;
  end if;
end;
$$;

revoke all on function docs.hosted_standing(uuid) from public, anon, authenticated;
revoke all on function docs.take_hosted_request(uuid, uuid, uuid, uuid, text, integer, numeric, numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function docs.hosted_standing(uuid) to service_role;
grant execute on function docs.take_hosted_request(uuid, uuid, uuid, uuid, text, integer, numeric, numeric, numeric, numeric) to service_role;
