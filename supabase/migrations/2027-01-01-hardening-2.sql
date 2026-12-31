-- Migrace 2027-01-01: druhé kolo zpevnění databáze po code review.
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už tyto změny obsahuje.)
--
-- 1) Ročník posílaný z prohlížeče se ověřuje proti current_event_year()
--    (šlo poslat jiný rok a obejít pravidlo kapitána při mazání účtu).
-- 2) Po odebrání člena se kódu týmu vygeneruje nový (odebraný se nevrátí).
-- 3) Kódy týmů z bezpečného generátoru, 10 znaků; zadaný kód se porovnává
--    bez ohledu na velikost písmen a mezery okolo. Stávající kódy platí dál.
-- 4) Přihlašování na aktivity je zavřené až do fáze 4.
-- 5) U platby se ukládá, kdo a kdy ji naposledy změnil.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create or replace function public.new_invite_code()
returns text
language plpgsql
volatile
set search_path = public, extensions
as $$
declare
  alphabet constant text := '0123456789abcdefghjkmnpqrstvwxyz';
  bytes bytea := extensions.gen_random_bytes(10);
  code text := '';
begin
  for i in 0..9 loop
    code := code || substr(alphabet, get_byte(bytes, i) % 32 + 1, 1);
  end loop;
  return code;
end;
$$;

revoke execute on function public.new_invite_code() from public, anon, authenticated;

alter table public.teams alter column invite_code set default public.new_invite_code();

create or replace function public.current_event_year()
returns int
language sql
immutable
as $$ select 2027 $$;

create or replace function public.lookup_team_id_by_code(p_code text, p_event_year int)
returns uuid
language sql
security definer set search_path = public
stable
as $$
  select id from public.teams
  where invite_code = lower(btrim(p_code)) and event_year = p_event_year
  limit 1;
$$;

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

  if p_event_year is distinct from public.current_event_year() then
    raise exception 'Přihlašování na tento ročník není otevřené.';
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

create or replace function public.remove_team_member(p_profile_id uuid, p_event_year int)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_team_id uuid;
begin
  if p_profile_id = auth.uid() then
    raise exception 'Kapitán se nemůže odebrat sám sebe.';
  end if;

  v_team_id := public.my_team_id(p_event_year);

  if v_team_id is null or not exists (
    select 1 from public.teams where id = v_team_id and created_by = auth.uid()
  ) then
    raise exception 'Jen kapitán týmu může odebírat členy.';
  end if;

  update public.tournament_registrations
  set team_id = null
  where profile_id = p_profile_id and event_year = p_event_year and team_id = v_team_id;

  if not found then
    raise exception 'Hráč není členem vašeho týmu.';
  end if;

  -- Odebraný hráč starý kód zná — nový kód zabrání, aby se hned vrátil.
  update public.teams set invite_code = public.new_invite_code() where id = v_team_id;
end;
$$;

create or replace function public.delete_my_account(p_event_year int)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Nejste přihlášeni.';
  end if;

  -- Bez téhle kontroly by kapitán poslal jiný ročník a obešel podmínku níže.
  if p_event_year is distinct from public.current_event_year() then
    raise exception 'Neplatný ročník.';
  end if;

  if exists (
    select 1 from public.teams t
    where t.created_by = auth.uid() and t.event_year = p_event_year
      and exists (
        select 1 from public.tournament_registrations r
        where r.team_id = t.id and r.profile_id <> auth.uid()
      )
  ) then
    raise exception 'Jste kapitán týmu. Než účet smažete, předejte kapitánství jinému členovi.';
  end if;

  delete from public.teams where created_by = auth.uid();
  delete from auth.users where id = auth.uid();
end;
$$;

alter table public.tournament_registrations
  add column payment_updated_at timestamptz,
  add column payment_updated_by uuid references public.profiles(id) on delete set null;

create or replace function public.organizer_set_payment_status(p_registration_id uuid, p_status text)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;

  update public.tournament_registrations
  set payment_status = p_status,
      payment_updated_at = now(),
      payment_updated_by = auth.uid()
  where id = p_registration_id;

  if not found then
    raise exception 'Přihláška nenalezena.';
  end if;
end;
$$;

revoke insert, delete on public.activity_signups from authenticated;
