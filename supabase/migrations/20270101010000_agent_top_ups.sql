-- Top-ups: credit a person buys to go on with Markbase's own agent after its
-- free requests (packages/features/docs/src/server/agent-credit.ts).
--
-- Only adds. The functions are replaced with ones that answer the code before
-- this exactly as they did: it gives no `rate`, and then nothing is paid from
-- a balance. Nothing writes the new table or column yet.

-- One row for each payment, written once it is paid. What was spent is not
-- here: that is `paid` in docs.hosted_requests, and a balance is the one less
-- the other.
create table docs.agent_top_ups (
  -- Stripe's Checkout Session. Stripe tells of one payment more than once.
  session    text primary key,
  -- Stripe's PaymentIntent, which a refund names.
  payment    text unique,
  -- No foreign key: the record of a payment stays when its account is deleted.
  owner_id   uuid not null,
  -- The credit it gave, in dollars. Tax is not in it.
  amount     numeric not null check (amount > 0),
  -- The part of that taken back, by a refund or a dispute.
  returned   numeric not null default 0 check (returned >= 0 and returned <= amount),
  -- False: paid with one of Stripe's test cards. Before the instance takes real
  -- money, take their credit away, since it pays for real requests:
  --   update docs.agent_top_ups set returned = amount where not live;
  live       boolean not null,
  created_at timestamptz not null default now()
);
create index agent_top_ups_owner on docs.agent_top_ups (owner_id, created_at desc);

alter table docs.agent_top_ups enable row level security;
revoke all on docs.agent_top_ups from public, anon, authenticated;
grant select, insert, update on docs.agent_top_ups to service_role;

-- What a request took from its account's balance, in the dollars the person
-- paid: held while it runs, like `cost`, and settled when it ends. Null: it was
-- one of the free ones.
alter table docs.hosted_requests add column paid numeric check (paid >= 0);

drop function docs.take_hosted_request(uuid, uuid, uuid, uuid, text, integer, numeric, numeric, numeric, numeric);
drop function docs.hosted_standing(uuid);

-- What an account has used of its free requests, what everyone's free ones
-- cost today (UTC), and what the account has left of what it bought.
create function docs.hosted_standing(person uuid)
returns table (used integer, spent numeric, today numeric, running boolean, balance numeric)
language sql stable security invoker set search_path = '' as $$
  select
    (select count(*)::integer from docs.hosted_requests r where r.owner_id = person and r.counted and r.paid is null),
    (select coalesce(sum(r.cost), 0) from docs.hosted_requests r where r.owner_id = person and r.paid is null),
    (select coalesce(sum(r.cost), 0) from docs.hosted_requests r
      where r.paid is null and r.started_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'),
    -- One whose server went away never ends: after six minutes it is over.
    exists (select 1 from docs.hosted_requests r
      where r.owner_id = person and r.ended_at is null and r.started_at > now() - interval '6 minutes'),
    (select coalesce(sum(t.amount - t.returned), 0) from docs.agent_top_ups t where t.owner_id = person)
    -- And one that never ended is not the person's to pay for.
    - (select coalesce(sum(r.paid), 0) from docs.hosted_requests r
        where r.owner_id = person and (r.ended_at is not null or r.started_at > now() - interval '6 minutes'));
$$;

-- Take a request, and hold what it may cost: a free one while there are any,
-- and then one from the balance, where a dollar of `cost` takes `rate` dollars.
-- The day's limit is on what Markbase gives away, so it does not stop a paid
-- one. Starts happen one after another, so that two at once cannot both take
-- the last one, or both the last of the money.
create function docs.take_hosted_request(
  request uuid, person uuid, vault uuid, chat uuid, key_hash text,
  most_requests integer, most_spent numeric, most_today numeric, hold numeric, least_hold numeric,
  rate numeric default null
)
returns table (outcome text, granted numeric, paying boolean)
language plpgsql security invoker set search_path = '' as $$
declare
  now_at record;
  room numeric;
  bought numeric;
  refused text;
begin
  perform pg_advisory_xact_lock(hashtext('docs.hosted_requests'));
  select * into now_at from docs.hosted_standing(person);
  room := least(hold, most_spent - now_at.spent);
  if now_at.running then
    return query select 'running'::text, 0::numeric, false;
    return;
  elsif now_at.used >= most_requests or room < least_hold then
    refused := 'used';
  elsif now_at.today + room > most_today then
    refused := 'busy';
  else
    insert into docs.hosted_requests (id, owner_id, vault_id, chat_id, key_hash, cost)
    values (request, person, vault, chat, key_hash, room);
    return query select 'taken'::text, room, false;
    return;
  end if;
  -- No rate, nothing for sale: `least` would pass over the null and give it away.
  bought := case when rate > 0 then least(hold, now_at.balance / rate) else 0 end;
  if bought < least_hold then
    return query select refused, 0::numeric, false;
    return;
  end if;
  insert into docs.hosted_requests (id, owner_id, vault_id, chat_id, key_hash, cost, paid)
  values (request, person, vault, chat, key_hash, bought, least(now_at.balance, bought * rate));
  return query select 'taken'::text, bought, true;
end;
$$;

revoke all on function docs.hosted_standing(uuid) from public, anon, authenticated;
revoke all on function docs.take_hosted_request(uuid, uuid, uuid, uuid, text, integer, numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function docs.hosted_standing(uuid) to service_role;
grant execute on function docs.take_hosted_request(uuid, uuid, uuid, uuid, text, integer, numeric, numeric, numeric, numeric, numeric) to service_role;

-- Who can buy credit, while it is being tried out. Off for everyone until an
-- account is added:
--   update public.feature_flags
--     set user_ids = array_append(user_ids, '<account id>'), updated_at = now()
--     where name = 'agent-top-ups';
insert into public.feature_flags (name, description)
values ('agent-top-ups', 'Lets the accounts named here, or everyone when enabled, buy credit for Markbase''s own agent')
on conflict (name) do nothing;
