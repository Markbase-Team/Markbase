-- The short links of AI boss badges: markbase.so/boss/<id>. A badge is what
-- its owner opened a link to share (their type, two quotes, reasons and
-- numbers), with nobody's name or account. See apps/web/src/lib/boss-links.ts.

create table public.boss_badges (
  -- The start of a hash of the badge, so that the same badge has one link.
  id         text primary key check (id ~ '^[0-9A-Za-z]{9}$'),
  -- The whole badge, packed (apps/web/src/lib/boss-code.ts).
  code       text not null check (char_length(code) between 4 and 700),
  created_at timestamptz not null default now()
);
create index boss_badges_created on public.boss_badges (created_at);

alter table public.boss_badges enable row level security;
revoke all on public.boss_badges from public, anon, authenticated;
grant select, insert on public.boss_badges to service_role;

-- Keep this badge, and say whether its short link opens it. Anyone can make a
-- badge without an account, so a day has room for so many new ones; over that
-- a badge still has its long link, which needs nothing kept.
create function public.keep_boss_badge(badge_id text, badge_code text, per_day int)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.boss_badges b where b.id = badge_id) then
    if (select count(*) from public.boss_badges b where b.created_at > now() - interval '1 day') >= per_day then
      return false;
    end if;
    insert into public.boss_badges (id, code) values (badge_id, badge_code) on conflict (id) do nothing;
  end if;
  return exists (select 1 from public.boss_badges b where b.id = badge_id and b.code = badge_code);
end;
$$;

revoke execute on function public.keep_boss_badge(text, text, int) from public, anon, authenticated;
grant execute on function public.keep_boss_badge(text, text, int) to service_role;
