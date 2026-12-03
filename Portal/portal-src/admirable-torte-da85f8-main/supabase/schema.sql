-- Run this once in Supabase: SQL Editor > New query > paste > Run.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  artist_name text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.releases (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  artist text not null,
  type text not null check (type in ('Single','EP','Album')),
  genre text,
  release_date date not null,
  status text not null default 'submitted' check (status in ('submitted','in_review','approved','delivered')),
  cover_path text,
  credits jsonb not null default '[]',
  tracks jsonb not null default '[]',
  created_at timestamptz not null default now()
);

-- Helpers (security definer so policies can check the caller's profile)
create function public.app_is_admin() returns boolean language sql security definer stable set search_path = public as
$$ select coalesce((select is_admin from profiles where id = auth.uid()), false) $$;

create function public.app_is_approved() returns boolean language sql security definer stable set search_path = public as
$$ select coalesce((select status = 'approved' from profiles where id = auth.uid()), false) $$;

-- Create a pending profile whenever someone signs up
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  insert into profiles (id, email, artist_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'artist_name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Row level security: who can see and change what
alter table public.profiles enable row level security;
alter table public.releases enable row level security;

create policy "read own profile or admin" on public.profiles for select using (id = auth.uid() or app_is_admin());
create policy "admin updates profiles" on public.profiles for update using (app_is_admin());

create policy "read own releases or admin" on public.releases for select using (owner = auth.uid() or app_is_admin());
create policy "approved artists submit" on public.releases for insert with check (owner = auth.uid() and app_is_approved() and status = 'submitted');
create policy "admin updates releases" on public.releases for update using (app_is_admin());
create policy "admin deletes releases" on public.releases for delete using (app_is_admin());

-- Private file storage (audio and cover art), one folder per artist
insert into storage.buckets (id, name, public, file_size_limit)
values ('releases', 'releases', false, 209715200) on conflict (id) do nothing;

create policy "approved artists upload to own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'releases' and (storage.foldername(name))[1] = auth.uid()::text and app_is_approved());
create policy "read own files or admin" on storage.objects for select to authenticated
  using (bucket_id = 'releases' and ((storage.foldername(name))[1] = auth.uid()::text or app_is_admin()));
