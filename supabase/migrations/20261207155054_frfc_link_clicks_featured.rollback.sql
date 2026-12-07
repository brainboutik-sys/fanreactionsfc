-- Undo supabase/migrations/20261207155054_frfc_link_clicks_featured.sql.
-- Not applied by the app or by CI. Run this only to put the link_type
-- check back. Delete the new rows first or the restored check fails.

delete from public.frfc_link_clicks
  where link_type in ('featured', 'featured_buy');

alter table public.frfc_link_clicks
  drop constraint if exists frfc_link_clicks_link_type_check;

alter table public.frfc_link_clicks
  add constraint frfc_link_clicks_link_type_check
  check (link_type in ('live', 'channel', 'poll', 'live_hub', 'streamwall_play'));

comment on column public.frfc_link_clicks.link_type is
  'live (watch-live links), channel (channel page), poll (article poll), live_hub (club-hub button during a match), or streamwall_play (Streamwall add or open). live_hub and streamwall_play are not live.';
