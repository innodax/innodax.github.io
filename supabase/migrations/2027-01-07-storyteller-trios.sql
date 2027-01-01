-- Migrace 2027-01-07: trojice vypravěčů turnaje (pátek, sobota, neděle).
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run.
-- (supabase/schema.sql už tyto změny obsahuje.)
--
-- Vyžaduje migraci 2027-01-05 (role vypravěčů).
-- Trojice sestavuje organizátor (příkazy níže), tým si jednu vybere
-- (jen kapitán, v záložce Tým). Vypravěč vidí v záložce Vypravěč své
-- bloky s názvem týmu a přezdívkami hráčů.
-- POŘADÍ: spustit PŘED nahráním nového webu (bez migrace se trojice jen
-- nezobrazí, profil se načte i tak). Starému webu migrace nevadí.

-- Trojice vypravěčů turnaje: pátek, sobota, neděle. Sestavuje je jen
-- organizátor (Dashboard, viz sekce TROJICE VYPRAVĚČŮ), tým si jednu volnou
-- vybere (kapitán, choose_storyteller_trio). Prázdný blok (null) = vypravěč
-- zatím neurčený. Bez RLS politik — přes API jen funkce níže.
create table if not exists public.storyteller_trios (
  id uuid primary key default gen_random_uuid(),
  event_year int not null,
  friday_id uuid references public.profiles(id) on delete set null,
  saturday_id uuid references public.profiles(id) on delete set null,
  sunday_id uuid references public.profiles(id) on delete set null,
  -- Tým, který si trojici vybral. Jeden tým = nejvýš jedna trojice;
  -- zrušením týmu se trojice uvolní.
  team_id uuid unique references public.teams(id) on delete set null,
  created_at timestamptz not null default now(),
  -- Vypravěč vede v každém bloku nejvýš jeden tým.
  unique (event_year, friday_id),
  unique (event_year, saturday_id),
  unique (event_year, sunday_id),
  -- Tým má v každém bloku jiného vypravěče.
  check (friday_id <> saturday_id and friday_id <> sunday_id and saturday_id <> sunday_id)
);

alter table public.storyteller_trios enable row level security;
-- Pro jistotu: projekt může nové tabulky automaticky zpřístupňovat přes API.
revoke all on public.storyteller_trios from anon, authenticated;

-- ─────────────────────────────────────────────
-- TROJICE VYPRAVĚČŮ (TURNAJ)
-- ─────────────────────────────────────────────
--
-- Trojice sestavuje jen organizátor (SQL Editor / Table Editor). Vypravěči
-- musí mít v ročníku roli „vede turnaj“. Přidání trojice:
--   insert into public.storyteller_trios (event_year, friday_id, saturday_id, sunday_id)
--   select 2027,
--     (select id from auth.users where email = 'patek@example.cz'),
--     (select id from auth.users where email = 'sobota@example.cz'),
--     (select id from auth.users where email = 'nedele@example.cz');
-- (blok bez vypravěče: místo výběru napsat null)
-- Výměna vypravěče (např. za náhradníka) — tým změnu uvidí v profilu:
--   update public.storyteller_trios set saturday_id =
--     (select id from auth.users where email = 'nahradnik@example.cz')
--   where id = '…id trojice…';
-- Přehled trojic se jmény:
--   select t.id, f.email pátek, s.email sobota, n.email neděle, tm.name tým
--   from public.storyteller_trios t
--   left join auth.users f on f.id = t.friday_id
--   left join auth.users s on s.id = t.saturday_id
--   left join auth.users n on n.id = t.sunday_id
--   left join public.teams tm on tm.id = t.team_id
--   where t.event_year = 2027;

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

drop trigger if exists before_storyteller_trio on public.storyteller_trios;
create trigger before_storyteller_trio
  before insert or update on public.storyteller_trios
  for each row execute procedure public.guard_storyteller_trio();

-- Jméno vypravěče pro hráče: přezdívka, kdo ji nemá, jméno a příjmení
-- (jako soupiska týmu). Jen pro funkce níže, přes API nevolatelná.
create or replace function public.storyteller_display_name(p_profile_id uuid)
returns text
language sql
security definer set search_path = public
stable
as $$
  select coalesce(nullif(btrim(nickname), ''), nullif(btrim(concat_ws(' ', first_name, last_name)), ''))
  from public.profiles where id = p_profile_id;
$$;

revoke execute on function public.storyteller_display_name(uuid) from public, anon, authenticated;

-- Trojice pro záložku Tým: volné a ta, kterou má můj tým (mine). Obsazené
-- cizími týmy se nevracejí (ani který tým je má). Vypravěči jen jménem
-- pro hráče (storyteller_display_name).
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
    and (t.team_id is null or t.team_id = public.my_team_id(p_event_year))
  order by t.team_id is null, t.created_at;
$$;

revoke execute on function public.team_storyteller_trios(int) from public, anon;
grant execute on function public.team_storyteller_trios(int) to authenticated;

-- Kapitán vybere (nebo změní) trojici svého týmu. Předchozí se uvolní.
-- Když ji mezitím zabral jiný tým, skončí chybou (dva kapitáni naráz:
-- update s podmínkou team_id is null projde jen jednomu).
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
  where id = p_trio_id and event_year = p_event_year and team_id is null;
  if not found then
    raise exception 'Tuto trojici si mezitím vybral jiný tým. Vyberte prosím jinou.';
  end if;
end;
$$;

revoke execute on function public.choose_storyteller_trio(uuid, int) from public, anon;
grant execute on function public.choose_storyteller_trio(uuid, int) to authenticated;

-- Rozpis pro záložku Vypravěč: bloky, ve kterých přihlášený vypravěč
-- vede, s týmem (null = trojici si zatím žádný tým nevybral). O hráčích
-- JEN přezdívky (null = hráč bez přezdívky) a název týmu.
create or replace function public.my_storyteller_blocks(p_event_year int)
returns table (block text, team_name text, players text[])
language sql
security definer set search_path = public
stable
as $$
  select b.block, tm.name,
    case when tm.id is null then '{}'::text[] else coalesce((
      select array_agg(nullif(btrim(p.nickname), '') order by lower(p.nickname) nulls last)
      from public.tournament_registrations r
      join public.profiles p on p.id = r.profile_id
      where r.team_id = tm.id
    ), '{}') end
  from public.storyteller_trios t
  cross join lateral (values
    ('friday', t.friday_id, 1), ('saturday', t.saturday_id, 2), ('sunday', t.sunday_id, 3)
  ) as b(block, storyteller_id, ord)
  left join public.teams tm on tm.id = t.team_id
  where t.event_year = p_event_year and b.storyteller_id = auth.uid()
  order by b.ord;
$$;

revoke execute on function public.my_storyteller_blocks(int) from public, anon;
grant execute on function public.my_storyteller_blocks(int) to authenticated;

