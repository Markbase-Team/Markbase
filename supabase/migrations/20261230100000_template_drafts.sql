-- Templates that the server writes from a person's words: how many an account
-- asked for in a day, and how many everyone did (no user_id). Each costs the
-- instance a call to a model, so both have a limit.
create table docs.template_drafts (
  day     date not null,
  user_id uuid references auth.users (id) on delete cascade,
  used    integer not null default 1,
  unique nulls not distinct (day, user_id)
);

alter table docs.template_drafts enable row level security;
revoke all on table docs.template_drafts from public, anon, authenticated;
grant all on table docs.template_drafts to service_role;

-- Count one more, if the account and the day have one left. The rows are
-- locked as they are counted, so drafts asked for at once cannot pass a limit.
create function docs.may_draft_template(account uuid, own_limit integer, all_limit integer)
returns boolean language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'UTC')::date;
begin
  insert into docs.template_drafts as d (day, user_id) values (today, account)
    on conflict (day, user_id) do update set used = d.used + 1 where d.used < own_limit;
  if not found then return false; end if;
  insert into docs.template_drafts as d (day, user_id) values (today, null)
    on conflict (day, user_id) do update set used = d.used + 1 where d.used < all_limit;
  return found;
end;
$$;

revoke all on function docs.may_draft_template(uuid, integer, integer) from public, anon, authenticated;
grant execute on function docs.may_draft_template(uuid, integer, integer) to service_role;
