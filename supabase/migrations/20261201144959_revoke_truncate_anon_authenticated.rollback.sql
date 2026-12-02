-- Undo supabase/migrations/20261201144959_revoke_truncate_anon_authenticated.sql.
-- Not applied by the app or by CI. Run this only to put back the one
-- grant named below.
--
-- Restores TRUNCATE on public.frfc_club_sponsorships for anon and
-- authenticated, and nothing else. Tables the forward migration revoked
-- by name (workspaces, workspace_members, managed_accounts, pillars,
-- tracked_accounts, managed_account_tracked_accounts, curated_tweets)
-- stay without TRUNCATE. Tables found only by the catalog sweep stay
-- without TRUNCATE. ALTER DEFAULT PRIVILEGES stays revoked for the
-- current role and for postgres. supabase_admin default privileges were
-- not changed. Re-run the forward file to remove this grant again.

do $rollback$
begin
  if to_regclass('public.frfc_club_sponsorships') is not null then
    execute 'grant truncate on table public.frfc_club_sponsorships to anon, authenticated';
  end if;
end
$rollback$;

notify pgrst, 'reload schema';
