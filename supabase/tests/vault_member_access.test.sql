-- What a member of a team's vault may do with what it shares
-- (20261230080000_vault_member_access.sql). Olga owns the vault. Ed edits, Cam
-- comments and Vic views, each by the invite they took up.
begin;
select * from no_plan();

insert into auth.users (id, email, aud, role)
select ('00000000-0000-0000-0000-0000000000' || n)::uuid, who || '@access.test', 'authenticated', 'authenticated'
from (values ('b1', 'olga'), ('b2', 'ed'), ('b3', 'cam'), ('b4', 'vic')) p (n, who);
insert into docs.vaults (id, name, owner_id, kind) values
  ('00000000-0000-0000-0000-0000000000e1', 'Work', '00000000-0000-0000-0000-0000000000b1', 'team'),
  ('00000000-0000-0000-0000-0000000000e2', 'Vic''s own', '00000000-0000-0000-0000-0000000000b4', 'team');

create function pg_temp.doc(title text, path text, owner text, vault text default 'e1') returns void language sql as $$
  insert into docs.documents (title, path, owner_id, vault_id)
  values (title, path, ('00000000-0000-0000-0000-0000000000' || owner)::uuid, ('00000000-0000-0000-0000-0000000000' || vault)::uuid);
$$;
create function pg_temp.may(who text) returns text[] language sql as $$
  select coalesce(array_agg(d.title || ' ' || a.capability order by d.title), '{}')
  from docs.doc_access a join docs.documents d on d.id = a.doc_id
  where a.through = 'team' and a.user_id = ('00000000-0000-0000-0000-0000000000' || who)::uuid;
$$;

select pg_temp.doc('Plan', 'Knowledge/Plan.md', 'b1');
select pg_temp.doc('Diary', 'Private/Diary.md', 'b1');

-- 1. The invite's access is the member's.
insert into docs.vault_invites (vault_id, email, token, invited_by, capability) values
  ('00000000-0000-0000-0000-0000000000e1', 'cam@access.test', 'cam', '00000000-0000-0000-0000-0000000000b1', 'commenter'),
  ('00000000-0000-0000-0000-0000000000e1', 'vic@access.test', 'vic', '00000000-0000-0000-0000-0000000000b1', 'viewer');
insert into docs.vault_invites (vault_id, email, token, invited_by) values
  ('00000000-0000-0000-0000-0000000000e1', 'ed@access.test', 'ed', '00000000-0000-0000-0000-0000000000b1');
select docs.accept_vault_invite('ed', '00000000-0000-0000-0000-0000000000b2', 'ed@access.test');
select docs.accept_vault_invite('cam', '00000000-0000-0000-0000-0000000000b3', 'cam@access.test');
select docs.accept_vault_invite('vic', '00000000-0000-0000-0000-0000000000b4', 'vic@access.test');
select is(pg_temp.may('b2'), array['Plan editor'], 'an invite that says nothing makes an editor, as before');
select is(pg_temp.may('b3'), array['Plan commenter'], 'one for a commenter makes a commenter');
select is(pg_temp.may('b4'), array['Plan viewer'], 'and one for a viewer a viewer');

-- 2. It can be changed, and only to one of the three.
update docs.vault_members set capability = 'commenter' where user_id = '00000000-0000-0000-0000-0000000000b4';
select is(pg_temp.may('b4'), array['Plan commenter'], 'a change holds at once');
update docs.vault_members set capability = 'viewer' where user_id = '00000000-0000-0000-0000-0000000000b4';
select throws_ok($$ update docs.vault_members set capability = 'owner' where user_id = '00000000-0000-0000-0000-0000000000b4' $$,
  '23514', null, 'nobody is made an owner this way');

-- 3. Only an editor adds to what the vault shares. Everyone has their own files in it.
select lives_ok($$ select pg_temp.doc('Ed''s', 'Knowledge/Ed.md', 'b2') $$, 'an editor makes a shared file');
select lives_ok($$ select pg_temp.doc('Vic''s', 'Private/Vic.md', 'b4') $$, 'a viewer makes one of their own');
select throws_ok($$ select pg_temp.doc('Pushed', 'Knowledge/Pushed.md', 'b4') $$, '42501', null, 'but not a shared one');
select throws_ok($$ select pg_temp.doc('Pushed', 'Knowledge/Pushed.md', 'b3') $$, '42501', null, 'nor does a commenter');
select throws_ok($$ update docs.documents set path = 'Knowledge/Vic.md' where title = 'Vic''s' $$, '42501', null, 'nor move one there');
select lives_ok($$ select pg_temp.doc('Home', 'Knowledge/Home.md', 'b4', 'e2') $$, 'in a vault of their own a viewer shares what they like');
select throws_ok($$ update docs.documents set vault_id = '00000000-0000-0000-0000-0000000000e1' where title = 'Home' $$,
  '42501', null, 'and cannot bring it along to this one');

-- 4. What an editor shared stays shared, and theirs, when they are made a viewer.
update docs.vault_members set capability = 'viewer' where user_id = '00000000-0000-0000-0000-0000000000b2';
select lives_ok($$ update docs.documents set path = 'Knowledge/Notes/Ed.md' where title = 'Ed''s' $$, 'they can still file it');
select is(pg_temp.may('b1'), array['Ed''s owner'], 'and the vault''s owner still has it');
select lives_ok($$ select docs.remove_vault_member('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b2') $$, 'a viewer can be taken out');
select is((select owner_id from docs.documents where title = 'Ed''s'), '00000000-0000-0000-0000-0000000000b1'::uuid, 'and it is the owner''s then');

select * from finish();
rollback;
