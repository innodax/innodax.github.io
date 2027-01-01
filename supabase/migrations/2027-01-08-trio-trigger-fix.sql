-- Migrace 2027-01-08: oprava triggeru trojic vypravěčů.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql i 2027-01-07 už opravu obsahují; tuhle stačí pustit
-- tam, kde už běží 2027-01-07.)
--
-- Chyba: když organizátor odebral vypravěči roli, trigger při KAŽDÉ změně
-- trojice znovu kontroloval všechny tři vypravěče. Kapitán pak nezměnil
-- trojici, poslední člen neodešel z týmu a ostatní vypravěči z trojice
-- nesmazali účet. Nově se při UPDATE kontroluje jen to, co se mění.
-- Pořadí vůči webu nevadí, opakované spuštění taky ne.

-- Vypravěči v trojici musí mít roli vypravěče turnaje, tým musí být ze
-- stejného ročníku. Při UPDATE se kontroluje jen to, co se mění (při změně
-- ročníku všechno): když organizátor roli později odebere, trojice
-- vypravěče nechá — je na něm, aby ho vyměnil — a nesmí to zablokovat
-- ostatní změny trojice (výběr týmem, uvolnění při zrušení týmu, smazání
-- účtu jiného vypravěče přes on delete set null).
create or replace function public.guard_storyteller_trio()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_all boolean := tg_op = 'INSERT' or new.event_year is distinct from old.event_year;
  v_id uuid;
begin
  foreach v_id in array array[
    case when v_all or new.friday_id is distinct from old.friday_id then new.friday_id end,
    case when v_all or new.saturday_id is distinct from old.saturday_id then new.saturday_id end,
    case when v_all or new.sunday_id is distinct from old.sunday_id then new.sunday_id end
  ] loop
    if v_id is not null and not exists (
      select 1 from public.storytellers
      where profile_id = v_id and event_year = new.event_year and runs_tournament
    ) then
      raise exception 'Vypravěč v trojici nemá v ročníku % roli vypravěče turnaje.', new.event_year;
    end if;
  end loop;
  if new.team_id is not null
     and (v_all or new.team_id is distinct from old.team_id)
     and not exists (
       select 1 from public.teams where id = new.team_id and event_year = new.event_year
     ) then
    raise exception 'Tým je z jiného ročníku než trojice.';
  end if;
  return new;
end;
$$;
