-- Security lockdown, stage 2, the last step: the public key's grants go.
--
-- 20261028100000 and 20261029120000 moved document state and the ticket worker
-- behind the web API and kept the direct path open behind two switches. Both
-- switches have been off since 2026-12-24, so nothing here changes what a client
-- can do: a direct call was refused before this and is refused after it. What
-- changes is that the refusal no longer hangs on a row in docs.app_config.
--
-- The server is unaffected. It uses the secret key's role, whose grants are
-- stated again at the end.
--
-- There is no switch to turn back on afterwards. Undoing this is a migration
-- that grants the access again.

-- ---------------------------------------------------------------------------
-- 1. The tables.
--
-- RLS stays on with no policy for the public roles, so a grant restored by
-- mistake still shows nothing.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'api_keys', 'jobs', 'tickets', 'ticket_messages', 'projects', 'user_plans',
    'agent_sessions', 'agent_spawn_requests', 'agent_message_requests',
    'workers', 'worker_repos', 'worker_sessions'
  ] loop
    execute format('drop policy if exists %I on public.%I',
      'worker public access until workers update', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

drop policy if exists "crdt public access until clients update" on docs.doc_crdt;
revoke all on docs.doc_crdt from public, anon, authenticated;

-- The one direct read left: the board and the sidebar read the signed-in
-- user's own tickets and subscribe to changes on them. The "tickets owner
-- reads" policy keeps it to their own rows.
grant select on public.tickets to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The worker's functions: the same bodies without the switch's guard, and
--    no EXECUTE for a public caller. pg_cron runs reclaim_stale as the owner.
-- ---------------------------------------------------------------------------
create or replace function public.claim_next_job(p_owner_id uuid, p_version text default null)
returns public.jobs
language plpgsql
as $$
declare
  job public.jobs;
begin
  -- Presence stamp on EVERY poll, including the idle (no-job) path below.
  insert into public.workers (owner_id, last_poll_at, worker_version)
    values (p_owner_id, now(), p_version)
    on conflict (owner_id) do update
      set last_poll_at   = now(),
          worker_version = coalesce(excluded.worker_version, public.workers.worker_version);

  select * into job from public.jobs
    where status = 'queued' and owner_id = p_owner_id
    order by created_at
    for update skip locked
    limit 1;
  if not found then
    return null;
  end if;
  update public.jobs set status = 'running', claimed_at = now()
    where id = job.id
    returning * into job;
  return job;
end;
$$;

create or replace function public.reclaim_stale()
returns void
language plpgsql
as $$
begin
  update public.jobs
    set status = 'error', error = 'timed out', finished_at = now()
    where status = 'running' and claimed_at < now() - interval '5 minutes';

  update public.tickets
    set cc_state = 'error',
        cc_summary = 'Run interrupted — the worker stopped, slept, or restarted. Click Run again to retry.'
    where cc_state = 'running' and cc_last_run < now() - interval '5 minutes';

  update public.tickets t
    set cc_state = 'error',
        cc_summary = 'Queue entry was lost. Click Run again to retry.'
    where t.cc_state = 'queued'
      and t.cc_last_run < now() - interval '10 minutes'
      and not exists (
        select 1 from public.jobs j
        where j.ticket_id = t.id and j.status in ('queued', 'running')
      );
end;
$$;

create or replace function public.report_worker_repos(p_owner_id uuid, p_repos jsonb)
returns void
language plpgsql
as $$
begin
  delete from public.worker_repos where owner_id = p_owner_id;
  insert into public.worker_repos (owner_id, cwd, remote, branch, status, last_active)
  select
    p_owner_id,
    e ->> 'cwd',
    e ->> 'remote',
    e ->> 'branch',
    e ->> 'status',
    (e ->> 'last_active')::timestamptz
  from jsonb_array_elements(coalesce(p_repos, '[]'::jsonb)) e
  where e ->> 'cwd' is not null;
end;
$$;

create or replace function public.report_worker_sessions(p_owner_id uuid, p_sessions jsonb)
returns void
language plpgsql
as $$
begin
  delete from public.worker_sessions where owner_id = p_owner_id;
  insert into public.worker_sessions (owner_id, session_id, repo_cwd, title, last_active)
  select
    p_owner_id,
    e ->> 'session_id',
    e ->> 'repo_cwd',
    e ->> 'title',
    (e ->> 'last_active')::timestamptz
  from jsonb_array_elements(coalesce(p_sessions, '[]'::jsonb)) e
  where e ->> 'session_id' is not null;
end;
$$;

create or replace function public.request_repo_rescan(p_owner_id uuid)
returns void
language plpgsql
as $$
begin
  insert into public.workers (owner_id, last_poll_at, rescan_requested_at)
    values (p_owner_id, 'epoch', now())
    on conflict (owner_id) do update
      set rescan_requested_at = now();
end;
$$;

create or replace function public.take_repo_rescan(p_owner_id uuid)
returns boolean
language plpgsql
as $$
declare
  requested boolean;
begin
  update public.workers
    set rescan_requested_at = null
    where owner_id = p_owner_id and rescan_requested_at is not null
    returning true into requested;
  return coalesce(requested, false);
end;
$$;

revoke execute on function
  public.claim_next_job(uuid, text),
  public.reclaim_stale(),
  public.report_worker_repos(uuid, jsonb),
  public.report_worker_sessions(uuid, jsonb),
  public.take_repo_rescan(uuid),
  public.request_repo_rescan(uuid)
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The switches.
-- ---------------------------------------------------------------------------
drop function if exists public.worker_public_access();
drop function if exists docs.crdt_public_access();
delete from docs.app_config where key in ('worker_public_access', 'crdt_public_access');

-- ---------------------------------------------------------------------------
-- 4. What the server needs, by name: revoking from PUBLIC takes EXECUTE from
--    service_role too wherever that is where it came from (20261029190000).
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on table
  public.api_keys,
  public.jobs,
  public.tickets,
  public.ticket_messages,
  public.projects,
  public.user_plans,
  public.agent_sessions,
  public.agent_spawn_requests,
  public.agent_message_requests,
  public.workers,
  public.worker_repos,
  public.worker_sessions,
  docs.doc_crdt
to service_role;

grant execute on function
  public.claim_next_job(uuid, text),
  public.reclaim_stale(),
  public.report_worker_repos(uuid, jsonb),
  public.report_worker_sessions(uuid, jsonb),
  public.take_repo_rescan(uuid),
  public.request_repo_rescan(uuid)
to service_role;
