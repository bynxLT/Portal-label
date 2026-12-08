-- Ana Hill artist portal 1.1: the new release maker
-- Run once in Supabase AFTER portal-1.0.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to run more than once. It only adds things and does not delete any releases or files.

-- 1. Allow "Compilation" as a release type (keeps Single, EP and Album)
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.releases'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%type%'
  loop
    execute format('alter table public.releases drop constraint %I', c);
  end loop;
end $$;
alter table public.releases add constraint releases_type_check check (type in ('Single','EP','Album','Compilation'));

-- 2. Extra release details from the release maker
--    (version, featured artists, second genre, language, © and ℗ lines, original release date)
alter table public.releases add column if not exists details jsonb not null default '{}'::jsonb;
