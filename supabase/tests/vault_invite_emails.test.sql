-- How many invites to a vault may be mailed in a day, by one person and to one address.
begin;
select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'a1@invites.test'),
  ('00000000-0000-4000-8000-0000000000a2', 'a2@invites.test');
create function pg_temp.claim(who int, address text) returns boolean language sql as
  $$ select docs.claim_invite_email(('00000000-0000-4000-8000-0000000000a' || who)::uuid, address, 3, 2) $$;

select is(pg_temp.claim(1, 'x@invites.test'), true, 'a first invite is mailed');
select is(pg_temp.claim(1, 'x@invites.test'), true, 'and a second to the same address');
select is(pg_temp.claim(1, 'x@invites.test'), false, 'the third is one too many for the address');
select is(pg_temp.claim(2, 'x@invites.test'), false, 'whoever sends it');
select is(pg_temp.claim(1, 'y@invites.test'), true, 'another address is mailed, refusals not counted');
select is(pg_temp.claim(1, 'z@invites.test'), false, 'until the sender has used up the day');
select is(pg_temp.claim(2, 'z@invites.test'), true, 'which is theirs alone');

update docs.vault_invite_emails set sent_at = now() - interval '25 hours' where email like '%@invites.test';
select is(pg_temp.claim(1, 'x@invites.test'), true, 'a day later both begin again');
select is((select count(*)::int from docs.vault_invite_emails where email like '%@invites.test'), 1, 'and yesterday''s addresses are gone');

select is(has_function_privilege('authenticated', 'docs.claim_invite_email(uuid, text, int, int)', 'EXECUTE'), false, 'a signed-in browser cannot claim one');
select is(has_table_privilege('authenticated', 'docs.vault_invite_emails', 'SELECT'), false, 'nor read who was mailed');

select * from finish();
rollback;
