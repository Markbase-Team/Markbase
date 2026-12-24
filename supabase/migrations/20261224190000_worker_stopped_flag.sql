-- The switch that shuts ticket workers down from our side.
--
-- While this flag is on for an account, POST /api/v1/worker/claim tells that
-- account's worker to stop: it claims nothing and asks again every half hour
-- (a worker released before the switch backs off to every few minutes). It
-- reaches workers that use the API, 0.8.0 and later. An older one talks to the
-- database directly and is refused there already.
--
-- One account:
--   update public.feature_flags
--      set user_ids = array_append(user_ids, (select id from auth.users where email = '<them>')),
--          updated_at = now()
--    where name = 'worker-stopped';
-- Let it run again: the same with array_remove.
-- Everyone: set enabled = true, and false to undo it.
insert into public.feature_flags (name, description)
values ('worker-stopped', 'Stops the ticket worker of the accounts named here, or of everyone when enabled')
on conflict (name) do nothing;
