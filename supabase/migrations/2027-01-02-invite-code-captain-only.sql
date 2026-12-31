-- Migrace 2027-01-02: kód týmu vidí jen kapitán.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už tyto změny obsahuje.)
--
-- Dřív si kód týmu (teams.invite_code) přečetl přes API každý člen týmu;
-- web ho zobrazoval jen kapitánovi, ale člen ho mohl dál rozdávat bez
-- vědomí kapitána. Teď ho vydává jen funkce my_team_invite_code(), a to
-- jen kapitánovi; sloupec invite_code už přes API číst nejde.
--
-- POŘADÍ: nejdřív nahrát novou verzi webu (profil kód načítá přes
-- my_team_invite_code a funkci si vytvoří tahle migrace — do jejího
-- spuštění kapitán uvidí „nepodařilo se načíst“), pak hned spustit
-- migraci. Stará verze webu by po migraci profil nenačetla vůbec.

create or replace function public.my_team_invite_code(p_event_year int)
returns text
language sql
security definer set search_path = public
stable
as $$
  select invite_code from public.teams
  where created_by = auth.uid() and event_year = p_event_year;
$$;

revoke execute on function public.my_team_invite_code(int) from public, anon;
grant execute on function public.my_team_invite_code(int) to authenticated;

-- Čtení teams jen po sloupcích, bez invite_code.
revoke select on public.teams from authenticated;
grant select (id, name, created_by, event_year, created_at) on public.teams to authenticated;
