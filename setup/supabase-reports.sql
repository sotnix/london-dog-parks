-- Visitor reports for the London dog parks map.
-- Paste this whole file into Supabase: SQL Editor -> New query -> Run.

create extension if not exists pgcrypto;

create table if not exists public.reports (
  id          bigint generated always as identity primary key,
  place_id    text        not null check (place_id ~ '^[A-Za-z0-9:_-]{1,40}$'),
  status      text        not null check (status in ('still_there','fenced','gate_broken','not_fenced','closed','other')),
  comment     text        check (char_length(comment) <= 500),
  nickname    text        check (char_length(nickname) <= 40),
  created_at  timestamptz not null default now(),
  hidden      boolean     not null default false,
  ip_hash     text
);
create index if not exists reports_place_idx on public.reports (place_id, created_at desc);

-- Fill ip_hash from the visitor's address (stored only as a salted hash) and limit posting speed.
create or replace function public.reports_before_insert() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  hdrs json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  ip   text := coalesce(hdrs->>'cf-connecting-ip', split_part(hdrs->>'x-forwarded-for', ',', 1), 'unknown');
begin
  new.ip_hash   := encode(digest(ip || 'london-dog-parks', 'sha256'), 'hex');
  new.created_at := now();
  new.hidden    := false;
  new.comment   := nullif(btrim(new.comment), '');
  new.nickname  := nullif(btrim(new.nickname), '');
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

drop trigger if exists reports_before_insert on public.reports;
create trigger reports_before_insert before insert on public.reports
  for each row execute function public.reports_before_insert();
revoke execute on function public.reports_before_insert() from public, anon, authenticated;

-- Row level security: anyone may add a report and read visible ones; nobody else may change anything.
alter table public.reports enable row level security;
drop policy if exists "read visible reports" on public.reports;
create policy "read visible reports" on public.reports for select to anon using (hidden = false);
drop policy if exists "add reports" on public.reports;
create policy "add reports" on public.reports for insert to anon with check (true);

-- The public key may only see these columns (never ip_hash) and only insert these.
revoke all on public.reports from anon, authenticated;
grant select (id, place_id, status, comment, nickname, created_at, hidden) on public.reports to anon;
grant insert (place_id, status, comment, nickname) on public.reports to anon;

-- To remove a report: Table Editor -> reports -> set hidden = true (or delete the row).
