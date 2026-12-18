-- Anyone can read; posting needs a real (email) account.
-- Run after supabase-reports.sql, supabase-review-owners.sql and supabase-community.sql.
-- Blocks: posting with no account, and posting or editing from the invisible anonymous
-- accounts the site used to create. Owners of old anonymous posts can still delete them
-- from the same phone or browser; admins keep full control.

create or replace function public.is_signed_in() returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;
revoke execute on function public.is_signed_in() from public;
grant execute on function public.is_signed_in() to anon, authenticated;

-- reports: no more posting without an account
drop policy if exists "add reports" on public.reports;
create policy "add reports" on public.reports for insert to authenticated
  with check ((select public.is_signed_in()));
revoke insert on public.reports from anon;
drop policy if exists "edit own reports" on public.reports;
create policy "edit own reports" on public.reports for update to authenticated
  using ((user_id = (select auth.uid()) and (select public.is_signed_in())) or (select public.is_admin()))
  with check ((user_id = (select auth.uid()) and (select public.is_signed_in())) or (select public.is_admin()));

-- visitor places and photos
do $$
declare t text;
begin
  foreach t in array array['user_places', 'photos'] loop
    execute format('drop policy if exists "add %1$s" on public.%1$I', t);
    execute format('create policy "add %1$s" on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()) and (select public.is_signed_in()))', t);
    execute format('drop policy if exists "edit %1$s" on public.%1$I', t);
    execute format('create policy "edit %1$s" on public.%1$I for update to authenticated using ((user_id = (select auth.uid()) and (select public.is_signed_in())) or (select public.is_admin())) with check ((user_id = (select auth.uid()) and (select public.is_signed_in())) or (select public.is_admin()))', t);
  end loop;
end $$;

-- photo files: only signed-in accounts may upload (delete-own stays as it was)
drop policy if exists "signed in to upload photos" on storage.objects;
create policy "signed in to upload photos" on storage.objects as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'photos' or (select public.is_signed_in()));
