-- Migrace 2027-01-05: role vypravěčů (vede turnaj / doprovodný program /
-- obojí) a záložka Vypravěč v profilu.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už tyto změny obsahuje.)
--
-- Roli přiděluje jen organizátor (SQL Editor, příkazy níže v sekci
-- VYPRAVĚČI). Vypravěč turnaje nesmí hrát turnaj — databáze mu nedovolí
-- založit tým ani se k němu připojit.
--
-- POŘADÍ: spustit migraci PŘED nahráním nového webu (nový profil volá
-- my_storyteller_roles — bez ní by záložka Vypravěč jen zůstala skrytá,
-- profil se načte i tak). Starému webu migrace nevadí.

-- Vypravěči (role k běžnému účtu, pro daný ročník): vede turnaj, doprovodný
-- program, nebo obojí. Stejně jako organizers bez RLS politik — roli
-- přiděluje jen organizátor v Supabase Dashboardu (viz sekce VYPRAVĚČI).
create table if not exists public.storytellers (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  event_year int not null,
  runs_tournament boolean not null default false,
  runs_program boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (profile_id, event_year),
  check (runs_tournament or runs_program)
);

alter table public.storytellers enable row level security;
-- Pro jistotu: projekt může nové tabulky automaticky zpřístupňovat přes API.
revoke all on public.storytellers from anon, authenticated;

-- ─────────────────────────────────────────────
-- VYPRAVĚČI
-- ─────────────────────────────────────────────
--
-- Přidělení role (účet už musí být zaregistrovaný) — SQL Editor:
--   insert into public.storytellers (profile_id, event_year, runs_tournament, runs_program)
--   select id, 2027, true, false from auth.users where email = 'nekdo@example.cz'
--   on conflict (profile_id, event_year) do update
--     set runs_tournament = excluded.runs_tournament, runs_program = excluded.runs_program;
-- (true/false: vede turnaj, vede doprovodný program)
-- Odebrání:
--   delete from public.storytellers
--   where event_year = 2027
--     and profile_id = (select id from auth.users where email = 'nekdo@example.cz');

-- Role přihlášeného uživatele (záložka Vypravěč v profilu). Bez řádku =
-- není vypravěč.
create or replace function public.my_storyteller_roles(p_event_year int)
returns table (runs_tournament boolean, runs_program boolean)
language sql
security definer set search_path = public
stable
as $$
  select s.runs_tournament, s.runs_program
  from public.storytellers s
  where s.profile_id = auth.uid() and s.event_year = p_event_year;
$$;

revoke execute on function public.my_storyteller_roles(int) from public, anon;
grant execute on function public.my_storyteller_roles(int) to authenticated;

-- Vypravěč turnaje nesmí hrát turnaj: nesmí založit tým ani se k němu
-- připojit (obě cesty vedou přes přihlášku, proto trigger na ní). Kdo už
-- v týmu je a roli dostane dodatečně, v něm zůstane (uložení přihlášky se
-- stejným týmem projde) — vyřeší to organizátor.
create or replace function public.guard_storyteller_team()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_current_team uuid;
begin
  if new.team_id is null or not exists (
    select 1 from public.storytellers
    where profile_id = new.profile_id and event_year = new.event_year and runs_tournament
  ) then
    return new;
  end if;
  -- Tým, ve kterém už je. U INSERT taky: complete_tournament_registration
  -- ukládá přes insert … on conflict do update a BEFORE INSERT trigger
  -- běží dřív, než se konflikt pozná — jinak by neprošlo ani uložení
  -- přihlášky se stejným týmem.
  if tg_op = 'UPDATE' then
    v_current_team := old.team_id;
  else
    select team_id into v_current_team from public.tournament_registrations
    where profile_id = new.profile_id and event_year = new.event_year;
  end if;
  if new.team_id is distinct from v_current_team then
    raise exception 'Jako vypravěč turnaje nemůžete hrát v týmu.' using hint = 'storyteller';
  end if;
  return new;
end;
$$;

drop trigger if exists before_registration_storyteller_team on public.tournament_registrations;
create trigger before_registration_storyteller_team
  before insert or update of team_id on public.tournament_registrations
  for each row execute procedure public.guard_storyteller_team();

