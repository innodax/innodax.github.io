-- Migrace 2027-01-10: administrace — uživatelé a role vypravěčů.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už změny obsahuje.)
--
-- Přidává seznam účtů a přidělování rolí vypravěče na webu
-- (/administrace#uzivatele). Nově nejde dát roli „vede turnaj“ hráči, který
-- je v týmu. Stávající data nemění. Spustit před nahráním webu (bez ní
-- záložka Uživatelé jen ohlásí chybu), opakované spuštění nevadí.

begin;

-- Vypravěč turnaje nesmí hrát turnaj: nesmí založit tým ani se k němu
-- připojit (obě cesty vedou přes přihlášku, proto trigger na ní). Opačný
-- směr — role pro hráče v týmu — hlídá guard_storyteller_role níže.
-- Kdo má obojí ze starších dat, uloží přihlášku se stejným týmem dál.
create or replace function public.guard_storyteller_team()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_current_team uuid;
begin
  if new.team_id is null then
    return new;
  end if;
  -- Zámek profilu: souběžné přidělení role (guard_storyteller_role zamyká
  -- totéž) počká, nebo tady uvidíme už uloženou roli.
  perform 1 from public.profiles where id = new.profile_id for share;
  if not exists (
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

-- Roli „vede turnaj“ nejde přidělit hráči, který je v týmu — nejdřív musí
-- tým opustit. Platí pro web i Dashboard. Kdo roli už má, toho se
-- kontrola netýká (změna druhé role musí projít).
create or replace function public.guard_storyteller_role()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_team_name text;
begin
  if not new.runs_tournament then
    return new;
  end if;
  -- Zámek profilu: souběžné připojení k týmu (guard_storyteller_team).
  perform 1 from public.profiles where id = new.profile_id for update;
  if exists (
    select 1 from public.storytellers
    where profile_id = new.profile_id and event_year = new.event_year and runs_tournament
  ) then
    return new;
  end if;
  select t.name into v_team_name
  from public.tournament_registrations r
  join public.teams t on t.id = r.team_id
  where r.profile_id = new.profile_id and r.event_year = new.event_year;
  if found then
    raise exception 'Hraje turnaj v týmu „%“. Vypravěčem turnaje se může stát, až tým opustí.', v_team_name;
  end if;
  return new;
end;
$$;

drop trigger if exists before_storyteller_role on public.storytellers;
create trigger before_storyteller_role
  before insert or update on public.storytellers
  for each row execute procedure public.guard_storyteller_role();

-- Všechny účty pro záložku Uživatelé a detail uživatele: kontakt, role,
-- přihláška na ročník (null = nemá) a co jako vypravěč vede.
-- blocks: [{"block": "friday", "team_name": …}], games: [{"title", "type"}].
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
      select jsonb_agg(jsonb_build_object('title', a.title, 'type', a.type) order by a.block_id, a.title)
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

revoke execute on function public.organizer_accounts(int) from public, anon;
grant execute on function public.organizer_accounts(int) to authenticated;

-- Přidělení/odebrání jedné role vypravěče (p_role: 'tournament' = vede
-- turnaj, 'program' = vede doprovodný program). Hráče v týmu odmítne
-- guard_storyteller_role. Odebrání role tomu, kdo něco vede, projde jen
-- s p_release = true (organizátor to na webu potvrdil): zároveň ho odebere
-- z trojic / her, místo zůstane neurčené.
create or replace function public.organizer_set_storyteller_role(
  p_profile_id uuid,
  p_event_year int,
  p_role text,
  p_enabled boolean,
  p_release boolean default false
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_tournament boolean;
  v_program boolean;
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;
  if p_role is null or p_role not in ('tournament', 'program') or p_enabled is null then
    raise exception 'Neplatná role.';
  end if;

  -- Zámek profilu: dva organizátoři měnící role naráz se seřadí za sebe.
  perform 1 from public.profiles where id = p_profile_id for update;
  if not found then
    raise exception 'Účet nenalezen, možná byl mezitím smazán.';
  end if;

  select runs_tournament, runs_program into v_tournament, v_program
  from public.storytellers
  where profile_id = p_profile_id and event_year = p_event_year;
  v_tournament := coalesce(v_tournament, false);
  v_program := coalesce(v_program, false);

  if p_role = 'tournament' then
    v_tournament := p_enabled;
  else
    v_program := p_enabled;
  end if;

  if not p_enabled then
    if p_release is not true and (
      (p_role = 'tournament' and exists (
        select 1 from public.storyteller_trios
        where event_year = p_event_year and p_profile_id in (friday_id, saturday_id, sunday_id)
      ))
      or (p_role = 'program' and exists (
        select 1 from public.activities
        where event_year = p_event_year and storyteller_id = p_profile_id
      ))
    ) then
      raise exception 'Vypravěč mezitím dostal trojici nebo hru. Obnovte data a zkuste to znovu.';
    end if;
    if p_role = 'tournament' then
      update public.storyteller_trios
      set friday_id = nullif(friday_id, p_profile_id),
          saturday_id = nullif(saturday_id, p_profile_id),
          sunday_id = nullif(sunday_id, p_profile_id)
      where event_year = p_event_year and p_profile_id in (friday_id, saturday_id, sunday_id);
    else
      update public.activities set storyteller_id = null
      where event_year = p_event_year and storyteller_id = p_profile_id;
    end if;
  end if;

  if not v_tournament and not v_program then
    delete from public.storytellers where profile_id = p_profile_id and event_year = p_event_year;
  else
    insert into public.storytellers (profile_id, event_year, runs_tournament, runs_program)
    values (p_profile_id, p_event_year, v_tournament, v_program)
    on conflict (profile_id, event_year) do update
      set runs_tournament = excluded.runs_tournament, runs_program = excluded.runs_program;
  end if;
end;
$$;

revoke execute on function public.organizer_set_storyteller_role(uuid, int, text, boolean, boolean) from public, anon;
grant execute on function public.organizer_set_storyteller_role(uuid, int, text, boolean, boolean) to authenticated;

commit;
