-- The writes the worker actually makes, run as the worker actually runs them.
--
-- security_lockdown.test.sql asserts the permission matrix: which role may do
-- what to which table. It passed while the daemon was 401ing on every newly
-- discovered agent session, because "anon cannot INSERT into agent_sessions"
-- was both the assertion and the bug. A matrix cannot tell you which cells a
-- real code path needs.
--
-- So this file is the other half: for each write made on the worker's behalf,
-- the statement itself, as the role that runs it. The worker sends it to the
-- web API with its key, and the API runs it with the secret key (service_role).
-- It fails when a lockdown takes away something the worker needs -- which is
-- the failure the matrix cannot see.
--
-- Keep it in step with the worker: a new write in a worker endpoint belongs
-- here on the same commit.

begin;
select * from no_plan();

-- Fixtures owned by the worker's owner id, created before dropping privilege.
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-00000000aa01', 'worker@test.local', 'authenticated', 'authenticated')
on conflict (id) do nothing;

insert into public.projects (slug, name) values ('wtest', 'Worker test')
on conflict (slug) do nothing;

insert into public.tickets (id, project, title, description, requester, owner_id) values
  ('00000000-0000-0000-0000-0000000000c1', 'wtest', 'T', 'D', 'test',
   '00000000-0000-0000-0000-00000000aa01')
on conflict (id) do nothing;

insert into public.jobs (id, ticket_id, owner_id, status) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1',
   '00000000-0000-0000-0000-00000000aa01', 'queued')
on conflict (id) do nothing;

set local role service_role;

select is((public.claim_next_job('00000000-0000-0000-0000-00000000aa01', '0.8.0')).id,
  '00000000-0000-0000-0000-0000000000d1'::uuid,
  'the API claims the job on the worker''s behalf (POST /worker/claim)');
select lives_ok(
  $$ update public.jobs set claimed_at = now() where id = '00000000-0000-0000-0000-0000000000d1' and status = 'running' $$,
  'the API heartbeats the job (POST /worker/heartbeat)'
);
select lives_ok(
  $$ update public.tickets set cc_state = 'running', cc_last_run = now()
     where id = '00000000-0000-0000-0000-0000000000c1' $$,
  'the API reports progress onto the ticket (PATCH /tickets/:id)'
);
select lives_ok(
  $$ insert into public.ticket_messages (ticket_id, role, content)
     values ('00000000-0000-0000-0000-0000000000c1', 'assistant', 'done') $$,
  'the API posts the run''s reply (POST /tickets/:id/messages)'
);
select lives_ok(
  $$ update public.jobs set status = 'done', finished_at = now()
     where id = '00000000-0000-0000-0000-0000000000d1' $$,
  'the API finishes the job (POST /worker/jobs/:id/finish)'
);
select lives_ok(
  $$ update public.api_keys set claude_version = '2.1.276' where key_prefix = 'nothing_matches' $$,
  'the API records the Claude Code version (PATCH /worker/claude-version)'
);
select lives_ok(
  $$ select public.report_worker_repos('00000000-0000-0000-0000-00000000aa01', '[]'::jsonb) $$,
  'the API reports the worker''s repos (POST /worker/repos)'
);
select lives_ok(
  $$ select public.report_worker_sessions('00000000-0000-0000-0000-00000000aa01', '[]'::jsonb) $$,
  'the API reports the worker''s sessions (POST /worker/sessions)'
);
select lives_ok(
  $$ insert into public.agent_sessions
       (owner_id, name, provider, session_token, external_session_id, status)
     values ('00000000-0000-0000-0000-00000000aa01', 'discovered session',
             'claude_code', 'tok_api', 'ext_api', 'active') $$,
  'the API records a newly discovered agent session'
);
select lives_ok(
  $$ select public.take_repo_rescan('00000000-0000-0000-0000-00000000aa01') $$,
  'the API takes a rescan request (in the claim response)'
);
select lives_ok(
  $$ update public.agent_spawn_requests set claimed_at = now() where id = gen_random_uuid() $$,
  'the API claims a spawn request (POST /worker/agent-requests/:id/claim)'
);
select lives_ok(
  $$ update public.agent_message_requests set claimed_at = now() where id = gen_random_uuid() $$,
  'the API claims a message request'
);

reset role;
select * from finish();
rollback;
