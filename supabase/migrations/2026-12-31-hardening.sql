-- Migrace 2026-12-31: zpevnění databáze po code review.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už tyto změny obsahuje — nový projekt stačí založit
-- z něj, tahle migrace je pro projekt založený ze starší verze.)
--
-- 1) Jméno a příjmení: neprázdné, nejvýš 100 znaků.
-- 2) lookup_team_id_by_code už nejde volat přímo přes API.
-- 3) Chyby u týmu posílají v hint pole formuláře (team_name, invite_code).

-- 1) Selže, pokud už v tabulce je jméno prázdné nebo delší než 100 znaků —
--    takový záznam je potřeba nejdřív opravit.
alter table public.profiles
  add constraint profiles_first_name_check check (char_length(btrim(first_name)) between 1 and 100),
  add constraint profiles_last_name_check check (char_length(btrim(last_name)) between 1 and 100);

-- 2)
revoke execute on function public.lookup_team_id_by_code(text, int) from authenticated;

-- 3)
create or replace function public.complete_tournament_registration(
  p_team_mode text,
  p_team_name text,
  p_invite_code text,
  p_category text,
  p_experience text,
  p_interested_in_food boolean,
  p_interested_in_sleepover boolean,
  p_note text,
  p_event_year int
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_team_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Nejste přihlášeni.';
  end if;

  -- Tým mají jen účastníci celého víkendu (stejně jako ve formulářích).
  if p_category is distinct from 'weekend' and p_team_mode in ('zalozit', 'pripojit') then
    raise exception 'Tým lze mít jen při účasti na celém turnajovém víkendu.';
  end if;

  if p_team_mode = 'zalozit' then
    if coalesce(btrim(p_team_name), '') = '' then
      raise exception 'Zadejte název týmu.' using hint = 'team_name';
    end if;
    insert into public.teams (name, created_by, event_year)
    values (btrim(p_team_name), auth.uid(), p_event_year)
    returning id into v_team_id;
  elsif p_team_mode = 'pripojit' then
    v_team_id := public.lookup_team_id_by_code(p_invite_code, p_event_year);
    if v_team_id is null then
      raise exception 'Neplatný kód skupiny.' using hint = 'invite_code';
    end if;
    -- Limit velikosti týmu. Zámek řádku týmu (FOR UPDATE) řeší souběh:
    -- dva lidé připojující se naráz na poslední místo se seřadí za sebe
    -- a druhý už uvidí plný tým. Sám sebe nepočítáme (opakované uložení
    -- přihlášky člena, který v týmu už je).
    perform 1 from public.teams where id = v_team_id for update;
    if (
      select count(*) from public.tournament_registrations
      where team_id = v_team_id and profile_id <> auth.uid()
    ) >= public.max_team_size() then
      raise exception 'Tým je už plný (maximálně % hráčů).', public.max_team_size()
        using hint = 'invite_code';
    end if;
  elsif p_team_mode = 'ponechat' then
    -- Tým se dohledá sama funkce ze stávající přihlášky, ne z parametru
    -- poslaného klientem — jinak by kdokoliv, kdo zná/uhodne cizí team_id,
    -- mohl přes 'ponechat' obejít kontrolu invite_code v 'pripojit' větvi.
    if p_category = 'weekend' then
      select team_id into v_team_id
      from public.tournament_registrations
      where profile_id = auth.uid() and event_year = p_event_year;
    end if;
  elsif p_team_mode = 'sam' then
    v_team_id := null;
  else
    raise exception 'Neplatná volba týmu.';
  end if;

  insert into public.tournament_registrations
    (profile_id, event_year, team_id, category, experience, interested_in_food, interested_in_sleepover, note)
  values
    (auth.uid(), p_event_year, v_team_id, p_category, nullif(p_experience, ''), p_interested_in_food, p_interested_in_sleepover, nullif(p_note, ''))
  on conflict (profile_id, event_year) do update set
    team_id = excluded.team_id,
    category = excluded.category,
    experience = excluded.experience,
    interested_in_food = excluded.interested_in_food,
    interested_in_sleepover = excluded.interested_in_sleepover,
    note = excluded.note;
end;
$$;
