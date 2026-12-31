-- Who can open what in a team vault, and what turning one into the other does
-- (20261224160000_team_vaults.sql). Olga owns the vault, Tim is in it, Uma is
-- signed in and nobody invited her.
--
-- Run: `supabase test db` (local stack, all migrations applied).

begin;
select * from no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'olga@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a2', 'tim@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a3', 'uma@test.local', 'authenticated', 'authenticated');
insert into docs.vaults (id, name, owner_id) values
  ('00000000-0000-0000-0000-0000000000f1', 'Work', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f2', 'Tim''s', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000f3', 'Olga''s other', '00000000-0000-0000-0000-0000000000a1');

create function pg_temp.doc(title text, path text, owner text, dream_page text default null, gone boolean default false)
returns void language sql as $$
  insert into docs.documents (title, path, owner_id, vault_id, is_dream, dream_page_id, deleted_at)
  values (title, path, ('00000000-0000-0000-0000-0000000000' || owner)::uuid, '00000000-0000-0000-0000-0000000000f1',
          dream_page is not null, dream_page, case when gone then now() end);
$$;
create function pg_temp.id(t text) returns uuid language sql as $$ select id from docs.documents where title = t $$;
-- What each person may do with each document that is not their own.
create function pg_temp.may(who text) returns text[] language sql as $$
  select coalesce(array_agg(d.title || ' ' || a.capability order by d.title, a.capability), '{}')
  from docs.doc_access a join docs.documents d on d.id = a.doc_id
  where a.user_id = ('00000000-0000-0000-0000-0000000000' || who)::uuid;
$$;
create function pg_temp.at(t text) returns text language sql as $$ select path from docs.documents where title = t $$;

select pg_temp.doc('Plan', 'Plan.md', 'a1');
select pg_temp.doc('Rates', 'Company/Rates.md', 'a1');
select pg_temp.doc('Diary', 'Private/Diary.md', 'a1');
select pg_temp.doc('Loose', null, 'a1');
select pg_temp.doc('Filed', 'Knowledge/Filed.md', 'a1');
select pg_temp.doc('Trashed', 'Knowledge/Trashed.md', 'a1', null, true);
select pg_temp.doc('Moved', 'Private/Moved.md', 'a1');
select pg_temp.doc('Layout', 'dream/Template/Runbooks/Layout.md', 'a1');
select pg_temp.doc('Old page', 'dream/Old page.md', 'a1', 'p1');
select pg_temp.doc('Old page moved', 'infra/Old page moved.md', 'a1', 'p2');
insert into docs.dreams (vault_id, project_id) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000c1');
insert into docs.dream_texts (vault_id, doc_id, read) values ('00000000-0000-0000-0000-0000000000f1', pg_temp.id('Diary'), 'secret');

-- ---------------------------------------------------------------------------
-- 1. A personal vault gives nobody anything, wherever its files are.
insert into docs.vault_members (vault_id, user_id) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2');
select is(pg_temp.may('a2'), '{}', 'a row in vault_members is worth nothing while the vault is personal');
delete from docs.vault_members;

-- ---------------------------------------------------------------------------
-- 2. Making it a team's: only what was chosen is shared.
select throws_ok($$ select docs.make_team_vault('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2', '[]') $$,
  'P0002', null, 'only its owner can make a vault a team''s');
update docs.dreams set run_id = '00000000-0000-0000-0000-0000000000c2' where vault_id = '00000000-0000-0000-0000-0000000000f1';
select throws_ok($$ select docs.make_team_vault('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '[]') $$,
  '55006', null, 'not while its dream runs: the pages it is saving can quote anything');
update docs.dreams set run_id = null where vault_id = '00000000-0000-0000-0000-0000000000f1';
select is(
  docs.make_team_vault('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', jsonb_build_array(
    jsonb_build_object('id', pg_temp.id('Plan'), 'from', 'Plan.md', 'to', 'Knowledge/Plan.md'),
    -- Made private after it was chosen.
    jsonb_build_object('id', pg_temp.id('Moved'), 'from', 'Moved.md', 'to', 'Knowledge/Moved.md'))),
  '00000000-0000-0000-0000-0000000000c1'::uuid, 'it returns the dream''s project');
insert into docs.vault_members (vault_id, user_id) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2');
select is(pg_temp.may('a2'), array['Plan editor'], 'a teammate can edit what was chosen, and open nothing else');
select is(pg_temp.may('a3'), '{}', 'someone who was not invited can open nothing');
select is(pg_temp.at('Filed'), 'Private/Knowledge/Filed.md', 'what was under Knowledge and not chosen is moved out');
select is(pg_temp.at('Trashed'), 'Private/Knowledge/Trashed.md', 'and so is one in the trash, which could be restored');
select is(pg_temp.at('Layout'), 'Private/Template/Runbooks/Layout.md', 'a template is the team''s, so one that nobody chose to share is moved out');
select is(pg_temp.at('Rates'), 'Company/Rates.md', 'the rest stays where it is, and private');
select is(pg_temp.at('Old page') || ', ' || pg_temp.at('Old page moved'), 'Private/Old dream pages/Old page.md, Private/Old dream pages/infra/Old page moved.md',
  'the old dream pages are the owner''s own files');
select is((select count(*)::int from docs.documents where vault_id = '00000000-0000-0000-0000-0000000000f1' and is_dream), 0, 'and not the dream''s any more');
select is((select count(*)::int from docs.dreams where vault_id = '00000000-0000-0000-0000-0000000000f1') + (select count(*)::int from docs.dream_texts where vault_id = '00000000-0000-0000-0000-0000000000f1'), 0, 'nothing the dream read is kept');
select throws_ok($$ select docs.make_team_vault('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '[]') $$,
  'P0002', null, 'a team vault is not made one again');

select ok(docs.shared_in_team('dream/Template/A.md', false) and not docs.shared_in_team('dream/A.md', false), 'a template is everyone''s in a team vault, no other file a person put in the dream''s folder');

-- ---------------------------------------------------------------------------
-- 3. Private is its author's alone, the vault's owner included.
select pg_temp.doc('Tim note', 'Tim note.md', 'a2');
select pg_temp.doc('Tim private', 'Private/Tim private.md', 'a2');
select pg_temp.doc('Tim lower', 'knowledge/Tim lower.md', 'a2');
select pg_temp.doc('Tim odd', '/Knowledge/Tim odd.md', 'a2');
select pg_temp.doc('Tim shared', 'Knowledge/Tim shared.md', 'a2');
select pg_temp.doc('Page', 'dream/Page.md', 'a1', 'p3');
select pg_temp.doc('Page kept', 'Private/Page kept.md', 'a1', 'p4');
select pg_temp.doc('Page kept oddly', './/private//Page kept oddly.md', 'a1', 'p5');
select is(pg_temp.may('a1'), array['Tim shared owner'], 'the owner can open what a teammate shared, and none of their private files');
select is(pg_temp.may('a2'), array['Page editor', 'Plan editor'], 'a teammate can open the dream''s pages, but not one its owner made private');
insert into docs.documents (title, owner_id, vault_id, tab_group_id, position, created_at)
  select v.title, d.owner_id, d.vault_id, d.tab_group_id, 0, d.created_at + interval '1 minute'
  from (values ('Diary tab', 'Diary'), ('Plan tab', 'Plan')) as v (title, of) join docs.documents d on d.title = v.of;
select is(pg_temp.may('a2'), array['Page editor', 'Plan editor', 'Plan tab editor'], 'a second tab is where its document is');
update docs.documents set path = 'Private/Plan.md' where title = 'Plan';
select is(pg_temp.may('a2'), array['Page editor'], 'made private, a document and its tabs are closed at once');
update docs.documents set path = 'Knowledge/Plan.md', vault_id = '00000000-0000-0000-0000-0000000000f3' where title = 'Plan';
select is(pg_temp.may('a2'), array['Page editor'], 'a tab left behind when its document went to another vault is private');
update docs.documents set vault_id = '00000000-0000-0000-0000-0000000000f1' where title = 'Plan';
update docs.documents set path = 'Knowledge/Plan.md' where title = 'Plan';
insert into docs.members (doc_id, user_id, capability) values
  (pg_temp.id('Diary'), '00000000-0000-0000-0000-0000000000a3', 'viewer'),
  (pg_temp.id('Plan'), '00000000-0000-0000-0000-0000000000a2', 'viewer');
select is(pg_temp.may('a3'), array['Diary viewer'], 'sharing one document gives that document and nothing else');

-- ---------------------------------------------------------------------------
-- 4. The functions that serve documents agree.
create function pg_temp.live(who text, t text) returns text language sql as $$
  select set_config('request.jwt.claims', format('{"sub": "00000000-0000-0000-0000-0000000000%s", "role": "authenticated"}', who), true);
  select docs.crdt_topic_capability('doc:' || pg_temp.id(t));
$$;
select is(pg_temp.live('a2', 'Plan'), 'editor', 'live edits: a teammate edits, the highest of two grants');
select is(pg_temp.live('a2', 'Diary'), null, 'live edits: not a private document');
select is(pg_temp.live('a1', 'Tim private'), null, 'live edits: nor may the owner');
select is(pg_temp.live('a1', 'Tim shared'), 'owner', 'live edits: the owner, on what a teammate shared');
select is(pg_temp.live('a3', 'Plan'), null, 'live edits: not someone uninvited');

create function pg_temp.listed(who text) returns text[] language sql as $$
  select coalesce(array_agg(title order by title), '{}') from docs.query_documents(('00000000-0000-0000-0000-0000000000' || who)::uuid, '{}', 100, '00000000-0000-0000-0000-0000000000f1');
$$;
select is(pg_temp.listed('a2'), array['Page', 'Plan', 'Plan tab', 'Tim lower', 'Tim note', 'Tim odd', 'Tim private', 'Tim shared'], 'views: a teammate''s own and what is shared');
select is(pg_temp.listed('a3'), array['Diary'], 'views: only the one document shared with them');
select is('Tim private' = any (pg_temp.listed('a1')), false, 'views: the owner does not see a teammate''s private file');

create function pg_temp.opens(who text, vault uuid) returns text[] language sql as $$
  select coalesce(array_agg(title order by title), '{}') from docs.visible_documents(('00000000-0000-0000-0000-0000000000' || who)::uuid, vault);
$$;
select is(pg_temp.opens('a2', null), pg_temp.listed('a2'), 'the list: the same documents');
select is(pg_temp.opens('a2', '00000000-0000-0000-0000-0000000000f1'), pg_temp.listed('a2'), 'the list of the vault: the same documents');
select is(pg_temp.opens('a3', null), array['Diary'], 'the list: what was shared by itself');
select is(pg_temp.opens('a3', '00000000-0000-0000-0000-0000000000f1'), '{}', 'which is not in the list of a vault someone is not in');

insert into docs.doc_crdt (doc_id, state, version, updated_at)
  select id, '', 1, now() from docs.documents where vault_id = '00000000-0000-0000-0000-0000000000f1';
create function pg_temp.fed(who text) returns text[] language sql as $$
  select coalesce(array_agg(d.title order by d.title), '{}') from docs.crdt_changes(('00000000-0000-0000-0000-0000000000' || who)::uuid, '2000-01-01', '00000000-0000-0000-0000-0000000000f1') c join docs.documents d on d.id = c.doc_id;
$$;
select is(pg_temp.fed('a2'), pg_temp.listed('a2'), 'the synced folder''s feed gives a teammate the same documents');
select is(pg_temp.fed('a1'), pg_temp.listed('a1'), 'and the owner');

-- ---------------------------------------------------------------------------
-- 5. Invites.
insert into docs.vault_invites (vault_id, email, token, invited_by, expires_at) values
  ('00000000-0000-0000-0000-0000000000f1', 'uma@test.local', 'good', '00000000-0000-0000-0000-0000000000a1', now() + interval '1 day'),
  ('00000000-0000-0000-0000-0000000000f1', 'late@test.local', 'late', '00000000-0000-0000-0000-0000000000a1', now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000000f3', 'uma@test.local', 'personal', '00000000-0000-0000-0000-0000000000a1', now() + interval '1 day');
select is(docs.accept_vault_invite('good', '00000000-0000-0000-0000-0000000000a2', 'tim@test.local'), null, 'an invite is not another address''s');
select is(docs.accept_vault_invite('late', '00000000-0000-0000-0000-0000000000a3', 'late@test.local'), null, 'nor good for ever');
select is(docs.accept_vault_invite('personal', '00000000-0000-0000-0000-0000000000a3', 'uma@test.local'), null, 'nor into a personal vault');
select is(docs.accept_vault_invite('none', '00000000-0000-0000-0000-0000000000a3', 'uma@test.local'), null, 'nor made up');
select is(pg_temp.may('a3'), array['Diary viewer'], 'and none of those let anyone in');
select is(docs.accept_vault_invite('good', '00000000-0000-0000-0000-0000000000a3', ' Uma@Test.local'), '00000000-0000-0000-0000-0000000000f1'::uuid, 'the person it is for gets in');
select is('Plan editor' = any (pg_temp.may('a3')), true, 'and can open what is shared');
select is(docs.accept_vault_invite('good', '00000000-0000-0000-0000-0000000000a3', 'uma@test.local'), null, 'once');

-- ---------------------------------------------------------------------------
-- 6. Leaving, and going back to personal.
select throws_ok($$ select docs.make_personal_vault('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1') $$,
  '23503', null, 'a vault with someone else in it stays a team''s');
insert into docs.vault_invites (vault_id, email, token, invited_by) values ('00000000-0000-0000-0000-0000000000f1', 'tim@test.local', 'tim-1', '00000000-0000-0000-0000-0000000000a1');
select docs.accept_vault_invite('tim-1', '00000000-0000-0000-0000-0000000000a2', 'tim@test.local');
insert into docs.vault_invites (vault_id, email, token, invited_by) values
  ('00000000-0000-0000-0000-0000000000f1', 'tim@test.local', 'tim-2', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000f1', 'vic@test.local', 'vic', '00000000-0000-0000-0000-0000000000a1');
insert into docs.links (doc_id, token, mode, capability, created_by) values
  (pg_temp.id('Tim shared'), 'tims', 'member', 'editor', '00000000-0000-0000-0000-0000000000a2'),
  (pg_temp.id('Tim shared'), 'olgas', 'guest', 'viewer', '00000000-0000-0000-0000-0000000000a1'),
  (pg_temp.id('Tim private'), 'tims own', 'guest', 'viewer', '00000000-0000-0000-0000-0000000000a2');
insert into docs.members (doc_id, user_id, capability) values (pg_temp.id('Tim shared'), '00000000-0000-0000-0000-0000000000a2', 'editor');
insert into docs.assets (vault_id, owner_id, path, sha256, size_bytes) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2', 'assets/tim.png', 'tim', 1),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2', 'assets/image.png', 'tim image', 1),
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', 'assets/olga.png', 'olga', 1),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a2', 'assets/image.png', 'another image', 1);
-- Their own file is at the second place the image would go.
insert into docs.assets (id, vault_id, owner_id, path, sha256, size_bytes) values
  ('abcd1234-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2', 'assets/logo.v2.png', 'tim logo', 1),
  (default, '00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a2', 'assets/logo.v2.png', 'another logo', 1),
  (default, '00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a2', 'Private/assets/logo.v2.png', 'a third logo', 1);
select docs.remove_vault_member('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2');
select is((select array_agg(token order by token) from docs.links where revoked_at is null), array['olgas', 'tims own'], 'a link they made to what stays is closed, not the owner''s, nor one to what they take along');
select is((select array_agg(token order by token) from docs.vault_invites where vault_id = '00000000-0000-0000-0000-0000000000f1' and accepted_at is null), array['late', 'vic'], 'an invite still waiting for them is gone');
select is(docs.accept_vault_invite('tim-2', '00000000-0000-0000-0000-0000000000a2', 'tim@test.local'), null, 'so it does not let them back in');
select is((select array_agg(path || ' ' || sha256 || ' ' || coalesce(stored_in::text, 'here') order by path collate "C") from docs.assets where vault_id = '00000000-0000-0000-0000-0000000000f2'),
  array['Private/assets/image.png tim image 00000000-0000-0000-0000-0000000000f1', 'Private/assets/logo.v2-abcd1234.png tim logo 00000000-0000-0000-0000-0000000000f1', 'Private/assets/logo.v2.png a third logo here',
    'assets/image.png another image here', 'assets/logo.v2.png another logo here', 'assets/tim.png tim 00000000-0000-0000-0000-0000000000f1'],
  'their images go along, over nothing that is there, and nobody else''s do');
select is(pg_temp.may('a2'), array['Plan viewer'], 'someone who left keeps only what was shared with them by itself');
select is((select owner_id from docs.documents where title = 'Tim shared'), '00000000-0000-0000-0000-0000000000a1'::uuid, 'what they shared stays, as the owner''s');
select is((select array_agg(path order by path collate "C") from docs.documents where vault_id = '00000000-0000-0000-0000-0000000000f2'),
  array['Private//Knowledge/Tim odd.md', 'Private/Tim note.md', 'Private/Tim private.md', 'Private/knowledge/Tim lower.md'], 'what was private goes with them, private');
select is((select count(*)::int from docs.documents where owner_id = '00000000-0000-0000-0000-0000000000a2' and vault_id = '00000000-0000-0000-0000-0000000000f1'), 0, 'and nothing of theirs is left behind');
select docs.remove_vault_member('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a2');

delete from docs.vault_members;
select docs.make_personal_vault('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1');
select is(pg_temp.at('Rates') || ', ' || pg_temp.at('Loose') || ', ' || pg_temp.at('Diary') || ', ' || pg_temp.at('Plan') || ', ' || pg_temp.at('Page'),
  'Private/Company/Rates.md, Private/Loose.md, Private/Diary.md, Knowledge/Plan.md, dream/Page.md', 'going back, what was private stays out of the dream');
select is((select count(*)::int from docs.vault_invites where vault_id = '00000000-0000-0000-0000-0000000000f1' and accepted_at is null), 0, 'and no invite is left waiting');

-- ---------------------------------------------------------------------------
-- 7. Deleting a team vault leaves a member's private files.
select docs.make_team_vault('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', '[]');
insert into docs.vault_members (vault_id, user_id) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a3');
select pg_temp.doc('Uma shared', 'Knowledge/Uma shared.md', 'a3');
select pg_temp.doc('Uma private', 'Uma private.md', 'a3');
insert into docs.assets (vault_id, owner_id, path, sha256, size_bytes) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a3', 'assets/uma.png', 'uma', 1);
delete from docs.vaults where id = '00000000-0000-0000-0000-0000000000f1';
select is((select array_agg(d.title || ' in ' || v.name || ' at ' || d.path) from docs.documents d join docs.vaults v on v.id = d.vault_id where d.owner_id = '00000000-0000-0000-0000-0000000000a3'),
  array['Uma private in My Vault at Private/Uma private.md'], 'a member keeps their private file, in a vault made for it');
select is((select array_agg(path || ' ' || stored_in) from docs.assets where owner_id = '00000000-0000-0000-0000-0000000000a3'), array['assets/uma.png 00000000-0000-0000-0000-0000000000f1'], 'and its images');

select * from finish();
rollback;
