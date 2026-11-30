-- Per-run detail for frfc_job_runs.
-- Not applied by the app or by CI. Run this file in the Supabase SQL
-- editor (project ref dsxijgrpxsfywxuffbmt) after merging. Until it runs,
-- sync-background.js retries the job-run update without `details`, so the
-- sync still finishes.
--
-- sync-background writes:
--   failed_items: { slug, reason }, or { id, reason } when slug is empty
--   quota_units_official: YouTube Data API requests in the run (1 unit each)
--
-- Rollback is the commented statement at the bottom, and the same statement
-- in supabase/migrations/20261130082800_add_frfc_job_runs_details.rollback.sql.
-- Do not run that file as part of applying this change.

alter table public.frfc_job_runs
  add column if not exists details jsonb;

comment on column public.frfc_job_runs.details is
  'Per-run detail. sync-background stores failed_items (slug or id, and reason) and quota_units_official (YouTube Data API requests, 1 unit each).';

-- Down migration (do not run as part of the up migration):
-- alter table public.frfc_job_runs drop column if exists details;
