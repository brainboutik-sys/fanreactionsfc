-- Undo supabase/migrations/20261223073500_frfc_promo_clicks.sql.
-- Not applied by the app or by CI. Run this only to remove banner click
-- recording. Dropping the table deletes the stored banner clicks.

drop view if exists public.frfc_promo_click_counts;
drop table if exists public.frfc_promo_clicks;
