-- Close anon reads found with the publishable key.
-- Not applied by the app or by CI. Run this file in the Supabase SQL editor
-- (project ref dsxijgrpxsfywxuffbmt). Do not run the sibling .rollback.sql
-- as part of applying this change.
--
-- Public object URLs for the article-covers bucket stay on
-- /storage/v1/object/public/... (the bucket remains public). This file
-- does not move, rename, or rewrite any storage object.

-- ── frfc_has_permission: anon must not probe arbitrary user ids ──────────
-- Netlify admin functions call this with the service-role key and an
-- explicit user id (auth.uid() is null there). A signed-in caller may
-- only ask about themselves. RLS policies pass auth.uid().

create or replace function public.frfc_has_permission(p_user_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when (select auth.uid()) is not null
     and p_user_id is distinct from (select auth.uid())
    then false
    else exists (
      select 1
      from public.frfc_admin_roles ar
      join public.frfc_role_permissions rp on rp.role_slug = ar.role
      where ar.user_id = p_user_id
        and rp.permission_key = p_permission
    )
  end;
$$;

revoke all on function public.frfc_has_permission(uuid, text) from public, anon;
grant execute on function public.frfc_has_permission(uuid, text) to authenticated, service_role;

-- ── Voter RPCs used by the signed-in account page ────────────────────────
-- The client still sends { uid }, but the id is ignored. Stats are always
-- for auth.uid(). Preferred creators are the battle winners that user
-- voted for. Anon cannot execute either function.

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
  where (select auth.uid()) is not null
    and b.voter_id = (select auth.uid());
$$;

revoke all on function public.get_voter_stats(uuid) from public, anon;
grant execute on function public.get_voter_stats(uuid) to authenticated, service_role;

drop function if exists public.get_voter_preferred_creators(uuid, smallint);
drop function if exists public.get_voter_preferred_creators(uuid, integer);
drop function if exists public.get_voter_preferred_creators(uuid, bigint);
drop function if exists public.get_voter_preferred_creators(uuid, numeric);

create function public.get_voter_preferred_creators(uid uuid, lim integer default 5)
returns table (creator_id uuid, vote_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  select b.winner_id as creator_id, count(*)::bigint as vote_count
  from public.frfc_battles b
  where (select auth.uid()) is not null
    and b.voter_id = (select auth.uid())
  group by b.winner_id
  order by vote_count desc, creator_id
  limit least(greatest(coalesce(lim, 5), 0), 100);
$$;

revoke all on function public.get_voter_preferred_creators(uuid, integer) from public, anon;
grant execute on function public.get_voter_preferred_creators(uuid, integer) to authenticated, service_role;

-- Public /rankings?mode=voters calls get_top_voters and shows display_name.
-- Keep that working after profile rows are no longer anon-readable.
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
    execute format('alter function %s security definer', fn);
    execute format('alter function %s set search_path = public', fn);
  end loop;
end $$;

-- ── frfc_submissions: staff can read, anon can still insert ──────────────
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'frfc_submissions'
      and cmd = 'SELECT'
      and (
        roles::text ilike '%anon%'
        or roles::text ilike '%public%'
      )
      and replace(coalesce(qual, ''), ' ', '') in ('true', '(true)')
  loop
    execute format('drop policy if exists %I on public.frfc_submissions', pol.policyname);
  end loop;
end $$;

drop policy if exists "anon_read_submissions" on public.frfc_submissions;
drop policy if exists "staff read submissions" on public.frfc_submissions;

-- Same staff check the admin panel uses: a row in frfc_admin_roles.
-- frfc_is_admin() is security definer, so this does not grant a table read.
-- Approve/reject stays on the existing submissions.review update policy.
create policy "staff read submissions"
  on public.frfc_submissions
  for select
  to authenticated
  using ((select public.frfc_is_admin()));

-- ── article-covers: stop anon listing, keep the public bucket ────────────
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and permissive = 'PERMISSIVE'
      and cmd in ('SELECT', 'ALL')
      and coalesce(qual, '') ilike '%article-covers%'
      and coalesce(qual, '') not ilike '%frfc_admin_roles%'
      and coalesce(qual, '') not ilike '%auth.uid()%'
      and (
        roles::text ilike '%anon%'
        or roles::text ilike '%public%'
      )
  loop
    execute format('drop policy if exists %I on storage.objects', pol.policyname);
  end loop;
end $$;

drop policy if exists "article_covers_public_read" on storage.objects;
drop policy if exists "article_covers_staff_read" on storage.objects;

-- Staff upsert (x-upsert) needs SELECT as well as INSERT and UPDATE.
-- The write policies already require a row in frfc_admin_roles.
create policy "article_covers_staff_read"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'article-covers'
    and (select public.frfc_is_admin())
  );

-- ── frfc_user_profiles: own row + staff, not anon ────────────────────────
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'frfc_user_profiles'
      and cmd in ('SELECT', 'ALL')
      and (
        roles::text ilike '%anon%'
        or roles::text ilike '%public%'
      )
      and (
        replace(coalesce(qual, ''), ' ', '') in ('true', '(true)')
        or policyname ilike '%anon_read%'
      )
  loop
    execute format('drop policy if exists %I on public.frfc_user_profiles', pol.policyname);
  end loop;
end $$;

drop policy if exists "anon_read_profiles" on public.frfc_user_profiles;
drop policy if exists "users read own profile" on public.frfc_user_profiles;
drop policy if exists "staff read profiles" on public.frfc_user_profiles;

create policy "users read own profile"
  on public.frfc_user_profiles
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "staff read profiles"
  on public.frfc_user_profiles
  for select
  to authenticated
  using ((select public.frfc_is_admin()));

-- ── Table grants. RLS stays the row guard. TRUNCATE ignores RLS. ─────────
-- Anon keeps INSERT on the public forms (submissions, contact, consent,
-- creator reports). Anon writes are removed everywhere else the browser
-- does not insert. service_role grants are left as they are.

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
  foreach rel in array truncate_targets loop
    if to_regclass('public.' || rel) is not null then
      execute format('revoke truncate on table public.%I from anon, authenticated', rel);
    end if;
  end loop;

  foreach rel in array read_only loop
    if to_regclass('public.' || rel) is not null then
      execute format('revoke insert, update, delete on table public.%I from anon', rel);
    end if;
  end loop;

  foreach rel in array insert_only loop
    if to_regclass('public.' || rel) is not null then
      execute format('revoke select, update, delete on table public.%I from anon', rel);
      execute format('grant insert on table public.%I to anon, authenticated', rel);
    end if;
  end loop;

  if to_regclass('public.frfc_user_profiles') is not null then
    execute 'revoke select, insert, update, delete, truncate on table public.frfc_user_profiles from anon';
  end if;
end
$grants$;

notify pgrst, 'reload schema';
