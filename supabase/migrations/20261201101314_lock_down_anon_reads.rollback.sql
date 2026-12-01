-- Undo supabase/migrations/20261201101314_lock_down_anon_reads.sql.
-- Not applied by the app or by CI. Run this only to restore the previous
-- anon access. It does not move or rename storage objects, and it does
-- not change storage.buckets.public.

-- ── Functions ────────────────────────────────────────────────────────────

create or replace function public.frfc_has_permission(p_user_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.frfc_admin_roles ar
    join public.frfc_role_permissions rp on rp.role_slug = ar.role
    where ar.user_id = p_user_id
      and rp.permission_key = p_permission
  );
$$;

grant execute on function public.frfc_has_permission(uuid, text) to public, anon, authenticated, service_role;

drop function if exists public.get_voter_stats(uuid);

create function public.get_voter_stats(uid uuid)
returns table (total_votes bigint)
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::bigint as total_votes
  from public.frfc_battles b
  where b.voter_id = uid;
$$;

grant execute on function public.get_voter_stats(uuid) to public, anon, authenticated, service_role;

drop function if exists public.get_voter_preferred_creators(uuid, integer);

create function public.get_voter_preferred_creators(uid uuid, lim integer default 5)
returns table (creator_id uuid, vote_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  select b.winner_id as creator_id, count(*)::bigint as vote_count
  from public.frfc_battles b
  where b.voter_id = uid
  group by b.winner_id
  order by vote_count desc, creator_id
  limit least(greatest(coalesce(lim, 5), 0), 100);
$$;

grant execute on function public.get_voter_preferred_creators(uuid, integer) to public, anon, authenticated, service_role;

do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'get_top_voters'
  loop
    execute format('alter function %s security invoker', fn);
  end loop;
end $$;

-- ── frfc_submissions ─────────────────────────────────────────────────────

drop policy if exists "staff read submissions" on public.frfc_submissions;

create policy "anon_read_submissions"
  on public.frfc_submissions
  for select
  to anon, authenticated
  using (true);

grant select, update, delete on table public.frfc_submissions to anon;

-- ── article-covers listing ───────────────────────────────────────────────

drop policy if exists "article_covers_staff_read" on storage.objects;

create policy "article_covers_public_read"
  on storage.objects
  for select
  using (bucket_id = 'article-covers');

-- ── frfc_user_profiles ───────────────────────────────────────────────────

drop policy if exists "users read own profile" on public.frfc_user_profiles;
drop policy if exists "staff read profiles" on public.frfc_user_profiles;

create policy "anon_read_profiles"
  on public.frfc_user_profiles
  for select
  to anon, authenticated
  using (true);

grant select, insert, update, delete on table public.frfc_user_profiles to anon;

-- ── Grants removed by the forward migration ──────────────────────────────

do $grants$
declare
  rel text;
  read_only text[] := array[
    'frfc_subscriber_history',
    'frfc_articles',
    'frfc_fixtures',
    'frfc_video_metrics',
    'frfc_reviews',
    'frfc_battles',
    'frfc_job_runs',
    'frfc_story_candidates',
    'frfc_evidence_items',
    'frfc_candidate_status_log',
    'frfc_admin_roles',
    'frfc_admin_log',
    'frfc_permissions',
    'frfc_roles',
    'frfc_role_permissions',
    'frfc_newsletter_subscribers',
    'frfc_newsletter_consent_log',
    'frfc_newsletter_webhook_errors',
    'frfc_creator_edit_log',
    'frfc_feature_requests',
    'frfc_feature_votes',
    'frfc_feature_comments',
    'frfc_feature_comment_likes',
    'frfc_feature_follows',
    'frfc_feature_status_log',
    'frfc_streamer_favorites'
  ];
  insert_only text[] := array[
    'frfc_submissions',
    'frfc_contact_messages',
    'frfc_consent_log',
    'frfc_creator_reports'
  ];
  truncate_targets text[] := array[
    'frfc_streamers',
    'frfc_submissions',
    'frfc_user_profiles',
    'frfc_subscriber_history',
    'frfc_articles',
    'frfc_fixtures',
    'frfc_video_metrics',
    'frfc_reviews',
    'frfc_battles',
    'frfc_job_runs',
    'frfc_story_candidates',
    'frfc_evidence_items',
    'frfc_candidate_status_log',
    'frfc_admin_roles',
    'frfc_admin_log',
    'frfc_permissions',
    'frfc_roles',
    'frfc_role_permissions',
    'frfc_newsletter_subscribers',
    'frfc_newsletter_consent_log',
    'frfc_newsletter_webhook_errors',
    'frfc_creator_edit_log',
    'frfc_creator_reports',
    'frfc_contact_messages',
    'frfc_consent_log',
    'frfc_feature_requests',
    'frfc_feature_votes',
    'frfc_feature_comments',
    'frfc_feature_comment_likes',
    'frfc_feature_follows',
    'frfc_feature_status_log',
    'frfc_streamer_favorites'
  ];
begin
  foreach rel in array read_only loop
    if to_regclass('public.' || rel) is not null then
      execute format('grant insert, update, delete on table public.%I to anon', rel);
    end if;
  end loop;

  foreach rel in array insert_only loop
    if to_regclass('public.' || rel) is not null then
      execute format('grant select, update, delete on table public.%I to anon', rel);
    end if;
  end loop;

  foreach rel in array truncate_targets loop
    if to_regclass('public.' || rel) is not null then
      execute format('grant truncate on table public.%I to anon, authenticated', rel);
    end if;
  end loop;
end
$grants$;

notify pgrst, 'reload schema';
