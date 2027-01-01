-- Migrace 2027-01-11: administrace — sestavování trojic vypravěčů.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už změny obsahuje.)
--
-- Vyžaduje 2027-01-10. Přidává správu trojic na webu (/administrace#trojice)
-- a týmům nově nabízí jen úplné trojice. Stávající data nemění, už vybrané
-- trojice týmům zůstanou. Spustit před nahráním webu (bez ní záložka Trojice
-- jen ohlásí chybu), opakované spuštění nevadí.

begin;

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
    if v_id is null then
      continue;
    end if;
    -- Zámek profilu: souběžné odebrání role (organizer_set_storyteller_role
    -- zamyká totéž) — v trojici nesmí zůstat někdo, kdo roli právě ztrácí.
    perform 1 from public.profiles where id = v_id for share;
    if not exists (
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

-- Trojice pro záložku Tým: volné a ta, kterou má můj tým (mine). Volné jen
-- úplné — rozpracované (s prázdným blokem) vidí jen organizátoři. Vlastní
-- trojice se ukáže, i když z ní vypravěč mezitím vypadl. Obsazené cizími
-- týmy se nevracejí (ani který tým je má). Vypravěči jen jménem pro hráče
-- (storyteller_display_name).
create or replace function public.team_storyteller_trios(p_event_year int)
returns table (id uuid, friday text, saturday text, sunday text, mine boolean)
language sql
security definer set search_path = public
stable
as $$
  select t.id,
    public.storyteller_display_name(t.friday_id),
    public.storyteller_display_name(t.saturday_id),
    public.storyteller_display_name(t.sunday_id),
    t.team_id is not null
  from public.storyteller_trios t
  where t.event_year = p_event_year
    and (
      t.team_id = public.my_team_id(p_event_year)
      or (t.team_id is null and t.friday_id is not null and t.saturday_id is not null and t.sunday_id is not null)
    )
  order by t.team_id is null, t.created_at;
$$;

-- Kapitán vybere (nebo změní) trojici svého týmu, jen úplnou. Předchozí se
-- uvolní. Když ji mezitím zabral jiný tým nebo z ní organizátor někoho
-- odebral, skončí chybou (dva kapitáni naráz: update s podmínkou team_id
-- is null projde jen jednomu).
create or replace function public.choose_storyteller_trio(p_trio_id uuid, p_event_year int)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_team_id uuid;
begin
  v_team_id := public.my_team_id(p_event_year);

  if v_team_id is null or not exists (
    select 1 from public.teams where id = v_team_id and created_by = auth.uid()
  ) then
    raise exception 'Trojici vypravěčů může vybrat jen kapitán týmu.';
  end if;

  if exists (select 1 from public.storyteller_trios where id = p_trio_id and team_id = v_team_id) then
    return; -- už ji má
  end if;

  update public.storyteller_trios set team_id = null where team_id = v_team_id;

  update public.storyteller_trios set team_id = v_team_id
  where id = p_trio_id and event_year = p_event_year and team_id is null
    and friday_id is not null and saturday_id is not null and sunday_id is not null;
  if not found then
    raise exception 'Tato trojice už není k dispozici. Vyberte prosím jinou.';
  end if;
end;
$$;

-- ── Trojice vypravěčů (/administrace#trojice) ──

-- Otisk stavu trojice (kdo v ní je a který tým ji má). Web ho dostane se
-- seznamem a posílá zpět při změně: když se mezitím změnila (jiný
-- organizátor, výběr kapitánem), změna se odmítne a nic se nepřepíše.
create or replace function public.storyteller_trio_version(p_trio public.storyteller_trios)
returns text
language sql
immutable
set search_path = public
as $$
  select md5(concat_ws('|',
    coalesce(p_trio.friday_id::text, '-'), coalesce(p_trio.saturday_id::text, '-'),
    coalesce(p_trio.sunday_id::text, '-'), coalesce(p_trio.team_id::text, '-')));
$$;

revoke execute on function public.storyteller_trio_version(public.storyteller_trios) from public, anon, authenticated;

-- Všechny trojice ročníku. Jména vypravěčů web bere z organizer_accounts.
create or replace function public.organizer_trios(p_event_year int)
returns table (
  id uuid,
  friday_id uuid,
  saturday_id uuid,
  sunday_id uuid,
  team_id uuid,
  team_name text,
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
  select t.id, t.friday_id, t.saturday_id, t.sunday_id, t.team_id, tm.name,
    public.storyteller_trio_version(t)
  from public.storyteller_trios t
  left join public.teams tm on tm.id = t.team_id
  where t.event_year = p_event_year
  order by t.created_at, t.id;
end;
$$;

revoke execute on function public.organizer_trios(int) from public, anon;
grant execute on function public.organizer_trios(int) to authenticated;

-- Zamkne trojici a ověří, že je ve stavu, který organizátor viděl. Jen pro
-- funkce níže, přes API nevolatelná.
create or replace function public.lock_storyteller_trio(p_trio_id uuid, p_version text)
returns public.storyteller_trios
language plpgsql
security definer set search_path = public
as $$
declare
  v_trio public.storyteller_trios;
begin
  select * into v_trio from public.storyteller_trios where id = p_trio_id for update;
  if not found or public.storyteller_trio_version(v_trio) is distinct from p_version then
    raise exception 'Trojice se mezitím změnila. Zkontrolujte její aktuální stav a zkuste to znovu.';
  end if;
  return v_trio;
end;
$$;

revoke execute on function public.lock_storyteller_trio(uuid, text) from public, anon, authenticated;

-- Nová trojice (p_trio_id null) nebo úprava. Prázdný blok = vypravěč zatím
-- neurčený. Tým, který trojici má, se úpravou nemění.
create or replace function public.organizer_save_trio(
  p_event_year int,
  p_trio_id uuid,
  p_version text,
  p_friday_id uuid,
  p_saturday_id uuid,
  p_sunday_id uuid
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_old public.storyteller_trios;
  v_block record;
  v_name text;
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;
  if coalesce(p_friday_id, p_saturday_id, p_sunday_id) is null then
    raise exception 'Vyberte aspoň jednoho vypravěče.';
  end if;
  if p_friday_id = p_saturday_id or p_friday_id = p_sunday_id or p_saturday_id = p_sunday_id then
    raise exception 'V každém bloku musí být jiný vypravěč.';
  end if;

  -- Nejdřív profily (podle id), až pak trojice — stejné pořadí jako
  -- organizer_set_storyteller_role, jinak by se mohly zablokovat navzájem.
  perform 1 from public.profiles
  where id in (p_friday_id, p_saturday_id, p_sunday_id)
  order by id
  for share;

  if p_trio_id is not null then
    v_old := public.lock_storyteller_trio(p_trio_id, p_version);
    if v_old.event_year is distinct from p_event_year then
      raise exception 'Trojice je z jiného ročníku.';
    end if;
  end if;

  for v_block in
    select * from (values
      ('pátek', p_friday_id, v_old.friday_id),
      ('sobota', p_saturday_id, v_old.saturday_id),
      ('neděle', p_sunday_id, v_old.sunday_id)
    ) as b(label, new_id, old_id)
    where b.new_id is not null and b.new_id is distinct from b.old_id
  loop
    select btrim(concat_ws(' ', first_name, last_name)) into v_name
    from public.profiles where id = v_block.new_id;
    if not found then
      raise exception 'Účet vypravěče nenalezen, možná byl mezitím smazán.';
    end if;
    if not exists (
      select 1 from public.storytellers
      where profile_id = v_block.new_id and event_year = p_event_year and runs_tournament
    ) then
      raise exception '% nemá roli „Vede turnaj“.', v_name;
    end if;
    if exists (
      select 1 from public.storyteller_trios t
      where t.event_year = p_event_year and t.id is distinct from p_trio_id
        and v_block.new_id = case v_block.label
          when 'pátek' then t.friday_id when 'sobota' then t.saturday_id else t.sunday_id end
    ) then
      raise exception '% už v tomto bloku (%) vede jinou trojici.', v_name, v_block.label;
    end if;
  end loop;

  begin
    if p_trio_id is null then
      insert into public.storyteller_trios (event_year, friday_id, saturday_id, sunday_id)
      values (p_event_year, p_friday_id, p_saturday_id, p_sunday_id);
    else
      update public.storyteller_trios
      set friday_id = p_friday_id, saturday_id = p_saturday_id, sunday_id = p_sunday_id
      where id = p_trio_id;
    end if;
  exception when unique_violation then
    -- Dva organizátoři naráz: kontrola výše druhou změnu ještě neviděla.
    raise exception 'Některý z vypravěčů mezitím dostal ve stejném bloku jinou trojici. Zkontrolujte výběr.';
  end;
end;
$$;

revoke execute on function public.organizer_save_trio(int, uuid, text, uuid, uuid, uuid) from public, anon;
grant execute on function public.organizer_save_trio(int, uuid, text, uuid, uuid, uuid) to authenticated;

-- Odebere trojici týmu, vypravěči v ní zůstanou.
create or replace function public.organizer_release_trio(p_trio_id uuid, p_version text)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;
  perform public.lock_storyteller_trio(p_trio_id, p_version);
  update public.storyteller_trios set team_id = null where id = p_trio_id;
end;
$$;

revoke execute on function public.organizer_release_trio(uuid, text) from public, anon;
grant execute on function public.organizer_release_trio(uuid, text) to authenticated;

-- Smaže trojici bez týmu (obsazenou je potřeba nejdřív uvolnit).
create or replace function public.organizer_delete_trio(p_trio_id uuid, p_version text)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_trio public.storyteller_trios;
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;
  v_trio := public.lock_storyteller_trio(p_trio_id, p_version);
  if v_trio.team_id is not null then
    raise exception 'Trojici má vybranou tým. Nejdřív ji uvolněte.';
  end if;
  delete from public.storyteller_trios where id = p_trio_id;
end;
$$;

revoke execute on function public.organizer_delete_trio(uuid, text) from public, anon;
grant execute on function public.organizer_delete_trio(uuid, text) to authenticated;

commit;
