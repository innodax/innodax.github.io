-- Migrace 2027-01-03: ověření současného hesla (změna hesla, smazání účtu)
-- a přezdívka v profilu.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už tyto změny obsahuje.)
--
-- PŘEZDÍVKA: nepovinná, do 40 znaků. Vidí ji spoluhráči v soupisce týmu
-- (my_team_members) ve tvaru „Přezdívka (Jméno Příjmení)“.
--
-- Profil nově chce u změny hesla a u smazání účtu současné heslo — kdo
-- najde přihlášený počítač, nesmí účet převzít ani smazat.
--  - verify_my_password(): ověří heslo přihlášeného uživatele (změna hesla
--    jde přes Supabase Auth, tam heslo ověří web touto funkcí předem).
--  - delete_my_account(rok, heslo): heslo ověří sama — bez správného hesla
--    účet nesmaže, ani když ji někdo zavolá přímo přes API. Stará verze
--    bez hesla se ruší.
-- Nepovedené pokusy se počítají: po 5 špatných heslech za 15 minut se další
-- pokusy odmítají (hádání hesla z ukradeného přihlášení).
--
-- POŘADÍ: nahrát novou verzi webu a hned spustit migraci. Mezitím se nový
-- profil nenačte (čte sloupec nickname) — proto hned. Na starém webu po
-- migraci nepůjde smazat účet.

-- ─── Přezdívka ───
alter table public.profiles add column if not exists nickname text
  check (nickname is null or char_length(btrim(nickname)) between 1 and 40);
grant update (nickname) on public.profiles to authenticated;

-- Soupiska týmu i s přezdívkou. Jiný návratový typ → nejdřív smazat.
drop function if exists public.my_team_members(int);
create function public.my_team_members(p_event_year int)
returns table (
  profile_id uuid,
  first_name text,
  last_name text,
  nickname text,
  category text,
  is_captain boolean
)
language sql
security definer set search_path = public
stable
as $$
  select p.id, p.first_name, p.last_name, p.nickname, r.category, (t.created_by = p.id)
  from public.tournament_registrations r
  join public.profiles p on p.id = r.profile_id
  join public.teams t on t.id = r.team_id
  where r.team_id = public.my_team_id(p_event_year)
  order by (t.created_by = p.id) desc, p.last_name, p.first_name;
$$;

revoke execute on function public.my_team_members(int) from public, anon;
grant execute on function public.my_team_members(int) to authenticated;

-- ─── Ověření hesla ───

create table if not exists public.password_check_failures (
  profile_id uuid not null references auth.users(id) on delete cascade,
  failed_at timestamptz not null default now()
);
create index if not exists password_check_failures_profile_idx
  on public.password_check_failures (profile_id, failed_at);
-- Jen pro funkce níže (security definer) — přes API ani číst, ani zapisovat.
alter table public.password_check_failures enable row level security;
revoke all on public.password_check_failures from public, anon, authenticated;

-- Vnitřní kontrola hesla. Při špatném hesle NEvyhazuje výjimku, ale vrací
-- false — výjimka by vrátila zpět i zápis nepovedeného pokusu.
create or replace function public.check_my_password(p_password text)
returns boolean
language plpgsql
security definer set search_path = public, extensions
as $$
declare
  v_hash text;
  v_ok boolean;
begin
  if auth.uid() is null then
    raise exception 'Nejste přihlášeni.';
  end if;

  if (
    select count(*) from public.password_check_failures
    where profile_id = auth.uid() and failed_at > now() - interval '15 minutes'
  ) >= 5 then
    raise exception 'Příliš mnoho nepovedených pokusů. Zkuste to prosím znovu za 15 minut.'
      using hint = 'current_password';
  end if;

  select encrypted_password into v_hash from auth.users where id = auth.uid();
  v_ok := coalesce(v_hash, '') <> '' and coalesce(p_password, '') <> ''
    and v_hash = extensions.crypt(p_password, v_hash);

  if v_ok then
    delete from public.password_check_failures where profile_id = auth.uid();
  else
    insert into public.password_check_failures (profile_id) values (auth.uid());
    delete from public.password_check_failures
    where profile_id = auth.uid() and failed_at < now() - interval '1 day';
  end if;
  return v_ok;
end;
$$;

revoke execute on function public.check_my_password(text) from public, anon, authenticated;

-- Pro web: ověření hesla před změnou hesla.
create or replace function public.verify_my_password(p_password text)
returns boolean
language sql
security definer set search_path = public
as $$
  select public.check_my_password(p_password);
$$;

revoke execute on function public.verify_my_password(text) from public, anon;
grant execute on function public.verify_my_password(text) to authenticated;

-- Smazání účtu s heslem. Vrací false při špatném hesle (nic se nesmaže),
-- true po smazání. Kapitána týmu s dalšími členy odmítne výjimkou.
drop function if exists public.delete_my_account(int);

create or replace function public.delete_my_account(p_event_year int, p_password text)
returns boolean
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Nejste přihlášeni.';
  end if;

  -- Bez téhle kontroly by kapitán poslal jiný ročník a obešel podmínku níže.
  if p_event_year is distinct from public.current_event_year() then
    raise exception 'Neplatný ročník.';
  end if;

  if not public.check_my_password(p_password) then
    return false;
  end if;

  if exists (
    select 1 from public.teams t
    where t.created_by = auth.uid() and t.event_year = p_event_year
      and exists (
        select 1 from public.tournament_registrations r
        where r.team_id = t.id and r.profile_id <> auth.uid()
      )
  ) then
    raise exception 'Jste kapitán týmu. Než účet smažete, předejte kapitánství jinému členovi.';
  end if;

  delete from public.teams where created_by = auth.uid();
  delete from auth.users where id = auth.uid();
  return true;
end;
$$;

revoke execute on function public.delete_my_account(int, text) from public, anon;
grant execute on function public.delete_my_account(int, text) to authenticated;
