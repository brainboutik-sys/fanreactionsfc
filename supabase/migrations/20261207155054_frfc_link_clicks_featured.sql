-- Featured club-slot clicks.
-- Not applied by the app or by CI. Run this file in the Supabase SQL
-- editor (project ref dsxijgrpxsfywxuffbmt) after merging. Until it runs,
-- link-click.js accepts featured and featured_buy but the write returns
-- 503 because of the check constraint.
--
-- Requires supabase/migrations/20261123085258_frfc_link_clicks_live_hub.sql.
-- Does not add a featured creator. Vincent adds that row by hand after
-- a Payment Link is paid. There is no webhook.
--
-- featured is a click on the paid Featured slot (profile or YouTube).
-- featured_buy is the "Feature your channel here" link. Neither is
-- counted as "live" or "channel". The counts view already groups by
-- link_type, so these show as their own rows. No view change.
--
-- Rollback: supabase/migrations/20261207155054_frfc_link_clicks_featured.rollback.sql

alter table public.frfc_link_clicks
  drop constraint if exists frfc_link_clicks_link_type_check;

alter table public.frfc_link_clicks
  add constraint frfc_link_clicks_link_type_check
  check (link_type in ('live', 'channel', 'poll', 'live_hub', 'streamwall_play', 'featured', 'featured_buy'));

comment on column public.frfc_link_clicks.link_type is
  'live (watch-live links), channel (channel page), poll (article poll), live_hub (club-hub button during a match), streamwall_play (Streamwall add or open), featured (paid club slot), or featured_buy (Feature your channel here). featured and featured_buy are not live or channel.';
