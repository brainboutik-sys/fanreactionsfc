-- Revoke TRUNCATE from anon and authenticated on every public table.
-- Not applied by the app or by CI. After merge, run this file in the
-- Supabase SQL editor (project ref dsxijgrpxsfywxuffbmt). Do not run the
-- sibling .rollback.sql as part of applying this change.
--
-- TRUNCATE ignores row level security. Supabase default privileges grant
-- ALL on new public tables to anon and authenticated, and ALL includes
-- TRUNCATE. 20261201101314_lock_down_anon_reads revoked TRUNCATE on a
-- fixed list. This file covers what that list missed, then sweeps the
-- catalog so a table that is not named here is still covered.
--
-- Sweep of supabase/migrations and docs/schema.md, after that lockdown.
-- These still have TRUNCATE for anon and authenticated when the table
-- exists: the creating migration never ran REVOKE ALL, and the lockdown
-- list did not name them. Supabase default privileges are what granted it.
--   public.frfc_club_sponsorships
--     (20261014090917 revokes insert, update, delete only)
--   public.workspaces
--   public.workspace_members
--   public.managed_accounts
--   public.pillars
--   public.tracked_accounts
--   public.managed_account_tracked_accounts
--   public.curated_tweets
--     (20260407211208, no later grant or revoke)
--
-- Already without TRUNCATE for those roles, so they are not in the
-- explicit list: the lockdown truncate_targets array, plus tables whose
-- creating migration ran REVOKE ALL from anon and authenticated
-- (frfc_creator_claims, frfc_stripe_events, frfc_verified_subscriptions,
-- frfc_stripe_unlinked_invoices, frfc_link_clicks, frfc_article_poll_votes,
-- frfc_videos). frfc_link_click_counts is a view. The catalog sweep still
-- revokes TRUNCATE on any of them if the grant is present.
--
-- Idempotent. REVOKE of a privilege that is not granted is a no-op, and
-- a missing explicit table is skipped. SELECT, INSERT, UPDATE, and DELETE
-- are left as they are. service_role is left as it is.
--
-- Rollback (20261201120000_revoke_truncate_anon_authenticated.rollback.sql)
-- restores TRUNCATE only on public.frfc_club_sponsorships. It does not
-- grant TRUNCATE back on any other table, and it does not restore the
-- default privileges revoked below.

do $explicit$
declare
  rel text;
  -- Tables the repo sweep still shows with TRUNCATE for anon or authenticated.
  explicit text[] := array[
    'frfc_club_sponsorships',
    'workspaces',
    'workspace_members',
    'managed_accounts',
    'pillars',
    'tracked_accounts',
    'managed_account_tracked_accounts',
    'curated_tweets'
  ];
begin
  foreach rel in array explicit loop
    if to_regclass('public.' || rel) is not null then
      execute format('revoke truncate on table public.%I from anon, authenticated', rel);
    end if;
  end loop;
end
$explicit$;

-- Any other ordinary or partitioned table in public that still grants
-- TRUNCATE to anon or authenticated. role_table_grants is what the
-- current role can see; pg_class.relacl covers grants whose grantor is
-- another role (supabase_admin default privileges). Views are skipped:
-- TRUNCATE is not a view privilege.
do $catalog$
declare
  rec record;
begin
  for rec in
    select distinct n.nspname as schema_name, c.relname as table_name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and (
        exists (
          select 1
          from information_schema.role_table_grants g
          where g.table_schema = n.nspname
            and g.table_name = c.relname
            and g.privilege_type = 'TRUNCATE'
            and g.grantee in ('anon', 'authenticated')
        )
        or exists (
          select 1
          from aclexplode(c.relacl) a
          join pg_roles r on r.oid = a.grantee
          where a.privilege_type = 'TRUNCATE'
            and r.rolname in ('anon', 'authenticated')
        )
      )
  loop
    execute format(
      'revoke truncate on table %I.%I from anon, authenticated',
      rec.schema_name,
      rec.table_name
    );
  end loop;
end
$catalog$;

-- Future tables created in public by the migration role, by postgres,
-- or by supabase_admin. Other default privileges (select, insert, update,
-- delete, references, trigger) stay. No-op when that default entry has
-- no TRUNCATE privilege.
alter default privileges in schema public
  revoke truncate on tables from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke truncate on tables from anon, authenticated;

do $defaults$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    execute 'alter default privileges for role supabase_admin in schema public revoke truncate on tables from anon, authenticated';
  end if;
end
$defaults$;

notify pgrst, 'reload schema';
