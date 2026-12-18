-- Step 2 for visitor reports: owners can edit or delete their own reports, admins can see and remove any.
-- Run after supabase-reports.sql. Safe to run again.
-- Owners are Supabase users. The app signs each visitor in with an anonymous account
-- (Authentication -> Sign In / Providers -> "Allow anonymous sign-ins" must be on).
-- Admins sign in with email and password and are listed in public.admins.

alter table public.reports add column if not exists user_id uuid default auth.uid() references auth.users(id) on delete set null;
alter table public.reports add column if not exists updated_at timestamptz;
create index if not exists reports_user_idx on public.reports (user_id);

create table if not exists public.admins (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
$$;
revoke execute on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- New reports: same checks as before, and the owner is always the signed-in user (null for old-style anonymous posts).
create or replace function public.reports_before_insert() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  hdrs json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  ip   text := coalesce(hdrs->>'cf-connecting-ip', split_part(hdrs->>'x-forwarded-for', ',', 1), 'unknown');
begin
  new.ip_hash    := encode(digest(ip || 'london-dog-parks', 'sha256'), 'hex');
  new.user_id    := auth.uid();
  new.created_at := now();
  new.updated_at := null;
  new.hidden     := false;
  new.comment    := nullif(btrim(new.comment), '');
  new.nickname   := nullif(btrim(new.nickname), '');
  if new.comment ~* '(https?://|www\.)' then
    raise exception 'Links are not allowed in reports';
  end if;
  if (select count(*) from public.reports where ip_hash = new.ip_hash and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'Too many reports from you just now. Please try again later.';
  end if;
  if (select count(*) from public.reports where created_at > now() - interval '1 hour') >= 300 then
    raise exception 'Reporting is busy. Please try again later.';
  end if;
  return new;
end $$;
revoke execute on function public.reports_before_insert() from public, anon, authenticated;

-- Edits: owners may change status, comment and name; only admins may hide or unhide.
create or replace function public.reports_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.place_id := old.place_id; new.user_id := old.user_id;
  new.created_at := old.created_at; new.ip_hash := old.ip_hash;
  if not public.is_admin() then new.hidden := old.hidden; end if;
  new.comment  := nullif(btrim(new.comment), '');
  new.nickname := nullif(btrim(new.nickname), '');
  if new.comment ~* '(https?://|www\.)' then
    raise exception 'Links are not allowed in reports';
  end if;
  if (new.status, new.comment, new.nickname) is distinct from (old.status, old.comment, old.nickname) then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end $$;
revoke execute on function public.reports_before_update() from public, anon, authenticated;
drop trigger if exists reports_before_update on public.reports;
create trigger reports_before_update before update on public.reports
  for each row execute function public.reports_before_update();

-- Row level security
drop policy if exists "read visible reports" on public.reports;
drop policy if exists "read reports" on public.reports;
create policy "read reports" on public.reports for select to anon, authenticated
  using (hidden = false or (select public.is_admin()));
drop policy if exists "add reports" on public.reports;
create policy "add reports" on public.reports for insert to anon, authenticated with check (true);
drop policy if exists "edit own reports" on public.reports;
create policy "edit own reports" on public.reports for update to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()))
  with check (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "delete own reports" on public.reports;
create policy "delete own reports" on public.reports for delete to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Column access: never expose ip_hash.
revoke all on public.reports from anon, authenticated;
grant select (id, place_id, status, comment, nickname, created_at, updated_at, hidden, user_id) on public.reports to anon, authenticated;
grant insert (place_id, status, comment, nickname) on public.reports to anon, authenticated;
grant update (status, comment, nickname, hidden) on public.reports to authenticated;
grant delete on public.reports to authenticated;

-- Make someone an admin after they have an account (Authentication -> Users -> Add user):
--   insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';
