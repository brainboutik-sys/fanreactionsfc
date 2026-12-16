-- Homepage banner slot, managed from the admin panel.
-- Already applied to production as version 20261216085514. Do not run again.
-- Named "promo" rather than "ad"/"banner" so ad blockers do not hide it.

insert into public.frfc_permissions (key, category, label, description) values
  ('promos.manage', 'Banners', 'Manage homepage banners', 'Upload, schedule and remove the homepage banner')
on conflict (key) do nothing;

insert into public.frfc_role_permissions (role_slug, permission_key)
select slug, 'promos.manage' from public.frfc_roles where slug in ('super_admin','admin')
on conflict do nothing;

create table public.frfc_promo_banners (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  alt_text text not null,
  image_url text not null check (image_url ~ '^https://'),
  mobile_image_url text check (mobile_image_url ~ '^https://'),
  link_url text check (link_url ~ '^(https?://|/($|[^/\\]))'),
  is_active boolean not null default true,
  starts_at timestamptz,
  ends_at timestamptz,
  priority integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint frfc_promo_banners_window check (ends_at is null or starts_at is null or ends_at > starts_at)
);

alter table public.frfc_promo_banners enable row level security;
revoke all on table public.frfc_promo_banners from public, anon, authenticated;
revoke truncate on public.frfc_promo_banners from anon, authenticated;
grant select on table public.frfc_promo_banners to anon;
grant select, insert, update, delete on table public.frfc_promo_banners to authenticated;
grant all on table public.frfc_promo_banners to service_role;

create policy "public reads running banners" on public.frfc_promo_banners
  for select to anon, authenticated
  using (is_active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()));

create policy "promos.manage reads all banners" on public.frfc_promo_banners
  for select to authenticated using (public.frfc_has_permission(auth.uid(), 'promos.manage'));
create policy "promos.manage inserts banners" on public.frfc_promo_banners
  for insert to authenticated with check (public.frfc_has_permission(auth.uid(), 'promos.manage'));
create policy "promos.manage updates banners" on public.frfc_promo_banners
  for update to authenticated
  using (public.frfc_has_permission(auth.uid(), 'promos.manage'))
  with check (public.frfc_has_permission(auth.uid(), 'promos.manage'));
create policy "promos.manage deletes banners" on public.frfc_promo_banners
  for delete to authenticated using (public.frfc_has_permission(auth.uid(), 'promos.manage'));

-- Public bucket: images are served by URL. No SVG, which can carry script.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('promos', 'promos', true, 2097152, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do nothing;

create policy promos_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'promos' and public.frfc_has_permission(auth.uid(), 'promos.manage'));
create policy promos_staff_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'promos' and public.frfc_has_permission(auth.uid(), 'promos.manage'));
create policy promos_staff_update on storage.objects for update to authenticated
  using (bucket_id = 'promos' and public.frfc_has_permission(auth.uid(), 'promos.manage'))
  with check (bucket_id = 'promos' and public.frfc_has_permission(auth.uid(), 'promos.manage'));
create policy promos_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'promos' and public.frfc_has_permission(auth.uid(), 'promos.manage'));
