-- AHD-0.0.21 — approved artist directory for artist accounts
-- Run once in Supabase SQL Editor after AHD-0.0.20 is installed.
-- Exposes community profile fields only; never exposes email, earnings, or account status.

create or replace function public.get_artist_directory(p_search text default '')
returns table (
  id uuid,
  artist_name text,
  display_name text,
  bio text,
  roles text[],
  avatar_path text,
  banner_path text,
  online boolean,
  last_active timestamptz
)
language sql
security definer
stable
set search_path = public
as $$
  select
    p.id,
    p.artist_name,
    p.display_name,
    p.bio,
    p.roles,
    p.avatar_path,
    p.banner_path,
    coalesce(not p.appear_offline and p.last_active > now() - interval '3 minutes', false) as online,
    case when p.appear_offline then null else p.last_active end as last_active
  from public.profiles p
  where public.app_can_use()
    and p.status = 'approved'
    and not coalesce(p.is_admin, false)
    and p.id <> auth.uid()
    and (
      nullif(btrim(coalesce(p_search, '')), '') is null
      or coalesce(p.display_name, '') ilike '%' || btrim(p_search) || '%'
      or coalesce(p.artist_name, '') ilike '%' || btrim(p_search) || '%'
    )
  order by
    (not p.appear_offline and p.last_active > now() - interval '3 minutes') desc,
    coalesce(nullif(p.display_name, ''), p.artist_name) asc
  limit 200;
$$;

revoke all on function public.get_artist_directory(text) from public, anon;
grant execute on function public.get_artist_directory(text) to authenticated;
