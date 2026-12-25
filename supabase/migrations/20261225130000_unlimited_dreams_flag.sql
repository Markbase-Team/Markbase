-- The switch that lifts the limit of one free dream (dream-runs.ts in
-- packages/features/docs/src/server) for the accounts it names. Off for
-- everyone until an account is added:
--
--   update public.feature_flags
--     set user_ids = array_append(user_ids, '<account id>'), updated_at = now()
--     where name = 'unlimited-dreams';

insert into public.feature_flags (name, description)
values ('unlimited-dreams', 'Lets the accounts named here, or everyone when enabled, start more dreams than the one free one')
on conflict (name) do nothing;
