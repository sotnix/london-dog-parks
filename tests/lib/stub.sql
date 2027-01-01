-- The parts of a Supabase project that setup/*.sql relies on: roles, auth and storage.
-- Written to be as permissive as a real project by default, so a missing "revoke" shows up in the permission tests.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
-- Supabase's "postgres" role is not a superuser; the setup files run as this one.
create role owner_role nologin createrole createdb bypassrls;
grant anon, authenticated, service_role to owner_role;

create schema extensions;
create extension pgcrypto with schema extensions;
create schema auth;
create schema storage;
grant usage on schema auth, storage, extensions to anon, authenticated, service_role, owner_role;
grant create on schema extensions to owner_role;
alter schema public owner to owner_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges for role owner_role in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role owner_role in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role owner_role in schema public grant all on functions to anon, authenticated, service_role;
alter role anon set search_path = "$user", public, extensions;

create table auth.users (
  id uuid primary key default gen_random_uuid(), aud text default 'authenticated', role text default 'authenticated',
  email text unique, encrypted_password text, is_anonymous boolean not null default false,
  raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}',
  created_at timestamptz default now(), updated_at timestamptz default now(), last_sign_in_at timestamptz);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, provider text, identity_data jsonb default '{}', created_at timestamptz default now());
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz default now());
create table auth.refresh_tokens (id bigserial primary key, token text unique, user_id text, session_id uuid references auth.sessions(id) on delete cascade, revoked boolean default false);
grant all on all tables in schema auth to owner_role;
grant all on all sequences in schema auth to owner_role;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt() ->> 'email' $$;
grant execute on all functions in schema auth to public;

create table storage.buckets (id text primary key, name text not null unique, owner uuid, owner_id text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), unique (bucket_id, name));
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
alter table storage.buckets owner to owner_role;
alter table storage.objects owner to owner_role;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)] $$;
create function storage.extension(name text) returns text language sql immutable as $$ select reverse(split_part(reverse(name), '.', 1)) $$;
grant execute on all functions in schema storage to public;
-- Supabase refuses SQL deletes from storage tables: files must be removed through the Storage API.
create function storage.protect_delete() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('storage.allow_delete_query', true), 'false') <> 'true' then
    raise exception 'Direct deletion from storage tables is not allowed. Use the Storage API instead.' using errcode = '42501';
  end if;
  return null;
end $$;
create trigger protect_objects_delete before delete on storage.objects for each statement execute function storage.protect_delete();
create trigger protect_buckets_delete before delete on storage.buckets for each statement execute function storage.protect_delete();
