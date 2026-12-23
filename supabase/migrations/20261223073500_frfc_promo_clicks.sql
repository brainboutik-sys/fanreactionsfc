-- Banner click counts, separate from creator link clicks (frfc_link_clicks).
-- Not applied by the app or by CI. Run in the Supabase SQL editor
-- (project ref dsxijgrpxsfywxuffbmt) after merging. Until this runs,
-- promo-click.js accepts a click and the insert returns 503.
--
-- One row is: which placement, which homepage banner (when known), the
-- site path, and the time. No IP address, user agent, cookie, account or
-- other visitor identifier.
--
-- Placements:
--   home_banner             homepage Stream Builder banner
--   become_creator_studio   "Ask about Stream Builder Studio" on /become-a-creator
--
-- Rollback: supabase/migrations/20261223073500_frfc_promo_clicks.rollback.sql

create table if not exists public.frfc_promo_clicks (
  id bigint generated always as identity primary key,
  placement text not null,
  banner_id uuid,
  page_path text not null,
  created_at timestamptz not null default now(),
  constraint frfc_promo_clicks_placement_check check (placement in ('home_banner', 'become_creator_studio'))
);

comment on table public.frfc_promo_clicks is
  'One row per click on a promotional banner. Service role only. No visitor identifier. Separate from frfc_link_clicks.';

comment on column public.frfc_promo_clicks.placement is
  'home_banner (homepage banner) or become_creator_studio (Become a Creator Stream Builder Studio button).';

comment on column public.frfc_promo_clicks.banner_id is
  'frfc_promo_banners.id for the homepage slot, when the client sent one. Not a visitor id.';

comment on column public.frfc_promo_clicks.page_path is
  'Site path only, such as / or /become-a-creator. No query string.';

create index if not exists frfc_promo_clicks_created_at_idx
  on public.frfc_promo_clicks (placement, created_at desc);

alter table public.frfc_promo_clicks enable row level security;

revoke all on table public.frfc_promo_clicks from public, anon, authenticated;
revoke truncate on table public.frfc_promo_clicks from anon, authenticated;
grant select, insert, delete on table public.frfc_promo_clicks to service_role;

-- Counts per placement. The 90-day filter matches retention; clicks_7d
-- and clicks_30d are the subsets. security_invoker so a later grant
-- cannot bypass the table's row level security.
create or replace view public.frfc_promo_click_counts as
select
  placement,
  count(*) filter (where created_at >= now() - interval '7 days') as clicks_7d,
  count(*) filter (where created_at >= now() - interval '30 days') as clicks_30d,
  count(*) as clicks_90d
from public.frfc_promo_clicks
where created_at >= now() - interval '90 days'
group by placement;

alter view public.frfc_promo_click_counts set (security_invoker = true);

revoke all on table public.frfc_promo_click_counts from public, anon, authenticated;
grant select on table public.frfc_promo_click_counts to service_role;

-- Retention is 90 days. The daily retention-cleanup.js job deletes
-- older rows. pg_cron is not scheduled here.
