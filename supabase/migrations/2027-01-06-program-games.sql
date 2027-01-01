-- Migrace 2027-01-06: hry doprovodného programu — vypravěč a anotace.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už tyto změny obsahuje.)
--
-- Vyžaduje migraci 2027-01-05 (role vypravěčů).
-- POŘADÍ: spustit PŘED nahráním nového webu (nový profil volá
-- program_games a my_storyteller_games — bez nich se hry jen nezobrazí,
-- profil se načte i tak). Starému webu migrace nevadí.
-- Přihlašování na hry zatím otevřené není.

alter table public.activities add column if not exists description text;
alter table public.activities add column if not exists
  storyteller_id uuid references public.profiles(id) on delete set null;

-- Bez storyteller_id (ID účtu vypravěče): jméno vypravěče dává jen
-- program_games().
revoke select on public.activities from anon, authenticated;
grant select (id, event_year, type, title, block_id, capacity, description, created_at)
  on public.activities to anon, authenticated;

-- ─────────────────────────────────────────────
-- HRY DOPROVODNÉHO PROGRAMU
-- ─────────────────────────────────────────────
--
-- Hry zadává a upravuje jen organizátor (SQL Editor / Table Editor),
-- přes web je nikdo měnit nemůže. Přidání hry:
--   insert into public.activities (event_year, type, title, description, block_id, capacity, storyteller_id)
--   select 2027, 'rpg', 'Název hry', 'Anotace…', 1, 6, id
--   from auth.users where email = 'vypravec@example.cz';
-- (type: 'rpg' nebo 'larp'; block_id: zatím libovolné číslo, řadí se
-- podle něj; vypravěč musí mít roli „vede doprovodný program“ v daném
-- ročníku — bez vypravěče: storyteller_id vynechat)
-- Změna vypravěče:
--   update public.activities set storyteller_id =
--     (select id from auth.users where email = 'jiny@example.cz')
--   where title = 'Název hry' and event_year = 2027;

-- Vypravěč hry musí mít v jejím ročníku roli vypravěče programu.
-- (Když organizátor roli později odebere, hra vypravěče nechá — je na něm,
-- aby ho u her vyměnil.)
create or replace function public.guard_activity_storyteller()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if new.storyteller_id is not null and not exists (
    select 1 from public.storytellers
    where profile_id = new.storyteller_id and event_year = new.event_year and runs_program
  ) then
    raise exception 'Vypravěč hry nemá v ročníku % roli vypravěče doprovodného programu.', new.event_year;
  end if;
  return new;
end;
$$;

drop trigger if exists before_activity_storyteller on public.activities;
create trigger before_activity_storyteller
  before insert or update of storyteller_id, event_year on public.activities
  for each row execute procedure public.guard_activity_storyteller();

-- Hry ročníku pro záložku Program: vypravěč jen přezdívkou (kdo ji nemá,
-- jménem a příjmením — jako soupiska týmu), obsazenost jen počtem.
create or replace function public.program_games(p_event_year int)
returns table (
  id uuid, type text, title text, description text, block_id int,
  capacity int, taken int, storyteller_name text
)
language sql
security definer set search_path = public
stable
as $$
  select a.id, a.type, a.title, a.description, a.block_id, a.capacity,
    (select count(*)::int from public.activity_signups s where s.activity_id = a.id),
    coalesce(nullif(btrim(p.nickname), ''), nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''))
  from public.activities a
  left join public.profiles p on p.id = a.storyteller_id
  where a.event_year = p_event_year
  order by a.block_id, a.title;
$$;

revoke execute on function public.program_games(int) from public, anon;
grant execute on function public.program_games(int) to authenticated;

-- Hry, které přihlášený uživatel vede (záložka Vypravěč), s přihlášenými
-- hráči — JEN přezdívky (null = hráč bez přezdívky), žádné jiné údaje.
create or replace function public.my_storyteller_games(p_event_year int)
returns table (
  id uuid, type text, title text, description text, block_id int,
  capacity int, players text[]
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
    ), '{}')
  from public.activities a
  where a.event_year = p_event_year and a.storyteller_id = auth.uid()
  order by a.block_id, a.title;
$$;

revoke execute on function public.my_storyteller_games(int) from public, anon;
grant execute on function public.my_storyteller_games(int) to authenticated;

