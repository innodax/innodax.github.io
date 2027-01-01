-- Migrace 2027-01-04: název týmu musí být v rámci ročníku jedinečný.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už tuto změnu obsahuje.)
--
-- Dosud šlo tým založit nebo přejmenovat na název, který už má jiný tým.
-- Porovnává se bez ohledu na velká/malá písmena a mezery na okrajích
-- („Draci“ = „ draci “), diakritika se rozlišuje („Dráci“ ≠ „Draci“).
--
-- POŘADÍ: nezáleží. Starý web po migraci ukáže stejnou hlášku (jen v boxu
-- nahoře místo u pole).
--
-- Pokud už dnes existují dva týmy se stejným názvem, migrace skončí chybou
-- se seznamem — jeden z nich přejmenujte (Table Editor → teams) a spusťte
-- ji znovu.

do $$
declare
  v_dupes text;
begin
  select string_agg(format('„%s“ (ročník %s, %s týmy)', d.name, d.event_year, d.n), '; ')
  into v_dupes
  from (
    select min(name) as name, event_year, count(*) as n
    from public.teams
    group by event_year, lower(btrim(name))
    having count(*) > 1
  ) d;
  if v_dupes is not null then
    raise exception 'Stejné názvy týmů už existují: %. Jeden z nich přejmenujte a migraci spusťte znovu.', v_dupes;
  end if;
end $$;

-- Název týmu je v rámci ročníku jedinečný (bez ohledu na velká/malá písmena
-- a mezery na okrajích). Trigger vrátí srozumitelnou hlášku (hint team_name
-- → web ji ukáže u pole s názvem) při založení i přejmenování; SECURITY
-- DEFINER, protože RLS uživateli cizí týmy nezobrazí. Unikátní index je
-- pojistka pro souběh (dva lidé zakládají stejný název ve stejné chvíli).
create or replace function public.guard_unique_team_name()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if exists (
    select 1 from public.teams
    where event_year = new.event_year
      and lower(btrim(name)) = lower(btrim(new.name))
      and id <> new.id
  ) then
    raise exception 'Tým s tímto názvem už existuje. Zvolte jiný název.' using hint = 'team_name';
  end if;
  return new;
end;
$$;

drop trigger if exists before_team_name_change on public.teams;
create trigger before_team_name_change
  before insert or update of name on public.teams
  for each row execute procedure public.guard_unique_team_name();

create unique index if not exists teams_name_per_year_key on public.teams (event_year, lower(btrim(name)));

