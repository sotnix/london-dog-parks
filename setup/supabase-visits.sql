-- Step 5: visit reviews, fact checks, warnings, flags, hidden people, saved places, usage counts, account deletion.
-- Run after supabase-reports.sql, supabase-review-owners.sql, supabase-community.sql and
-- supabase-require-sign-in.sql. Only adds things, and is safe to run again.
-- Do not run the older files again after this one: they would put back the older rules for reports.
-- Apps and pages that only send {place_id, status, comment, nickname} keep working.

-- ---------- 1. Reviews: stars, secure rating and tags on reports ----------
alter table public.reports add column if not exists stars  smallint;
alter table public.reports add column if not exists secure smallint;
alter table public.reports add column if not exists tags   text[] not null default '{}';
alter table public.reports drop constraint if exists reports_stars_check;
alter table public.reports add constraint reports_stars_check check (stars between 1 and 5);
alter table public.reports drop constraint if exists reports_secure_check;
alter table public.reports add constraint reports_secure_check check (secure between 1 and 5);
alter table public.reports drop constraint if exists reports_tags_check;
alter table public.reports add constraint reports_tags_check
  check (tags <@ array['secure','fence_gap','gate_broken','muddy','busy','quiet','bin','water','lit','seating']::text[] and cardinality(tags) <= 10);
alter table public.reports drop constraint if exists reports_status_check;
alter table public.reports add constraint reports_status_check
  check (status in ('still_there','fenced','gate_broken','not_fenced','closed','other','comment','visit','fixed'));
create index if not exists reports_ip_idx on public.reports (ip_hash, created_at desc);

-- The two helpers that had no fixed search_path (kept as they are otherwise, including the auto-approve choice).
alter function public.community_auto_approve() set search_path = '';
alter function public.no_links(text) set search_path = '';

create or replace function public.reports_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.ip_hash    := public.request_ip_hash();
  new.user_id    := auth.uid();
  new.created_at := now();
  new.updated_at := null;
  new.hidden     := false;
  new.comment    := nullif(btrim(new.comment), '');
  new.nickname   := nullif(btrim(new.nickname), '');
  new.tags       := coalesce((select array_agg(distinct t order by t) from unnest(new.tags) t), '{}');
  perform public.no_links(coalesce(new.comment, '') || ' ' || coalesce(new.nickname, ''));
  if new.status = 'visit' and new.stars is null and new.secure is null and new.comment is null and new.tags = '{}' then
    raise exception 'Please give a star rating.';
  end if;
  if (select count(*) from public.reports
      where (ip_hash = new.ip_hash or user_id = new.user_id) and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'Too many reports from you just now. Please try again later.';
  end if;
  if (select count(*) from public.reports where created_at > now() - interval '1 hour') >= 300 then
    raise exception 'Reporting is busy. Please try again later.';
  end if;
  return new;
end $$;
revoke execute on function public.reports_before_insert() from public, anon, authenticated;

create or replace function public.reports_before_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.place_id := old.place_id; new.user_id := old.user_id;
  new.created_at := old.created_at; new.ip_hash := old.ip_hash;
  if not public.is_admin() then new.hidden := old.hidden; end if;
  new.comment  := nullif(btrim(new.comment), '');
  new.nickname := nullif(btrim(new.nickname), '');
  new.tags     := coalesce((select array_agg(distinct t order by t) from unnest(new.tags) t), '{}');
  if (new.status, new.comment, new.nickname, new.stars, new.secure, new.tags)
     is distinct from (old.status, old.comment, old.nickname, old.stars, old.secure, old.tags) then
    perform public.no_links(coalesce(new.comment, '') || ' ' || coalesce(new.nickname, ''));
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end $$;
revoke execute on function public.reports_before_update() from public, anon, authenticated;

grant select (stars, secure, tags) on public.reports to anon, authenticated;
grant insert (stars, secure, tags) on public.reports to authenticated;
grant update (stars, secure, tags) on public.reports to authenticated;

-- ---------- 2. Fact checks: "Is it still fully fenced?" One current answer per person and place ----------
create table if not exists public.fact_checks (
  place_id     text        not null check (place_id ~ '^[A-Za-z0-9:_-]{1,40}$'),
  answer       text        not null check (answer in ('yes','no','unsure')),
  user_id      uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  created_at   timestamptz not null default now(),  -- when the current answer was given
  first_yes_at timestamptz,                         -- start of the current run of "yes", for "First to confirm"
  primary key (user_id, place_id)
);
create index if not exists fact_checks_place_idx on public.fact_checks (place_id, created_at desc);

create or replace function public.fact_checks_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then new.user_id := auth.uid(); end if;
  if tg_op = 'UPDATE' then
    new.place_id := old.place_id; new.user_id := old.user_id;
    if new.created_at is not distinct from old.created_at then new.created_at := now(); end if;
    new.first_yes_at := case when new.answer = 'yes' then coalesce(old.first_yes_at, new.created_at) end;
  else
    new.first_yes_at := case when new.answer = 'yes' then new.created_at end;
    if not exists (select 1 from public.fact_checks where user_id = new.user_id and place_id = new.place_id)
       and ((select count(*) from public.fact_checks where user_id = new.user_id and created_at > now() - interval '10 minutes') >= 20
         or (select count(*) from public.fact_checks where user_id = new.user_id) >= 500) then
      raise exception 'You have answered a lot of places just now. Please try again later.';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.fact_checks_before_write() from public, anon, authenticated;
drop trigger if exists fact_checks_before_write on public.fact_checks;
create trigger fact_checks_before_write before insert or update on public.fact_checks
  for each row execute function public.fact_checks_before_write();

alter table public.fact_checks enable row level security;
revoke all on public.fact_checks from anon, authenticated;
grant select on public.fact_checks to authenticated;
grant insert (place_id, answer, user_id) on public.fact_checks to authenticated;
grant update (place_id, answer, user_id) on public.fact_checks to authenticated;
grant delete on public.fact_checks to authenticated;
drop policy if exists "read own fact_checks" on public.fact_checks;
create policy "read own fact_checks" on public.fact_checks for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "add own fact_checks" on public.fact_checks;
create policy "add own fact_checks" on public.fact_checks for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_signed_in()));
drop policy if exists "edit own fact_checks" on public.fact_checks;
create policy "edit own fact_checks" on public.fact_checks for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_signed_in()))
  with check (user_id = (select auth.uid()) and (select public.is_signed_in()));
drop policy if exists "delete own fact_checks" on public.fact_checks;
create policy "delete own fact_checks" on public.fact_checks for delete to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- ---------- 3. Warnings cleared by an admin ----------
create table if not exists public.warning_clears (
  place_id   text        not null check (place_id ~ '^[A-Za-z0-9:_-]{1,40}$'),
  cleared_at timestamptz not null default now(),
  primary key (place_id, cleared_at)
);
alter table public.warning_clears enable row level security;
revoke all on public.warning_clears from anon, authenticated;
grant select, delete on public.warning_clears to authenticated;
grant insert (place_id) on public.warning_clears to authenticated;
drop policy if exists "admins only" on public.warning_clears;
create policy "admins only" on public.warning_clears for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ---------- 4. Flags: "Report" on a post, by anyone ----------
create table if not exists public.content_flags (
  id          bigint generated always as identity primary key,
  kind        text        not null check (kind in ('report','photo','place')),
  item_id     text        not null check (item_id ~ '^[A-Za-z0-9:_-]{1,40}$'),
  reason      text        not null check (reason in ('spam','offensive','wrong','unsafe','privacy','other')),
  note        text        check (char_length(note) <= 300),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  ip_hash     text
);
create index if not exists content_flags_item_idx on public.content_flags (kind, item_id);
create index if not exists content_flags_ip_idx on public.content_flags (ip_hash, created_at desc);
create index if not exists content_flags_time_idx on public.content_flags (created_at desc);

create or replace function public.content_flags_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare found_it boolean;
begin
  new.ip_hash := public.request_ip_hash();
  new.created_at := now(); new.resolved_at := null;
  new.note := nullif(btrim(new.note), '');
  perform public.no_links(coalesce(new.note, ''));
  -- the post must exist and be public (a place may also be one of the listed ones, which live in data.js)
  if new.kind = 'place' then
    if new.item_id !~ '^U' then found_it := new.item_id ~ '^[A-Z][0-9]{1,4}$';
    else found_it := exists (select 1 from public.user_places where 'U' || id = new.item_id and approved and not hidden); end if;
  elsif new.item_id !~ '^[0-9]{1,18}$' then found_it := false;
  elsif new.kind = 'report' then
    found_it := exists (select 1 from public.reports where id = new.item_id::bigint and not hidden);
  else
    found_it := exists (select 1 from public.photos where id = new.item_id::bigint and approved and not hidden);
  end if;
  if not coalesce(found_it, false) then raise exception 'That post is no longer there.'; end if;
  -- the same person again, or a post that already has plenty of open flags: accept quietly, store nothing
  if exists (select 1 from public.content_flags where kind = new.kind and item_id = new.item_id and ip_hash = new.ip_hash and created_at > now() - interval '30 days')
     or (select count(*) from public.content_flags where kind = new.kind and item_id = new.item_id and resolved_at is null) >= 20 then
    return null;
  end if;
  if (select count(*) from public.content_flags where ip_hash = new.ip_hash and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many reports from you just now. Please try again later.';
  end if;
  if (select count(*) from public.content_flags where created_at > now() - interval '1 hour') >= 300 then
    raise exception 'Reporting is busy. Please try again later.';
  end if;
  return new;
end $$;
revoke execute on function public.content_flags_before_insert() from public, anon, authenticated;
drop trigger if exists content_flags_before_insert on public.content_flags;
create trigger content_flags_before_insert before insert on public.content_flags
  for each row execute function public.content_flags_before_insert();

alter table public.content_flags enable row level security;
revoke all on public.content_flags from anon, authenticated;
grant insert (kind, item_id, reason, note) on public.content_flags to anon, authenticated;
grant select (id, kind, item_id, reason, note, created_at, resolved_at) on public.content_flags to authenticated;
grant update (resolved_at) on public.content_flags to authenticated;
grant delete on public.content_flags to authenticated;
drop policy if exists "add flags" on public.content_flags;
create policy "add flags" on public.content_flags for insert to anon, authenticated with check (true);
drop policy if exists "admins read flags" on public.content_flags;
create policy "admins read flags" on public.content_flags for select to authenticated using ((select public.is_admin()));
drop policy if exists "admins resolve flags" on public.content_flags;
create policy "admins resolve flags" on public.content_flags for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "admins delete flags" on public.content_flags;
create policy "admins delete flags" on public.content_flags for delete to authenticated using ((select public.is_admin()));

-- ---------- 5. Own-row tables: hidden people, accepted terms, saved places ----------
create table if not exists public.blocked_users (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  blocked_id uuid        not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_id),
  check (user_id <> blocked_id)
);
create index if not exists blocked_users_blocked_idx on public.blocked_users (blocked_id);

create table if not exists public.terms_accepted (
  user_id     uuid        primary key default auth.uid() references auth.users(id) on delete cascade,
  version     text        not null check (version ~ '^[0-9A-Za-z._-]{1,20}$'),
  accepted_at timestamptz not null default now()
);

create table if not exists public.saved_places (
  user_id  uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  list     text        not null check (list in ('fav','want','been')),
  place_id text        not null check (place_id ~ '^[A-Za-z0-9:_-]{1,40}$'),
  saved_at timestamptz not null default now(),
  primary key (user_id, list, place_id)
);

create or replace function public.own_rows_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'terms_accepted' then
    new.accepted_at := now();
  elsif tg_table_name = 'saved_places' then
    new.saved_at := least(coalesce(new.saved_at, now()), now());
    if tg_op = 'INSERT' and (select count(*) from public.saved_places where user_id = new.user_id) >= 1500 then
      raise exception 'You have saved too many places.';
    end if;
  elsif tg_op = 'INSERT' and (select count(*) from public.blocked_users where user_id = new.user_id) >= 500 then
    raise exception 'You have hidden too many people.';
  end if;
  return new;
end $$;
revoke execute on function public.own_rows_before_write() from public, anon, authenticated;

do $$ declare t text; begin
  foreach t in array array['blocked_users','terms_accepted','saved_places'] loop
    execute format('drop trigger if exists own_rows_before_write on public.%I', t);
    execute format('create trigger own_rows_before_write before insert or update on public.%I for each row execute function public.own_rows_before_write()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "read own rows" on public.%I', t);
    execute format('create policy "read own rows" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('drop policy if exists "add own rows" on public.%I', t);
    execute format('create policy "add own rows" on public.%I for insert to authenticated with check (user_id = (select auth.uid()) and (select public.is_signed_in()))', t);
    execute format('drop policy if exists "edit own rows" on public.%I', t);
    execute format('create policy "edit own rows" on public.%I for update to authenticated using (user_id = (select auth.uid()) and (select public.is_signed_in())) with check (user_id = (select auth.uid()) and (select public.is_signed_in()))', t);
    execute format('drop policy if exists "delete own rows" on public.%I', t);
    execute format('create policy "delete own rows" on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;
grant insert (user_id, blocked_id), update (user_id, blocked_id) on public.blocked_users to authenticated;
grant insert (user_id, version), update (user_id, version) on public.terms_accepted to authenticated;
grant insert (user_id, list, place_id, saved_at), update (user_id, list, place_id, saved_at) on public.saved_places to authenticated;

-- ---------- 6. Usage counts: totals per day, no people ----------
create table if not exists public.usage_daily (
  day  date    not null default current_date,
  kind text    not null,
  key  text    not null default '',
  n    integer not null default 0,
  primary key (day, kind, key)
);
alter table public.usage_daily enable row level security;
revoke all on public.usage_daily from anon, authenticated;
grant select on public.usage_daily to authenticated;
drop policy if exists "admins read usage" on public.usage_daily;
create policy "admins read usage" on public.usage_daily for select to authenticated using ((select public.is_admin()));

-- Today's count per visitor address, only to stop one person inflating the totals. The address is scrambled
-- with the date, nobody can read this table through the site, and older days are deleted as new counts come in.
create table if not exists public.usage_limits (
  day  date    not null,
  who  text    not null,
  kind text    not null,
  key  text    not null,
  n    integer not null default 1,
  primary key (day, who, kind, key)
);
alter table public.usage_limits enable row level security;
revoke all on public.usage_limits from anon, authenticated;

create or replace function public.count_event(kind text, key text default null) returns void
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  ev  text := $1;
  k   text := coalesce($2, '');
  who_ text;
  ok  boolean;
begin
  if ev is null or ev not in ('search_empty','search_ok','near_me','open','directions','share','filter','save') then
    raise exception 'Unknown event';
  end if;
  if ev in ('search_empty','search_ok','near_me') then k := ''; -- never any search text
  elsif ev = 'filter' then
    if k !~ '^[a-z][a-z0-9_]{0,23}$' then raise exception 'Unknown key'; end if;
  elsif ev = 'save' then
    if k not in ('fav','want','been') then raise exception 'Unknown key'; end if;
  elsif k ~ '^U[0-9]{1,9}$' then
    if not exists (select 1 from public.user_places where id = substr(k, 2)::bigint and approved and not hidden) then return; end if;
  elsif k !~ '^[A-Z][0-9]{3}$' then raise exception 'Unknown key';
  end if;

  delete from public.usage_limits where day < current_date;
  who_ := encode(sha256(convert_to(public.request_ip_hash() || current_date, 'UTF8')), 'hex');
  -- per address and day: 10 of the same thing, 300 in all
  if (select coalesce(sum(n), 0) from public.usage_limits where day = current_date and who = who_) >= 300 then return; end if;
  insert into public.usage_limits as l (day, who, kind, key) values (current_date, who_, ev, k)
    on conflict (day, who, kind, key) do update set n = l.n + 1 where l.n < 10 returning true into ok;
  if ok is null then return; end if;
  -- made-up names must not fill the table
  if not exists (select 1 from public.usage_daily where day = current_date and kind = ev and key = k)
     and (select count(*) from public.usage_daily where day = current_date and kind = ev) >= (case ev when 'filter' then 60 else 1000 end) then return; end if;
  insert into public.usage_daily as u (day, kind, key, n) values (current_date, ev, k, 1)
    on conflict (day, kind, key) do update set n = u.n + 1;
end $$;
revoke execute on function public.count_event(text, text) from public;
grant execute on function public.count_event(text, text) to anon, authenticated;

-- ---------- 7. One row of public facts per place ----------
-- reviews: people who gave stars (each person's newest rating counts once). Averages are null under 3 people.
-- warning: gate_broken, fence_gap, not_fenced or closed. Visitors' own recorded fence values are never changed.
create or replace function public.place_stats()
returns table (place_id text, reviews integer, stars numeric, secure numeric, confirms integer,
               last_confirmed timestamptz, warning text, warning_at timestamptz, photo text)
language sql stable security definer set search_path = '' as $$
  with vis as (
    select r.*, coalesce(r.user_id::text, 'r' || r.id) as who from public.reports r where not r.hidden
  ), rated as (
    select distinct on (v.place_id, v.who) v.place_id, v.stars from vis v
    where v.stars is not null order by v.place_id, v.who, v.created_at desc, v.id desc
  ), sec as (
    select distinct on (v.place_id, v.who) v.place_id, v.secure from vis v
    where v.secure is not null order by v.place_id, v.who, v.created_at desc, v.id desc
  ), rs as (
    select r.place_id, count(*)::int n, case when count(*) >= 3 then round(avg(r.stars), 1) end a from rated r group by 1
  ), ss as (
    select s.place_id, case when count(*) >= 3 then round(avg(s.secure), 1) end a from sec s group by 1
  ), said as ( -- what each person last said about the fence
    select distinct on (x.place_id, x.user_id) x.place_id, x.good, x.at from (
      select f.place_id, f.user_id, f.answer = 'yes' as good, f.created_at as at from public.fact_checks f
      union all
      select v.place_id, v.user_id, v.status = 'fenced', v.created_at from vis v
      where v.user_id is not null and v.status in ('fenced','not_fenced')
    ) x order by x.place_id, x.user_id, x.at desc, x.good
  ), cf as (
    select s.place_id, count(*)::int n, max(s.at) at from said s where s.good group by 1
  ), bad as (
    select distinct on (b.place_id) b.place_id, b.what, b.at from (
      select v.place_id, v.created_at as at,
        case when v.status in ('gate_broken','not_fenced','closed') then v.status
             when 'gate_broken' = any (v.tags) then 'gate_broken' else 'fence_gap' end as what
      from vis v
      where v.created_at > now() - interval '90 days'
        and (v.status in ('gate_broken','not_fenced','closed') or v.tags && array['gate_broken','fence_gap'])
      union all
      select f.place_id, f.created_at, 'not_fenced' from public.fact_checks f
      where f.answer = 'no' and f.created_at > now() - interval '90 days'
    ) b order by b.place_id, b.at desc, b.what
  ), good as (
    select g.place_id, max(g.at) at from (
      select v.place_id, v.created_at as at from vis v where v.status in ('fixed','fenced')
      union all select f.place_id, f.created_at from public.fact_checks f where f.answer = 'yes'
      union all select c.place_id, c.cleared_at from public.warning_clears c
    ) g group by 1
  ), live as (
    select b.place_id, b.what, b.at from bad b left join good g on g.place_id = b.place_id where g.at is null or g.at <= b.at
  ), ph as (
    select distinct on (p.place_id) p.place_id, p.path from public.photos p
    where p.approved and not p.hidden order by p.place_id, p.created_at desc, p.id desc
  ), ids as (
    select rs.place_id from rs union select ss.place_id from ss union select cf.place_id from cf
    union select live.place_id from live union select ph.place_id from ph
  )
  select i.place_id, coalesce(rs.n, 0), rs.a, ss.a, coalesce(cf.n, 0), cf.at, live.what, live.at, ph.path
  from ids i
  left join rs on rs.place_id = i.place_id left join ss on ss.place_id = i.place_id
  left join cf on cf.place_id = i.place_id left join live on live.place_id = i.place_id
  left join ph on ph.place_id = i.place_id
  order by i.place_id
$$;
revoke execute on function public.place_stats() from public;
grant execute on function public.place_stats() to anon, authenticated;

-- ---------- 8. Credit beside names: counts only, for at most 200 people per call ----------
create or replace function public.contributor_stats(ids uuid[])
returns table (user_id uuid, places_checked integer, first_confirms integer)
language sql stable security definer set search_path = '' as $$
  with who as (select distinct u from unnest(ids[1:200]) u where u is not null),
  did as (
    select r.user_id u, r.place_id p from public.reports r join who on who.u = r.user_id where not r.hidden
    union
    select f.user_id, f.place_id from public.fact_checks f join who on who.u = f.user_id where f.answer <> 'unsure'
  ), firsts as (
    select distinct on (x.p) x.p, x.u from (
      select f.place_id p, f.user_id u, f.first_yes_at as at from public.fact_checks f where f.first_yes_at is not null
      union all
      select r.place_id, r.user_id, r.created_at from public.reports r where r.status = 'fenced' and not r.hidden and r.user_id is not null
    ) x order by x.p, x.at, x.u
  )
  select w.u, (select count(*)::int from did d where d.u = w.u), (select count(*)::int from firsts f where f.u = w.u) from who w
$$;
revoke execute on function public.contributor_stats(uuid[]) from public;
grant execute on function public.contributor_stats(uuid[]) to anon, authenticated;

-- ---------- 9. Delete my account ----------
-- The page removes the person's photo files through the Storage API first (SQL may not delete files).
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Please sign in first.'; end if;
  if public.is_admin() then raise exception 'Admin accounts cannot be deleted here.'; end if;
  delete from public.content_flags f where
       (f.kind = 'report' and f.item_id in (select id::text from public.reports where user_id = me))
    or (f.kind = 'photo'  and f.item_id in (select id::text from public.photos where user_id = me))
    or (f.kind = 'place'  and f.item_id in (select 'U' || id from public.user_places where user_id = me));
  delete from public.reports        where user_id = me;
  delete from public.photos         where user_id = me;
  delete from public.user_places    where user_id = me;
  delete from public.fact_checks    where user_id = me;
  delete from public.saved_places   where user_id = me;
  delete from public.blocked_users  where user_id = me or blocked_id = me;
  delete from public.terms_accepted where user_id = me;
  delete from auth.users where id = me;
end $$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- New functions and tables become visible to the site straight away.
notify pgrst, 'reload schema';
