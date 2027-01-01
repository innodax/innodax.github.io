-- Migrace 2027-01-12: administrace — hry doprovodného programu.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už změny obsahuje.)
--
-- Vyžaduje 2027-01-11. Přidává termín a zveřejnění her a jejich správu na
-- webu (/administrace#program). Stávající hry zůstanou zveřejněné, nové
-- začínají skryté. Když některá hra nesplňuje nové limity, skončí chybou se
-- seznamem a nic nezmění. Spustit před nahráním webu (bez ní záložka
-- Program jen ohlásí chybu), opakované spuštění nevadí.

begin;

do $$
declare
  v_bad text;
begin
  select string_agg('„' || left(title, 60) || '“ (' || id || ')', ', ') into v_bad
  from public.activities
  where char_length(btrim(title)) not between 1 and 100
     or char_length(description) > 2000
     or capacity not between 1 and 100;
  if v_bad is not null then
    raise exception 'Tyto hry je potřeba nejdřív upravit (název 1–100 znaků, popis nejvýš 2000, kapacita 1–100): %', v_bad;
  end if;
end;
$$;

alter table public.activities add column if not exists starts_at timestamptz;
alter table public.activities add column if not exists ends_at timestamptz;
-- Stávající hry dostanou true (sloupec vzniká jen poprvé), nové false.
alter table public.activities add column if not exists published boolean not null default true;
alter table public.activities alter column published set default false;
alter table public.activities alter column block_id set default 0;

alter table public.activities drop constraint if exists activities_title_check;
alter table public.activities add constraint activities_title_check
  check (char_length(btrim(title)) between 1 and 100);
alter table public.activities drop constraint if exists activities_description_check;
alter table public.activities add constraint activities_description_check
  check (char_length(description) <= 2000);
alter table public.activities drop constraint if exists activities_capacity_check;
alter table public.activities add constraint activities_capacity_check
  check (capacity between 1 and 100);
alter table public.activities drop constraint if exists activities_times_check;
alter table public.activities add constraint activities_times_check check (
  (starts_at is null and ends_at is null)
  or (starts_at is not null and ends_at is not null and ends_at > starts_at)
);

grant select (starts_at, ends_at) on public.activities to anon, authenticated;
drop policy if exists "activities: veřejně čitelné (i bez přihlášení)" on public.activities;
create policy "activities: veřejně čitelné (i bez přihlášení)"
  on public.activities for select
  using (published);

create or replace view public.activity_capacity as
select
  a.id as activity_id,
  a.title,
  a.capacity,
  count(s.id) as taken,
  a.capacity - count(s.id) as remaining
from public.activities a
left join public.activity_signups s on s.activity_id = a.id
where a.published
group by a.id, a.title, a.capacity;

create or replace function public.check_activity_capacity()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  taken int;
  max_capacity int;
  is_published boolean;
begin
  select capacity, published into max_capacity, is_published
  from public.activities
  where id = new.activity_id
  for update;

  if is_published is not true then
    raise exception 'Na tuto hru se zatím nejde přihlásit.';
  end if;

  select count(*) into taken
  from public.activity_signups
  where activity_id = new.activity_id;

  if taken >= max_capacity then
    raise exception 'Aktivita je již plně obsazená';
  end if;

  return new;
end;
$$;

create or replace function public.guard_activity_storyteller()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if new.storyteller_id is null then
    return new;
  end if;
  -- Beze změny vypravěče i ročníku se nekontroluje — jiné úpravy hry musí
  -- projít, i když vypravěč roli mezitím ztratil.
  if tg_op = 'UPDATE' and new.storyteller_id = old.storyteller_id and new.event_year = old.event_year then
    return new;
  end if;
  -- Zámek profilu: souběžné odebrání role (organizer_set_storyteller_role).
  perform 1 from public.profiles where id = new.storyteller_id for share;
  if not exists (
    select 1 from public.storytellers
    where profile_id = new.storyteller_id and event_year = new.event_year and runs_program
  ) then
    raise exception 'Vypravěč hry nemá v ročníku % roli vypravěče doprovodného programu.', new.event_year;
  end if;
  return new;
end;
$$;

-- Přibyly sloupce výsledku — funkce se musí založit znovu i s právy.
drop function if exists public.program_games(int);
create function public.program_games(p_event_year int)
returns table (
  id uuid, type text, title text, description text, block_id int,
  capacity int, taken int, storyteller_name text,
  starts_at timestamptz, ends_at timestamptz
)
language sql
security definer set search_path = public
stable
as $$
  select a.id, a.type, a.title, a.description, a.block_id, a.capacity,
    (select count(*)::int from public.activity_signups s where s.activity_id = a.id),
    coalesce(nullif(btrim(p.nickname), ''), nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '')),
    a.starts_at, a.ends_at
  from public.activities a
  left join public.profiles p on p.id = a.storyteller_id
  where a.event_year = p_event_year and a.published
  order by a.starts_at nulls last, a.title;
$$;

revoke execute on function public.program_games(int) from public, anon;
grant execute on function public.program_games(int) to authenticated;

drop function if exists public.my_storyteller_games(int);
create function public.my_storyteller_games(p_event_year int)
returns table (
  id uuid, type text, title text, description text, block_id int,
  capacity int, players text[],
  starts_at timestamptz, ends_at timestamptz, published boolean
)
language sql
security definer set search_path = public
stable
as $$
  select a.id, a.type, a.title, a.description, a.block_id, a.capacity,
    coalesce((
      select array_agg(nullif(btrim(p.nickname), '') order by lower(p.nickname) nulls last, s.created_at)
      from public.activity_signups s
      join public.profiles p on p.id = s.profile_id
      where s.activity_id = a.id
    ), '{}'),
    a.starts_at, a.ends_at, a.published
  from public.activities a
  where a.event_year = p_event_year and a.storyteller_id = auth.uid()
  order by a.starts_at nulls last, a.title;
$$;

revoke execute on function public.my_storyteller_games(int) from public, anon;
grant execute on function public.my_storyteller_games(int) to authenticated;

create or replace function public.organizer_accounts(p_event_year int)
returns table (
  profile_id uuid,
  account_created_at timestamptz,
  email_confirmed boolean,
  first_name text,
  last_name text,
  nickname text,
  email text,
  phone text,
  is_organizer boolean,
  runs_tournament boolean,
  runs_program boolean,
  blocks jsonb,
  games jsonb,
  registration_id uuid,
  registered_at timestamptz,
  category text,
  experience text,
  team_name text,
  is_captain boolean,
  interested_in_food boolean,
  interested_in_sleepover boolean,
  note text,
  payment_status text,
  payment_updated_at timestamptz,
  payment_updated_by text
)
language plpgsql
security definer set search_path = public
stable
as $$
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;

  return query
  select
    p.id, p.created_at, (u.email_confirmed_at is not null),
    p.first_name, p.last_name, nullif(btrim(p.nickname), ''), u.email::text, p.phone,
    exists (select 1 from public.organizers o where o.profile_id = p.id),
    coalesce(s.runs_tournament, false), coalesce(s.runs_program, false),
    coalesce((
      select jsonb_agg(jsonb_build_object('block', b.block, 'team_name', tm.name) order by b.ord)
      from public.storyteller_trios tr
      cross join lateral (values
        ('friday', tr.friday_id, 1), ('saturday', tr.saturday_id, 2), ('sunday', tr.sunday_id, 3)
      ) as b(block, storyteller_id, ord)
      left join public.teams tm on tm.id = tr.team_id
      where tr.event_year = p_event_year and b.storyteller_id = p.id
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', a.title, 'type', a.type,
        'starts_at', a.starts_at, 'ends_at', a.ends_at, 'published', a.published
      ) order by a.starts_at nulls last, a.title)
      from public.activities a
      where a.event_year = p_event_year and a.storyteller_id = p.id
    ), '[]'::jsonb),
    r.id, r.created_at, r.category, r.experience, t.name, coalesce(t.created_by = p.id, false),
    r.interested_in_food, r.interested_in_sleepover, r.note,
    r.payment_status, r.payment_updated_at,
    nullif(btrim(concat_ws(' ', pb.first_name, pb.last_name)), '')
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.storytellers s on s.profile_id = p.id and s.event_year = p_event_year
  left join public.tournament_registrations r on r.profile_id = p.id and r.event_year = p_event_year
  left join public.teams t on t.id = r.team_id
  left join public.profiles pb on pb.id = r.payment_updated_by
  order by p.created_at;
end;
$$;

-- ── Hry doprovodného programu (/administrace#program) ──

-- Otisk stavu hry — stejně jako storyteller_trio_version: změna hry, která
-- se od načtení změnila, se odmítne.
create or replace function public.activity_version(p_game public.activities)
returns text
language sql
stable
set search_path = public
as $$
  select md5(jsonb_build_array(
    p_game.type, p_game.title, p_game.description, p_game.capacity, p_game.storyteller_id,
    extract(epoch from p_game.starts_at), extract(epoch from p_game.ends_at), p_game.published
  )::text);
$$;

revoke execute on function public.activity_version(public.activities) from public, anon, authenticated;

-- Všechny hry ročníku včetně nezveřejněných. Jména vypravěčů web bere
-- z organizer_accounts.
create or replace function public.organizer_games(p_event_year int)
returns table (
  id uuid,
  type text,
  title text,
  description text,
  capacity int,
  taken int,
  storyteller_id uuid,
  starts_at timestamptz,
  ends_at timestamptz,
  published boolean,
  version text
)
language plpgsql
security definer set search_path = public
stable
as $$
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;

  return query
  select a.id, a.type, a.title, a.description, a.capacity,
    (select count(*)::int from public.activity_signups s where s.activity_id = a.id),
    a.storyteller_id, a.starts_at, a.ends_at, a.published, public.activity_version(a)
  from public.activities a
  where a.event_year = p_event_year
  order by a.starts_at nulls last, a.title, a.created_at;
end;
$$;

revoke execute on function public.organizer_games(int) from public, anon;
grant execute on function public.organizer_games(int) to authenticated;

-- Zamkne hru a ověří, že je ve stavu, který organizátor viděl. Zámek drží
-- i nová přihlášení (check_activity_capacity zamyká totéž). Jen pro funkce
-- níže, přes API nevolatelná.
create or replace function public.lock_activity(p_game_id uuid, p_version text)
returns public.activities
language plpgsql
security definer set search_path = public
as $$
declare
  v_game public.activities;
begin
  select * into v_game from public.activities where id = p_game_id for update;
  if not found or public.activity_version(v_game) is distinct from p_version then
    raise exception 'Hra se mezitím změnila. Zkontrolujte její aktuální stav a zkuste to znovu.';
  end if;
  return v_game;
end;
$$;

revoke execute on function public.lock_activity(uuid, text) from public, anon, authenticated;

-- Nová hra (p_game_id null) nebo úprava. hint = pole formuláře, ke kterému
-- chyba patří (js/pages/administrace.js, GAME_FIELDS).
create or replace function public.organizer_save_game(
  p_event_year int,
  p_game_id uuid,
  p_version text,
  p_type text,
  p_title text,
  p_description text,
  p_capacity int,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_storyteller_id uuid,
  p_published boolean
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_old public.activities;
  v_taken int := 0;
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;
  if p_type is null or p_type not in ('rpg', 'larp') then
    raise exception 'Vyberte typ hry.' using hint = 'type';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 100 then
    raise exception 'Zadejte název hry, nejvýš 100 znaků.' using hint = 'title';
  end if;
  if char_length(p_description) > 2000 then
    raise exception 'Popis může mít nejvýš 2000 znaků.' using hint = 'description';
  end if;
  if p_capacity is null or p_capacity not between 1 and 100 then
    raise exception 'Kapacita musí být od 1 do 100.' using hint = 'capacity';
  end if;
  if (p_starts_at is null) <> (p_ends_at is null) then
    raise exception 'Zadejte začátek i konec, nebo termín nechte prázdný.' using hint = 'time';
  end if;
  if p_ends_at <= p_starts_at then
    raise exception 'Konec musí být po začátku.' using hint = 'time';
  end if;

  -- Nejdřív profil, až pak hra — stejné pořadí jako
  -- organizer_set_storyteller_role, jinak by se mohly zablokovat navzájem.
  perform 1 from public.profiles where id = p_storyteller_id for share;

  if p_game_id is not null then
    v_old := public.lock_activity(p_game_id, p_version);
    if v_old.event_year is distinct from p_event_year then
      raise exception 'Hra je z jiného ročníku.';
    end if;
    select count(*) into v_taken from public.activity_signups where activity_id = p_game_id;
  end if;

  if p_capacity < v_taken then
    raise exception 'Na hru už je přihlášeno %, kapacita nemůže být nižší.', v_taken using hint = 'capacity';
  end if;
  if p_published is not true and v_taken > 0 then
    raise exception 'Hru s přihlášenými hráči nejde skrýt.';
  end if;
  if p_storyteller_id is distinct from v_old.storyteller_id and p_storyteller_id is not null and not exists (
    select 1 from public.storytellers
    where profile_id = p_storyteller_id and event_year = p_event_year and runs_program
  ) then
    raise exception 'Vybraný vypravěč nemá roli „Vede doprovodný program“.' using hint = 'storyteller';
  end if;

  if p_game_id is null then
    insert into public.activities
      (event_year, type, title, description, capacity, starts_at, ends_at, storyteller_id, published)
    values
      (p_event_year, p_type, btrim(p_title), nullif(btrim(p_description), ''), p_capacity,
       p_starts_at, p_ends_at, p_storyteller_id, p_published is true);
  else
    update public.activities
    set type = p_type, title = btrim(p_title), description = nullif(btrim(p_description), ''),
        capacity = p_capacity, starts_at = p_starts_at, ends_at = p_ends_at,
        storyteller_id = p_storyteller_id, published = p_published is true
    where id = p_game_id;
  end if;
end;
$$;

revoke execute on function public.organizer_save_game(int, uuid, text, text, text, text, int, timestamptz, timestamptz, uuid, boolean) from public, anon;
grant execute on function public.organizer_save_game(int, uuid, text, text, text, text, int, timestamptz, timestamptz, uuid, boolean) to authenticated;

-- Smaže hru, na kterou není nikdo přihlášený.
create or replace function public.organizer_delete_game(p_game_id uuid, p_version text)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;
  perform public.lock_activity(p_game_id, p_version);
  if exists (select 1 from public.activity_signups where activity_id = p_game_id) then
    raise exception 'Hru s přihlášenými hráči nejde smazat.';
  end if;
  delete from public.activities where id = p_game_id;
end;
$$;

revoke execute on function public.organizer_delete_game(uuid, text) from public, anon;
grant execute on function public.organizer_delete_game(uuid, text) to authenticated;

commit;
