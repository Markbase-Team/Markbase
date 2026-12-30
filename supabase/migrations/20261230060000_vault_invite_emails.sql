-- The invites to a vault that were mailed in the last day, so that nobody can
-- use invites to send mail by the hundred: so many a person, and so many to
-- one address whoever sends them. Over that the invite is still made, and its
-- link is the inviter's to send.
create table docs.vault_invite_emails (
  id bigint generated always as identity primary key,
  sender uuid not null references auth.users (id) on delete cascade,
  email text not null,
  sent_at timestamptz not null default now()
);
create index vault_invite_emails_sender on docs.vault_invite_emails (sender);
create index vault_invite_emails_sent on docs.vault_invite_emails (sent_at);

alter table docs.vault_invite_emails enable row level security;
revoke all on docs.vault_invite_emails from public, anon, authenticated;
grant select, insert, delete on docs.vault_invite_emails to service_role;

-- May this person mail this address now? Counts it when they may. Addresses
-- are kept for a day and no longer. One at a time, so that several invites
-- made together cannot pass the count between them.
create function docs.claim_invite_email(inviter uuid, address text, per_sender int, per_address int)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('docs.claim_invite_email'));
  delete from docs.vault_invite_emails e where e.sent_at < now() - interval '1 day';
  if (select count(*) from docs.vault_invite_emails e where e.sender = inviter) >= per_sender
     or (select count(*) from docs.vault_invite_emails e where e.email = address) >= per_address then
    return false;
  end if;
  insert into docs.vault_invite_emails (sender, email) values (inviter, address);
  return true;
end;
$$;

revoke execute on function docs.claim_invite_email(uuid, text, int, int) from public, anon, authenticated;
grant execute on function docs.claim_invite_email(uuid, text, int, int) to service_role;

-- An address no account may be made with is not invited either: the API asks
-- the same function Supabase Auth does.
grant execute on function public.refuse_disposable_signup(jsonb) to service_role;
