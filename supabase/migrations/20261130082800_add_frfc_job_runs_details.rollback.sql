-- Undo supabase/migrations/20261130082800_add_frfc_job_runs_details.sql.
-- Not applied by the app or by CI. Run this only to remove the column.
-- sync-background.js tolerates `details` being absent: a column error on
-- the job-run update is retried without that field.

alter table public.frfc_job_runs
  drop column if exists details;
