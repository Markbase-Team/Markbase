-- What happens to an account's rows when the account is deleted.
--
-- Until now most tables named their account in a column with no foreign key,
-- so deleting a user (from the Supabase dashboard, say) left everything that
-- pointed at them in place. Production had the result: a deleted account's
-- desktop-app API key still authenticated, and its sync daemon called the API
-- every 30 seconds for days, each call failing to record its analytics event
-- (938 Postgres errors and 177 Auth warnings a day). A second deleted account
-- still had a key, a vault and two documents, one with live share links.
--
-- Three answers, by what the rows are:
--
--   1. Credentials, access and the account's own state go with the account
--      (ON DELETE CASCADE). A key, a session, a share grant or a secret that
--      outlives its account is a door left open.
--   2. Content others may depend on stays, and the account can't be deleted
--      while it owns any (ON DELETE RESTRICT): documents, vaults, folders,
--      assets. Other people edit these documents; deleting them along with
--      one account would take theirs too, history and all. An account with
--      content is deleted by a flow that hands it over or trashes it first.
--   3. Activity records stay, with the account id they were made with: the
--      foreign keys on user_analytics_events, funnel_events and
--      signup_sources go, so deleting an account no longer deletes its
--      history, and an event for an id that no longer exists is still
--      recorded.
--
-- Rows already orphaned (their account deleted before this) are removed
-- first, or the constraints could not be added.

-- ---------------------------------------------------------------------------
-- 0. Remove what deleted accounts left behind.
--
-- Content first: deleting a vault takes its documents, and a document takes
-- its members, links, comments, suggestions, steps and CRDT (existing
-- cascades).
delete from docs.vaults v where not exists (select 1 from auth.users u where u.id = v.owner_id);
delete from docs.documents d where not exists (select 1 from auth.users u where u.id = d.owner_id);
delete from docs.folders f where not exists (select 1 from auth.users u where u.id = f.owner_id);
delete from docs.assets a where not exists (select 1 from auth.users u where u.id = a.owner_id);

delete from docs.members t where not exists (select 1 from auth.users u where u.id = t.user_id);
delete from docs.onboarding_seeded t where not exists (select 1 from auth.users u where u.id = t.user_id);
delete from public.api_keys t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.agent_sessions t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.agent_spawn_requests t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.agent_message_requests t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.secrets t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.vault_secrets t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.user_plans t where not exists (select 1 from auth.users u where u.id = t.user_id);
delete from public.jobs t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.projects t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.project_docs t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.project_properties t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.tickets t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.skills t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.today_todos t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.learning_diaries t where not exists (select 1 from auth.users u where u.id = t.owner_id);
delete from public.work_logs t where not exists (select 1 from auth.users u where u.id = t.owner_id);

-- ---------------------------------------------------------------------------
-- 1. Credentials, access and the account's own state: deleted with it.
alter table docs.members              add constraint members_user_id_fkey              foreign key (user_id)  references auth.users (id) on delete cascade;
alter table docs.onboarding_seeded    add constraint onboarding_seeded_user_id_fkey    foreign key (user_id)  references auth.users (id) on delete cascade;
alter table public.api_keys           add constraint api_keys_owner_id_fkey            foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.agent_sessions     add constraint agent_sessions_owner_id_fkey      foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.agent_spawn_requests   add constraint agent_spawn_requests_owner_id_fkey   foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.agent_message_requests add constraint agent_message_requests_owner_id_fkey foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.secrets            add constraint secrets_owner_id_fkey             foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.vault_secrets      add constraint vault_secrets_owner_id_fkey       foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.user_plans         add constraint user_plans_user_id_fkey           foreign key (user_id)  references auth.users (id) on delete cascade;
alter table public.jobs               add constraint jobs_owner_id_fkey                foreign key (owner_id) references auth.users (id) on delete cascade;
-- Unreleased features: the account's own data.
alter table public.projects           add constraint projects_owner_id_fkey            foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.project_docs       add constraint project_docs_owner_id_fkey        foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.project_properties add constraint project_properties_owner_id_fkey  foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.tickets            add constraint tickets_owner_id_fkey             foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.skills             add constraint skills_owner_id_fkey              foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.today_todos        add constraint today_todos_owner_id_fkey         foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.learning_diaries   add constraint learning_diaries_owner_id_fkey    foreign key (owner_id) references auth.users (id) on delete cascade;
alter table public.work_logs          add constraint work_logs_owner_id_fkey           foreign key (owner_id) references auth.users (id) on delete cascade;

-- ---------------------------------------------------------------------------
-- 2. Content others may depend on: the account can't be deleted while it owns any.
alter table docs.documents add constraint documents_owner_id_fkey foreign key (owner_id) references auth.users (id) on delete restrict;
alter table docs.vaults    add constraint vaults_owner_id_fkey    foreign key (owner_id) references auth.users (id) on delete restrict;
alter table docs.folders   add constraint folders_owner_id_fkey   foreign key (owner_id) references auth.users (id) on delete restrict;
alter table docs.assets    add constraint assets_owner_id_fkey    foreign key (owner_id) references auth.users (id) on delete restrict;

-- The account columns the new keys check on delete, where nothing indexed them
-- yet (an unindexed foreign key makes every account deletion scan the table).
create index if not exists members_user_id_idx           on docs.members (user_id);
create index if not exists documents_owner_id_idx        on docs.documents (owner_id);
create index if not exists vaults_owner_id_idx           on docs.vaults (owner_id);
create index if not exists folders_owner_id_idx          on docs.folders (owner_id);
create index if not exists assets_owner_id_idx           on docs.assets (owner_id);
create index if not exists agent_sessions_owner_id_idx   on public.agent_sessions (owner_id);
create index if not exists jobs_owner_id_idx             on public.jobs (owner_id);
create index if not exists tickets_owner_id_idx          on public.tickets (owner_id);

-- ---------------------------------------------------------------------------
-- 3. Activity records: kept, with the id they were made with.
do $$
declare
  fk record;
begin
  for fk in
    select con.conrelid::regclass as tbl, con.conname
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
     where con.contype = 'f'
       and con.confrelid = 'auth.users'::regclass
       and con.conrelid in ('public.user_analytics_events'::regclass, 'public.funnel_events'::regclass, 'public.signup_sources'::regclass)
  loop
    execute format('alter table %s drop constraint %I', fk.tbl, fk.conname);
  end loop;
end $$;
