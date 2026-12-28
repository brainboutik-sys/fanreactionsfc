-- Creator-page history: channel total views, and titles on stored uploads.
-- Not applied by the app or by CI. Run this file in the Supabase SQL editor
-- (project ref dsxijgrpxsfywxuffbmt) after merge. Until then the YouTube
-- sync skips the new writes, and creator pages hide the views graph and
-- fall back to titles already stored on frfc_streamers.
--
-- Channel view history cannot be backfilled. Rows start on the first
-- sync after this table exists. channels.list already returns
-- statistics.viewCount, so saving it adds no YouTube quota.
--
-- frfc_videos.title is the playlist snippet.title already fetched by
-- sync-background.js. No extra videos.list call.
--
-- Rollback: supabase/migrations/20261228110000_creator_page_history.rollback.sql

create table if not exists public.frfc_channel_view_history (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.frfc_streamers (id) on delete cascade,
  view_count bigint not null,
  recorded_at timestamptz not null default now()
);

comment on table public.frfc_channel_view_history is
  'One row per creator per YouTube sync. view_count is channels.list statistics.viewCount. History starts when this table is first written; it is not backfilled.';

comment on column public.frfc_channel_view_history.view_count is
  'Channel total views at sync time. YouTube may round public counts.';

create index if not exists frfc_channel_view_history_creator_recorded_idx
  on public.frfc_channel_view_history (creator_id, recorded_at desc);

alter table public.frfc_channel_view_history enable row level security;

revoke all on table public.frfc_channel_view_history from public, anon, authenticated;
grant select on table public.frfc_channel_view_history to anon, authenticated;
-- Admin's manual sync inserts as a signed-in user; the policy below limits it to admins.
grant insert on table public.frfc_channel_view_history to authenticated;
grant select, insert, update, delete on table public.frfc_channel_view_history to service_role;
revoke truncate on table public.frfc_channel_view_history from anon, authenticated;

drop policy if exists "anyone can read channel view history" on public.frfc_channel_view_history;
create policy "anyone can read channel view history"
  on public.frfc_channel_view_history
  for select
  to anon, authenticated
  using (true);

drop policy if exists "admins insert channel view history" on public.frfc_channel_view_history;
create policy "admins insert channel view history"
  on public.frfc_channel_view_history
  for insert
  to authenticated
  with check (
    exists (
      select 1 from public.frfc_admin_roles
      where user_id = auth.uid()
    )
  );

alter table public.frfc_videos
  add column if not exists title text;

comment on column public.frfc_videos.title is
  'YouTube title from the uploads playlist snippet already fetched by sync-background.js. Null until a sync writes it.';
