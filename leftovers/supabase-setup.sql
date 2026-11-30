-- Leftovers app: one-time Supabase setup.
-- Paste this whole file into Supabase > SQL Editor > New query, then click Run.
-- It is safe to run more than once.

-- 1. Who belongs to the household. Only emails listed here can see or change food.
--    Add your emails in the separate step in the README (not in this file, which is public).
create table if not exists public.allowed_users (
  email text primary key
);
alter table public.allowed_users enable row level security;
-- No policies on purpose: the app can never read or change this list.

create or replace function public.is_household_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.allowed_users
    where lower(email) = lower(auth.jwt() ->> 'email')
  );
$$;
revoke all on function public.is_household_member() from public, anon;
grant execute on function public.is_household_member() to authenticated;

-- 2. The food list.
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 200),
  photo_path text,
  location text not null check (location in ('fridge', 'freezer')),
  date_stored date not null,
  use_by date not null,
  status text not null default 'active' check (status in ('active', 'eaten', 'tossed')),
  finished_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists items_status_use_by on public.items (status, use_by);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists items_touch on public.items;
create trigger items_touch before update on public.items
  for each row execute function public.touch_updated_at();

alter table public.items enable row level security;
-- Newer Supabase projects don't open new tables to the app automatically.
-- Signed-in people get access here; the policies below still limit it to the household.
grant select, insert, update, delete on public.items to authenticated;
revoke all on public.items from anon;

drop policy if exists "household reads items" on public.items;
create policy "household reads items" on public.items
  for select to authenticated using (public.is_household_member());

drop policy if exists "household adds items" on public.items;
create policy "household adds items" on public.items
  for insert to authenticated with check (public.is_household_member());

drop policy if exists "household changes items" on public.items;
create policy "household changes items" on public.items
  for update to authenticated
  using (public.is_household_member())
  with check (public.is_household_member());

drop policy if exists "household deletes items" on public.items;
create policy "household deletes items" on public.items
  for delete to authenticated using (public.is_household_member());

-- 3. Live updates, so a change on one phone shows up on the other.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'items'
  ) then
    alter publication supabase_realtime add table public.items;
  end if;
end;
$$;

-- 4. Private photo storage.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "household reads photos" on storage.objects;
create policy "household reads photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'photos' and public.is_household_member());

drop policy if exists "household uploads photos" on storage.objects;
create policy "household uploads photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'photos' and public.is_household_member());

drop policy if exists "household deletes photos" on storage.objects;
create policy "household deletes photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'photos' and public.is_household_member());
