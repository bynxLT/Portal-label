-- Ana Hill artist portal 1.0
-- Run once in Supabase: SQL Editor > New query > paste all of this > Run.
-- Safe to run on your existing project: it only ADDS things. It does not delete
-- any accounts, releases, files, messages or older tables.

-- 1. New profile fields (payout details) and a note field on releases
alter table public.profiles add column if not exists payout_method text not null default '';
alter table public.profiles add column if not exists payout_handle text not null default '';
alter table public.releases add column if not exists label_note text not null default '';
alter table public.releases add column if not exists imprint text not null default '';

-- Helpers (only created if your project doesn't have them yet)
create or replace function public.portal_is_admin() returns boolean language sql security definer stable set search_path = public as
$$ select coalesce((select is_admin from profiles where id = auth.uid()), false) $$;
create or replace function public.portal_is_approved() returns boolean language sql security definer stable set search_path = public as
$$ select coalesce((select status = 'approved' from profiles where id = auth.uid()), false) $$;

-- 2. Statement: every amount added to or taken from an artist's balance
create table if not exists public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  artist uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('opening','royalty','sync','advance','recoup','payout','adjust')),
  amount numeric(12,2) not null,
  description text not null default '',
  entry_date date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists ledger_entries_artist on public.ledger_entries(artist);
alter table public.ledger_entries enable row level security;
drop policy if exists "ledger read own or admin" on public.ledger_entries;
create policy "ledger read own or admin" on public.ledger_entries for select using (artist = auth.uid() or portal_is_admin());
drop policy if exists "ledger admin insert" on public.ledger_entries;
create policy "ledger admin insert" on public.ledger_entries for insert with check (portal_is_admin());
drop policy if exists "ledger admin delete" on public.ledger_entries;
create policy "ledger admin delete" on public.ledger_entries for delete using (portal_is_admin());

-- 3. Payout requests
create table if not exists public.payout_requests (
  id uuid primary key default gen_random_uuid(),
  artist uuid not null references public.profiles(id) on delete cascade,
  amount numeric(12,2) not null check (amount >= 25),
  send_to text not null default '',
  note text not null default '',
  status text not null default 'pending' check (status in ('pending','paid','declined')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists payout_requests_artist on public.payout_requests(artist);
alter table public.payout_requests enable row level security;
drop policy if exists "payouts read own or admin" on public.payout_requests;
create policy "payouts read own or admin" on public.payout_requests for select using (artist = auth.uid() or portal_is_admin());
-- No insert/update policies on purpose: changes go through the functions below,
-- which check the balance and who is asking.

-- 4. Functions the website calls
create or replace function public.portal_balance(p_artist uuid) returns numeric language sql security definer stable set search_path = public as
$$ select coalesce(sum(amount), 0) from ledger_entries where artist = p_artist $$;
revoke all on function public.portal_balance(uuid) from public, anon;

-- Artist saves their own name and payout details (nothing else on their profile)
create or replace function public.portal_update_profile(p_artist_name text, p_payout_method text, p_payout_handle text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in again.'; end if;
  if length(btrim(coalesce(p_artist_name, ''))) = 0 then raise exception 'Add your artist name.'; end if;
  update profiles set artist_name = left(btrim(p_artist_name), 80),
    payout_method = left(coalesce(p_payout_method, ''), 40),
    payout_handle = left(btrim(coalesce(p_payout_handle, '')), 120)
  where id = auth.uid();
end $$;
revoke all on function public.portal_update_profile(text, text, text) from public, anon;
grant execute on function public.portal_update_profile(text, text, text) to authenticated;

-- Artist asks to be paid. Checks they are approved, have a payout method,
-- and are not asking for more than they have.
create or replace function public.portal_request_payout(p_amount numeric, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_avail numeric; v_to text; v_id uuid;
begin
  if not portal_is_approved() then raise exception 'Your account is not approved yet.'; end if;
  select nullif(btrim(payout_method || case when payout_handle <> '' then ' · ' || payout_handle else '' end), '')
    into v_to from profiles where id = auth.uid();
  if v_to is null then raise exception 'Add a payout method in Profile first.'; end if;
  if p_amount is null or p_amount < 25 then raise exception 'The minimum payout is $25.'; end if;
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
  v_avail := portal_balance(auth.uid()) - coalesce((select sum(amount) from payout_requests where artist = auth.uid() and status = 'pending'), 0);
  if round(p_amount, 2) > v_avail then raise exception 'That is more than your available balance.'; end if;
  insert into payout_requests (artist, amount, send_to, note) values (auth.uid(), round(p_amount, 2), v_to, left(coalesce(p_note, ''), 200))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.portal_request_payout(numeric, text) from public, anon;
grant execute on function public.portal_request_payout(numeric, text) to authenticated;

-- Label marks a request paid (adds the payout to the statement) or declines it
create or replace function public.portal_close_payout(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare r payout_requests;
begin
  if not portal_is_admin() then raise exception 'Only the label can do this.'; end if;
  if p_status not in ('paid','declined') then raise exception 'Unknown status.'; end if;
  select * into r from payout_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'This request was already handled.'; end if;
  update payout_requests set status = p_status, closed_at = now() where id = p_id;
  if p_status = 'paid' then
    insert into ledger_entries (artist, kind, amount, description) values (r.artist, 'payout', -r.amount, 'Payout · ' || r.send_to);
  end if;
end $$;
revoke all on function public.portal_close_payout(uuid, text) from public, anon;
grant execute on function public.portal_close_payout(uuid, text) to authenticated;

-- 5. Carry over the old single "earnings" number as an opening balance (once)
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'earnings') then
    execute $q$
      insert into ledger_entries (artist, kind, amount, description)
      select p.id, 'opening', p.earnings, 'Opening balance (from the old portal)'
      from profiles p
      where coalesce(p.earnings, 0) <> 0
        and not exists (select 1 from ledger_entries l where l.artist = p.id)
    $q$;
  end if;
end $$;

-- 6. Stop artists from changing their own profile directly (status, admin flag,
--    old earnings). Profile edits go through portal_update_profile above.
do $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'profiles' and cmd = 'UPDATE' loop
    execute format('drop policy %I on public.profiles', pol.policyname);
  end loop;
end $$;
create policy "admin updates profiles" on public.profiles for update using (portal_is_admin());
