-- Step 3: visitors can add new places and photos, and post plain comments.
-- Run after supabase-reports.sql and supabase-review-owners.sql. Safe to run again.
-- Posting needs the invisible anonymous account the site creates per phone or browser.

-- Moderation switch. false = new places and photos wait for an admin to approve them
-- (the poster still sees their own). To publish at once, change false to true and run this function again.
create or replace function public.community_auto_approve() returns boolean
language sql immutable as $$ select false $$;

-- 1. Plain comments: reports may now be just a comment, with no status.
alter table public.reports drop constraint if exists reports_status_check;
alter table public.reports add constraint reports_status_check
  check (status in ('still_there','fenced','gate_broken','not_fenced','closed','other','comment'));

-- 2. Places added by visitors. On the map their id is 'U' || id (for example U12).
create table if not exists public.user_places (
  id          bigint generated always as identity primary key,
  name        text not null check (char_length(btrim(name)) between 2 and 80),
  description text check (char_length(description) <= 1000),
  lat         double precision not null check (lat between 51.2 and 51.8),
  lng         double precision not null check (lng between -0.65 and 0.45),
  enclosed    text not null default 'unknown' check (enclosed in ('yes','partial','no','unknown')),
  off_lead    text not null default 'unknown' check (off_lead in ('yes','no','unknown')),
  kind        text not null default 'public_dog_area' check (kind in ('public_dog_area','private_secure_field','open_off_lead_space')),
  features    text[] not null default '{}' check (features <@ array['small_dog_safe','small_dog_area','agility','water','lit','parking']::text[]),
  nickname    text check (char_length(nickname) <= 40),
  user_id     uuid default auth.uid() references auth.users(id) on delete set null,
  approved    boolean not null default false,
  hidden      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz,
  ip_hash     text
);
create index if not exists user_places_user_idx on public.user_places (user_id);

-- 3. Photos for any place (the 166 listed ones or visitor places). Files live in the public 'photos' bucket
-- at <user id>/<random id>.jpg; a row here is what makes a photo appear on the map.
create table if not exists public.photos (
  id          bigint generated always as identity primary key,
  place_id    text not null check (place_id ~ '^[A-Za-z0-9:_-]{1,40}$'),
  path        text not null unique check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),
  caption     text check (char_length(caption) <= 200),
  nickname    text check (char_length(nickname) <= 40),
  user_id     uuid default auth.uid() references auth.users(id) on delete set null,
  approved    boolean not null default false,
  hidden      boolean not null default false,
  created_at  timestamptz not null default now(),
  ip_hash     text
);
create index if not exists photos_place_idx on public.photos (place_id, created_at desc);
create index if not exists photos_user_idx on public.photos (user_id);

-- Shared helpers
create or replace function public.request_ip_hash() returns text
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  hdrs json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  ip   text := coalesce(hdrs->>'cf-connecting-ip', split_part(hdrs->>'x-forwarded-for', ',', 1), 'unknown');
begin
  return encode(digest(ip || 'london-dog-parks', 'sha256'), 'hex');
end $$;
revoke execute on function public.request_ip_hash() from public, anon, authenticated;

create or replace function public.no_links(t text) returns void
language plpgsql immutable as $$
begin
  if t ~* '(https?://|www\.|\.(com|co\.uk|net|org|io)\y)' then
    raise exception 'Links are not allowed';
  end if;
end $$;

-- Place rules: owner is always the poster, limits on speed, edits by the owner go back for approval.
create or replace function public.user_places_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.name        := btrim(new.name);
  new.description := nullif(btrim(new.description), '');
  new.nickname    := nullif(btrim(new.nickname), '');
  perform public.no_links(coalesce(new.name, '') || ' ' || coalesce(new.description, '') || ' ' || coalesce(new.nickname, ''));
  if tg_op = 'INSERT' then
    if auth.uid() is null then raise exception 'Please try again: your device account is missing.'; end if;
    new.user_id := auth.uid(); new.ip_hash := public.request_ip_hash();
    new.created_at := now(); new.updated_at := null; new.hidden := false;
    new.approved := public.community_auto_approve();
    if (select count(*) from public.user_places where (ip_hash = new.ip_hash or user_id = new.user_id) and created_at > now() - interval '1 day') >= 5 then
      raise exception 'You have added 5 places today. Please try again tomorrow.';
    end if;
    if (select count(*) from public.user_places where created_at > now() - interval '1 hour') >= 60 then
      raise exception 'Adding places is busy. Please try again later.';
    end if;
  else
    new.user_id := old.user_id; new.ip_hash := old.ip_hash; new.created_at := old.created_at;
    if (new.name, new.description, new.lat, new.lng, new.enclosed, new.off_lead, new.kind, new.features, new.nickname)
       is distinct from (old.name, old.description, old.lat, old.lng, old.enclosed, old.off_lead, old.kind, old.features, old.nickname) then
      new.updated_at := now();
      -- an owner's edit goes back for approval, so an approved place can't be swapped for something else
      if not public.is_admin() then new.approved := public.community_auto_approve(); end if;
    else
      new.updated_at := old.updated_at;
      if not public.is_admin() then new.approved := old.approved; end if;
    end if;
    if not public.is_admin() then new.hidden := old.hidden; end if;
  end if;
  return new;
end $$;
revoke execute on function public.user_places_before_write() from public, anon, authenticated;
drop trigger if exists user_places_before_write on public.user_places;
create trigger user_places_before_write before insert or update on public.user_places
  for each row execute function public.user_places_before_write();

-- Photo rules: the file must already be uploaded to the poster's own folder.
create or replace function public.photos_before_write() returns trigger
language plpgsql security definer set search_path = public, storage as $$
begin
  new.caption  := nullif(btrim(new.caption), '');
  new.nickname := nullif(btrim(new.nickname), '');
  perform public.no_links(coalesce(new.caption, '') || ' ' || coalesce(new.nickname, ''));
  if tg_op = 'INSERT' then
    if auth.uid() is null then raise exception 'Please try again: your device account is missing.'; end if;
    new.user_id := auth.uid(); new.ip_hash := public.request_ip_hash();
    new.created_at := now(); new.hidden := false;
    new.approved := public.community_auto_approve();
    if split_part(new.path, '/', 1) <> new.user_id::text
       or not exists (select 1 from storage.objects where bucket_id = 'photos' and name = new.path) then
      raise exception 'Photo upload did not finish. Please try again.';
    end if;
    if (select count(*) from public.photos where (ip_hash = new.ip_hash or user_id = new.user_id) and created_at > now() - interval '1 hour') >= 15 then
      raise exception 'You have added a lot of photos just now. Please try again later.';
    end if;
    if (select count(*) from public.photos where created_at > now() - interval '1 hour') >= 300 then
      raise exception 'Photo uploads are busy. Please try again later.';
    end if;
  else
    new.place_id := old.place_id; new.path := old.path; new.user_id := old.user_id;
    new.ip_hash := old.ip_hash; new.created_at := old.created_at;
    if not public.is_admin() then new.approved := old.approved; new.hidden := old.hidden; end if;
  end if;
  return new;
end $$;
revoke execute on function public.photos_before_write() from public, anon, authenticated;
drop trigger if exists photos_before_write on public.photos;
create trigger photos_before_write before insert or update on public.photos
  for each row execute function public.photos_before_write();

-- Row level security: everyone sees approved, unhidden items; owners and admins also see the rest.
alter table public.user_places enable row level security;
alter table public.photos enable row level security;
do $$ declare t text; begin
  foreach t in array array['user_places','photos'] loop
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to anon, authenticated using ((approved and not hidden) or user_id = (select auth.uid()) or (select public.is_admin()))', t);
    execute format('drop policy if exists "add %1$s" on public.%1$I', t);
    execute format('create policy "add %1$s" on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('drop policy if exists "edit %1$s" on public.%1$I', t);
    execute format('create policy "edit %1$s" on public.%1$I for update to authenticated using (user_id = (select auth.uid()) or (select public.is_admin())) with check (user_id = (select auth.uid()) or (select public.is_admin()))', t);
    execute format('drop policy if exists "delete %1$s" on public.%1$I', t);
    execute format('create policy "delete %1$s" on public.%1$I for delete to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()))', t);
  end loop;
end $$;

revoke all on public.user_places, public.photos from anon, authenticated;
grant select (id, name, description, lat, lng, enclosed, off_lead, kind, features, nickname, user_id, approved, hidden, created_at, updated_at) on public.user_places to anon, authenticated;
grant insert (name, description, lat, lng, enclosed, off_lead, kind, features, nickname) on public.user_places to authenticated;
grant update (name, description, lat, lng, enclosed, off_lead, kind, features, nickname, approved, hidden) on public.user_places to authenticated;
grant delete on public.user_places to authenticated;
grant select (id, place_id, path, caption, nickname, user_id, approved, hidden, created_at) on public.photos to anon, authenticated;
grant insert (place_id, path, caption, nickname) on public.photos to authenticated;
grant update (caption, nickname, approved, hidden) on public.photos to authenticated;
grant delete on public.photos to authenticated;

-- 4. Storage bucket for photo files: public links, JPEG only, at most 3 MB each (the site shrinks photos first).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 3145728, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];

drop policy if exists "upload own photos" on storage.objects;
create policy "upload own photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "remove own photos" on storage.objects;
create policy "remove own photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (owner_id = (select auth.uid())::text or (select public.is_admin())));
-- Deleting needs the row to be visible to the deleter, so owners and admins can select their files (no public listing).
drop policy if exists "see own photo files" on storage.objects;
create policy "see own photo files" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (owner_id = (select auth.uid())::text or (select public.is_admin())));
