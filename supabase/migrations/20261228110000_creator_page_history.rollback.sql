-- Undo supabase/migrations/20261228110000_creator_page_history.sql.
-- Not applied by the app or by CI. Dropping the history table deletes
-- the channel view snapshots recorded after the up migration. The title
-- column drop removes stored upload titles; published_at rows stay.

drop policy if exists "admins insert channel view history" on public.frfc_channel_view_history;
drop policy if exists "anyone can read channel view history" on public.frfc_channel_view_history;
drop index if exists public.frfc_channel_view_history_creator_recorded_idx;
drop table if exists public.frfc_channel_view_history;

alter table public.frfc_videos
  drop column if exists title;
