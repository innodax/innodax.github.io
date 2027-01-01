-- Migrace 2027-01-09: souběh předání kapitánství a odchodu z týmu.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už opravu obsahuje.)
--
-- Chyba: když kapitán předával kapitánství hráči, který ve stejné chvíli
-- odcházel z týmu, prošlo obojí — kapitánem se stal někdo mimo tým a tým
-- pak nikdo nespravoval. Obě funkce teď nejdřív zamknou řádek týmu.
-- Pořadí vůči webu nevadí, opakované spuštění taky ne.

create or replace function public.transfer_team_captain(p_new_captain uuid, p_event_year int)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_team_id uuid;
begin
  v_team_id := public.my_team_id(p_event_year);

  -- Zámek týmu: souběžný odchod člena (guard_captain_leaving zamyká
  -- totéž) počká, a uvidí už nového kapitána — jinak by šlo předat
  -- kapitánství hráči, který právě odchází.
  perform 1 from public.teams where id = v_team_id for update;

  if v_team_id is null or not exists (
    select 1 from public.teams where id = v_team_id and created_by = auth.uid()
  ) then
    raise exception 'Kapitánství může předat jen kapitán týmu.';
  end if;

  if p_new_captain = auth.uid() then
    raise exception 'Kapitánem už jste.';
  end if;

  if not exists (
    select 1 from public.tournament_registrations
    where profile_id = p_new_captain and event_year = p_event_year and team_id = v_team_id
  ) then
    raise exception 'Nový kapitán musí být členem vašeho týmu.';
  end if;

  update public.teams set created_by = p_new_captain where id = v_team_id;
end;
$$;

create or replace function public.guard_captain_leaving()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if old.team_id is null then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.team_id is not distinct from old.team_id then
    return new;
  end if;

  -- Zámek týmu (stejně jako transfer_team_captain a připojení): souběžné
  -- předání kapitánství nebo odchod posledních členů se seřadí za sebe
  -- a kontrola níže vidí jejich výsledek.
  perform 1 from public.teams where id = old.team_id for update;

  if exists (select 1 from public.teams where id = old.team_id and created_by = old.profile_id)
     and exists (
       select 1 from public.tournament_registrations
       where team_id = old.team_id and profile_id <> old.profile_id
     ) then
    raise exception 'Jste kapitán týmu. Než tým opustíte, předejte kapitánství jinému členovi.';
  end if;

  return coalesce(new, old);
end;
$$;
