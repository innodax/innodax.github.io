-- Fokus Roll — databázové schéma pro Supabase (Postgres)
-- Spustit v Supabase Dashboard → SQL Editor → New query → vložit celé → Run
--
-- Obsahuje:
--   1) profily uživatelů (napojené na Supabase Auth)
--   2) týmy (skupiny) pro turnajovou registraci, max. 5 hráčů, včetně
--      správy týmu (přejmenování, odebrání člena, předání kapitánství;
--      kapitán nesmí odejít z týmu, dokud kapitánství nepředá)
--   3) turnajové registrace, smazání vlastního účtu (GDPR)
--   4) organizátoři a jejich přehled/správa přihlášek (viz sekce ORGANIZÁTOŘI)
--   5) aktivity doprovodného programu + přihlášky s hlídáním kapacity
--      (tabulky pro fázi 4, vytvořené rovnou kvůli budoucí rozšiřitelnosti;
--      frontend na ně zatím nesahá)
--
-- Nejdřív se vytvoří všechny tabulky, teprve pak funkce a RLS politiky —
-- některé politiky/funkce odkazují napříč tabulkami (např. teams → tournament_registrations),
-- takže musí existovat všechny tabulky předem.

-- Bezpečný generátor náhodných bajtů (gen_random_bytes). V Supabase už
-- je nainstalovaný ve schématu extensions, příkaz pak nic nedělá.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Kód týmu pro připojení: 10 znaků z 32 (číslice a písmena bez i, l, o, u,
-- ať se nepletou), tj. 50 náhodných bitů z kryptograficky bezpečného
-- generátoru — kód nejde uhodnout ani odvodit. 256 je dělitelné 32, takže
-- všechny znaky mají stejnou pravděpodobnost. Musí existovat před tabulkou
-- teams (je to její default).
create function public.new_invite_code()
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

-- Volají ji jen SECURITY DEFINER funkce (založení týmu, odebrání člena).
revoke execute on function public.new_invite_code() from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- TABULKY
-- ─────────────────────────────────────────────

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  -- Jméno i příjmení: neprázdné a rozumně dlouhé (bez limitu by šlo uložit
  -- třeba megabajt textu přes registraci nebo úpravu profilu).
  first_name text not null check (char_length(btrim(first_name)) between 1 and 100),
  last_name text not null check (char_length(btrim(last_name)) between 1 and 100),
  -- Jen ČR/SK předvolba (+420/+421) + přesně 9 číslic, viz registrace.html.
  -- E-mail samotný (auth.users.email) validuje už Supabase Auth při signUp,
  -- proto tu obdobný check není potřeba.
  phone text not null check (phone ~ '^\+(420|421)[0-9]{9}$'),
  -- Přezdívka (nepovinná) — vidí ji spoluhráči v soupisce týmu.
  nickname text check (nickname is null or char_length(btrim(nickname)) between 1 and 40),
  -- Datum souhlasu se zpracováním osobních údajů. Nemá default — musí ho
  -- explicitně nastavit handle_new_user() na základě metadat z signUp(),
  -- jinak založení účtu selže (viz níže). Odškrtnutý checkbox na frontendu
  -- sám o sobě nic negarantuje, kdyby někdo zavolal signUp() API mimo
  -- registrace.html přímo.
  consent_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  invite_code text not null unique default public.new_invite_code(),
  -- Aktuální kapitán týmu. Na začátku zakladatel, kapitánství se ale dá
  -- předat (transfer_team_captain), takže to nemusí být ten, kdo tým založil.
  created_by uuid not null references public.profiles(id) on delete cascade,
  event_year int not null,
  created_at timestamptz not null default now()
);

create table public.tournament_registrations (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  event_year int not null,
  team_id uuid references public.teams(id) on delete set null,
  category text not null check (category in ('weekend', 'saturday')),
  experience text check (experience in ('beginner', 'intermediate', 'expert')),
  -- Strava: účastník ji chce (+ 300 Kč na místě), organizátoři podle toho
  -- objednávají. Přespání: předběžný, nezávazný zájem.
  interested_in_food boolean not null default false,
  interested_in_sleepover boolean not null default false,
  note text check (char_length(note) <= 2000),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid')),
  -- Kdo a kdy naposledy změnil stav platby (organizer_set_payment_status) —
  -- pro dohledání při sporu „já jsem platil“.
  payment_updated_at timestamptz,
  payment_updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (profile_id, event_year)
);

-- Účty s přístupem k přehledu přihlášek (administrace.html). Záměrně bez
-- RLS politik: přes API do tabulky nikdo nečte ani nezapisuje, spravuje
-- se jen v Supabase Dashboardu (SQL Editor / Table Editor), viz níže.
create table public.organizers (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Vypravěči (role k běžnému účtu, pro daný ročník): vede turnaj, doprovodný
-- program, nebo obojí. Stejně jako organizers bez RLS politik — roli
-- přiděluje jen organizátor v administraci (viz sekce VYPRAVĚČI).
create table public.storytellers (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  event_year int not null,
  runs_tournament boolean not null default false,
  runs_program boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (profile_id, event_year),
  check (runs_tournament or runs_program)
);

-- Trojice vypravěčů turnaje: pátek, sobota, neděle. Sestavuje je jen
-- organizátor (administrace, viz sekce TROJICE VYPRAVĚČŮ), tým si jednu volnou
-- vybere (kapitán, choose_storyteller_trio). Prázdný blok (null) = vypravěč
-- zatím neurčený. Bez RLS politik — přes API jen funkce níže.
create table public.storyteller_trios (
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

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  event_year int not null,
  type text not null check (type in ('larp', 'rpg')),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  -- Nepoužívá se (dřív pořadí her), termín je ve starts_at/ends_at.
  block_id int not null default 0,
  capacity int not null check (capacity between 1 and 100),
  description text check (char_length(description) <= 2000),
  -- Vypravěč hry (role „vede doprovodný program“, hlídá trigger níže).
  storyteller_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  -- Termín: buď začátek i konec, nebo nic („čas upřesníme“).
  starts_at timestamptz,
  ends_at timestamptz,
  -- Nezveřejněnou hru vidí jen organizátoři a její vypravěč.
  published boolean not null default false,
  constraint activities_times_check check (
    (starts_at is null and ends_at is null)
    or (starts_at is not null and ends_at is not null and ends_at > starts_at)
  )
);

create table public.activity_signups (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  activity_id uuid not null references public.activities(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (profile_id, activity_id)
);

alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.tournament_registrations enable row level security;
alter table public.organizers enable row level security;
alter table public.storytellers enable row level security;
-- Pro jistotu: projekt může nové tabulky automaticky zpřístupňovat přes API.
revoke all on public.storytellers from anon, authenticated;
alter table public.storyteller_trios enable row level security;
revoke all on public.storyteller_trios from anon, authenticated;
alter table public.activities enable row level security;
alter table public.activity_signups enable row level security;

-- ─────────────────────────────────────────────
-- FUNKCE
-- ─────────────────────────────────────────────

-- Automatické založení profilu při registraci (signup) uživatele.
-- Očekává metadata: first_name, last_name, phone, consent ('true'/'false').
-- Bez consent='true' se profil nezaloží a signUp() vrátí chybu — souhlas
-- se tak vynucuje i při volání signUp() API mimo registrace.html, ne jen
-- přes required atribut na checkboxu ve formuláři.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if new.raw_user_meta_data->>'consent' is distinct from 'true' then
    raise exception 'Je nutné souhlasit se zpracováním osobních údajů.';
  end if;

  insert into public.profiles (id, first_name, last_name, phone, consent_at)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'first_name', ''),
    coalesce(new.raw_user_meta_data->>'last_name', ''),
    new.raw_user_meta_data->>'phone',
    now()
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Název týmu je v rámci ročníku jedinečný (bez ohledu na velká/malá písmena
-- a mezery na okrajích). Trigger vrátí srozumitelnou hlášku (hint team_name
-- → web ji ukáže u pole s názvem) při založení i přejmenování; SECURITY
-- DEFINER, protože RLS uživateli cizí týmy nezobrazí. Unikátní index je
-- pojistka pro souběh (dva lidé zakládají stejný název ve stejné chvíli).
create function public.guard_unique_team_name()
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

create trigger before_team_name_change
  before insert or update of name on public.teams
  for each row execute procedure public.guard_unique_team_name();

create unique index teams_name_per_year_key on public.teams (event_year, lower(btrim(name)));

-- Maximální počet hráčů v týmu (včetně kapitána). Na jednom místě, ať se
-- limit mění jen tady.
create function public.max_team_size()
returns int
language sql
immutable
as $$ select 5 $$;

-- Ročník, na který se právě přihlašuje. Musí odpovídat EVENT_YEAR
-- v js/supabase-config.js — při novém ročníku změnit obojí. Funkce pro
-- uživatele ročník od prohlížeče jen ověřují proti téhle hodnotě (jinak by
-- šlo poslat třeba 1999 a obejít kontroly, které se počítají po ročnících).
create function public.current_event_year()
returns int
language sql
immutable
as $$ select 2027 $$;

-- Vyhledání týmu podle pozvánkového kódu musí obejít "jen svůj tým" politiku
-- na teams (jinak by nikdo neznámý tým nikdy nenašel), ale nesmí dovolit
-- hromadné čtení celé tabulky, takže vrací jen id, ne invite_code ostatních týmů.
create function public.lookup_team_id_by_code(p_code text, p_event_year int)
returns uuid
language sql
security definer set search_path = public
stable
as $$
  select id from public.teams
  where invite_code = lower(btrim(p_code)) and event_year = p_event_year
  limit 1;
$$;

-- Volá ji jen complete_tournament_registration() (SECURITY DEFINER, běží
-- s právy vlastníka), přímo přes API ji nikdo volat nepotřebuje.
revoke execute on function public.lookup_team_id_by_code(text, int) from public, anon, authenticated;

-- Chyby, které patří k jednomu poli formuláře, posílají v `hint` jeho název
-- (team_name, invite_code) — frontend podle něj ukáže hlášku u pole
-- (js/auth.js: dbErrorField).
--
-- Vyřizuje celou turnajovou přihlášku (volitelné založení/připojení k týmu
-- + zápis do tournament_registrations) jako jednu atomickou operaci. Dřív
-- to byly dva oddělené příkazy volané z JS — když druhý selhal, zůstal po
-- prvním osiřelý tým. Funkce běží v jedné transakci: pokud cokoliv uvnitř
-- vyhodí výjimku, PostgreSQL vrátí zpět i už provedený insert do teams.
create function public.complete_tournament_registration(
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
      raise exception 'Neplatný kód týmu.' using hint = 'invite_code';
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

revoke execute on function public.complete_tournament_registration(text, text, text, text, text, boolean, boolean, text, int) from public, anon;
grant execute on function public.complete_tournament_registration(text, text, text, text, text, boolean, boolean, text, int) to authenticated;

-- ID týmů (napříč ročníky), ve kterých je přihlášený uživatel zapsaný.
-- Používá se jen v RLS politice na teams, aby člen viděl svůj tým (i ten
-- z minulých ročníků) — politika se tak nemusí odkazovat sama na sebe
-- (SECURITY DEFINER obchází RLS uvnitř funkce a řeší to bezpečně).
create function public.my_team_ids()
returns setof uuid
language sql
security definer set search_path = public
stable
as $$
  select team_id from public.tournament_registrations
  where profile_id = auth.uid() and team_id is not null;
$$;

revoke execute on function public.my_team_ids() from public, anon;
grant execute on function public.my_team_ids() to authenticated;

-- Tým přihlášeného uživatele v daném ročníku (nebo null).
create function public.my_team_id(p_event_year int)
returns uuid
language sql
security definer set search_path = public
stable
as $$
  select team_id from public.tournament_registrations
  where profile_id = auth.uid() and event_year = p_event_year;
$$;

revoke execute on function public.my_team_id(int) from public, anon;
grant execute on function public.my_team_id(int) to authenticated;

-- Soupiska vlastního týmu pro profil.html. Spoluhráči o sobě vidí JEN
-- jméno, přezdívku, kategorii a kdo je kapitán — ne telefon, poznámku, stav platby
-- apod. Proto to nejde přes RLS politiky na profiles/tournament_registrations:
-- ty omezují jen řádky, ne sloupce, a spoluhráč by si přímým dotazem
-- přes API přečetl celý řádek.
create function public.my_team_members(p_event_year int)
returns table (
  profile_id uuid,
  first_name text,
  last_name text,
  nickname text,
  category text,
  is_captain boolean
)
language sql
security definer set search_path = public
stable
as $$
  select p.id, p.first_name, p.last_name, p.nickname, r.category, (t.created_by = p.id)
  from public.tournament_registrations r
  join public.profiles p on p.id = r.profile_id
  join public.teams t on t.id = r.team_id
  where r.team_id = public.my_team_id(p_event_year)
  order by (t.created_by = p.id) desc, p.last_name, p.first_name;
$$;

revoke execute on function public.my_team_members(int) from public, anon;
grant execute on function public.my_team_members(int) to authenticated;

-- Kód týmu jen pro kapitána (profil.html). Sloupec teams.invite_code
-- přes API číst nejde (viz grant select níže) — jinak by si ho přečetl
-- každý člen a mohl ho rozdávat bez vědomí kapitána.
create function public.my_team_invite_code(p_event_year int)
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

-- Odebrání člena z týmu smí provést jen kapitán, a nemůže takhle odebrat
-- sám sebe. Řešeno jako RPC, ne přes obecnou UPDATE politiku na
-- tournament_registrations — jinak by kapitán mohl přepisovat i cizí
-- kategorii/poznámku, ne jen členství v týmu.
create function public.remove_team_member(p_profile_id uuid, p_event_year int)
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

revoke execute on function public.remove_team_member(uuid, int) from public, anon;
grant execute on function public.remove_team_member(uuid, int) to authenticated;

-- Předání kapitánství jinému členovi téhož týmu. Kapitán nemůže tým
-- opustit, dokud v něm někdo zůstává (viz guard_captain_leaving), takže
-- tohle je cesta, jak odejít.
create function public.transfer_team_captain(p_new_captain uuid, p_event_year int)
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

revoke execute on function public.transfer_team_captain(uuid, int) from public, anon;
grant execute on function public.transfer_team_captain(uuid, int) to authenticated;

-- Kapitán nesmí opustit tým, ve kterém ještě jsou další členové — ať už
-- přepnutím na „bez týmu“, připojením k jinému týmu, změnou kategorie na
-- sobotu, zrušením přihlášky nebo smazáním účtu. Hlídá se triggerem přímo
-- na tabulce, takže to platí pro všechny cesty (RPC, přímý DELETE přes API,
-- kaskádu z profiles), ne jen pro tlačítka ve frontendu.
create function public.guard_captain_leaving()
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

create trigger before_registration_team_leave
  before update of team_id or delete on public.tournament_registrations
  for each row execute procedure public.guard_captain_leaving();

-- Tým, ve kterém už nikdo nezůstal (odešel poslední člen = kapitán), se
-- smaže, ať nezůstávají prázdné týmy s platným kódem pozvánky.
create function public.delete_empty_team()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if old.team_id is not null
     and (tg_op = 'DELETE' or new.team_id is distinct from old.team_id)
     and not exists (select 1 from public.tournament_registrations where team_id = old.team_id) then
    delete from public.teams where id = old.team_id;
  end if;
  return null;
end;
$$;

create trigger after_registration_team_leave
  after update of team_id or delete on public.tournament_registrations
  for each row execute procedure public.delete_empty_team();

-- Ověření současného hesla (změna hesla a smazání účtu v profilu). Nepovedené
-- pokusy se počítají: po 5 špatných heslech za 15 minut se další odmítají.
create table public.password_check_failures (
  profile_id uuid not null references auth.users(id) on delete cascade,
  failed_at timestamptz not null default now()
);
create index password_check_failures_profile_idx
  on public.password_check_failures (profile_id, failed_at);
-- Jen pro funkce níže (security definer) — přes API ani číst, ani zapisovat.
alter table public.password_check_failures enable row level security;
revoke all on public.password_check_failures from public, anon, authenticated;

-- Vnitřní kontrola hesla. Při špatném hesle NEvyhazuje výjimku, ale vrací
-- false — výjimka by vrátila zpět i zápis nepovedeného pokusu.
create function public.check_my_password(p_password text)
returns boolean
language plpgsql
security definer set search_path = public, extensions
as $$
declare
  v_hash text;
  v_ok boolean;
begin
  if auth.uid() is null then
    raise exception 'Nejste přihlášeni.';
  end if;

  if (
    select count(*) from public.password_check_failures
    where profile_id = auth.uid() and failed_at > now() - interval '15 minutes'
  ) >= 5 then
    raise exception 'Příliš mnoho nepovedených pokusů. Zkuste to prosím znovu za 15 minut.'
      using hint = 'current_password';
  end if;

  select encrypted_password into v_hash from auth.users where id = auth.uid();
  v_ok := coalesce(v_hash, '') <> '' and coalesce(p_password, '') <> ''
    and v_hash = extensions.crypt(p_password, v_hash);

  if v_ok then
    delete from public.password_check_failures where profile_id = auth.uid();
  else
    insert into public.password_check_failures (profile_id) values (auth.uid());
    delete from public.password_check_failures
    where profile_id = auth.uid() and failed_at < now() - interval '1 day';
  end if;
  return v_ok;
end;
$$;

revoke execute on function public.check_my_password(text) from public, anon, authenticated;

-- Pro web: ověření hesla před změnou hesla.
create function public.verify_my_password(p_password text)
returns boolean
language sql
security definer set search_path = public
as $$
  select public.check_my_password(p_password);
$$;

revoke execute on function public.verify_my_password(text) from public, anon;
grant execute on function public.verify_my_password(text) to authenticated;

-- Smazání vlastního účtu (právo na výmaz podle GDPR). Smaže auth.users,
-- odkud se kaskádou smaže profil, přihlášky i přihlášky na aktivity.
-- Kapitán týmu s dalšími členy v aktuálním ročníku musí nejdřív předat
-- kapitánství. Týmy z minulých ročníků, které uživatel vede, se smažou
-- předem explicitně (jejich členům se jen vynuluje team_id) — jinak by
-- záleželo na pořadí kaskád a guard_captain_leaving by smazání zablokoval.
-- Smazání účtu s heslem. Vrací false při špatném hesle (nic se nesmaže),
-- true po smazání. Kapitána týmu s dalšími členy odmítne výjimkou.
create function public.delete_my_account(p_event_year int, p_password text)
returns boolean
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

  if not public.check_my_password(p_password) then
    return false;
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
  return true;
end;
$$;

revoke execute on function public.delete_my_account(int, text) from public, anon;
grant execute on function public.delete_my_account(int, text) to authenticated;

-- Hlídání kapacity doprovodného programu: při pokusu o přihlášku zamkne
-- řádek aktivity (FOR UPDATE), spočítá aktuální obsazenost a odmítne, pokud
-- je plno. Zámek řeší souběh dvou lidí klikajících ve stejný okamžik.
create function public.check_activity_capacity()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  taken int;
  max_capacity int;
  is_published boolean;
begin
  select capacity, published into max_capacity, is_published
  from public.activities
  where id = new.activity_id
  for update;

  if is_published is not true then
    raise exception 'Na tuto hru se zatím nejde přihlásit.';
  end if;

  select count(*) into taken
  from public.activity_signups
  where activity_id = new.activity_id;

  if taken >= max_capacity then
    raise exception 'Aktivita je již plně obsazená';
  end if;

  return new;
end;
$$;

create trigger before_activity_signup
  before insert on public.activity_signups
  for each row execute procedure public.check_activity_capacity();

-- ─────────────────────────────────────────────
-- VYPRAVĚČI
-- ─────────────────────────────────────────────
--
-- Role přiděluje organizátor na webu: /administrace#uzivatele → detail
-- uživatele (organizer_set_storyteller_role). Ručně, kdyby web nešel
-- (účet už musí být zaregistrovaný) — SQL Editor:
--   insert into public.storytellers (profile_id, event_year, runs_tournament, runs_program)
--   select id, 2027, true, false from auth.users where email = 'nekdo@example.cz'
--   on conflict (profile_id, event_year) do update
--     set runs_tournament = excluded.runs_tournament, runs_program = excluded.runs_program;
-- (true/false: vede turnaj, vede doprovodný program)
-- Odebrání (ručně NEuvolní trojice a hry, web ano):
--   delete from public.storytellers
--   where event_year = 2027
--     and profile_id = (select id from auth.users where email = 'nekdo@example.cz');

-- Role přihlášeného uživatele (záložka Vypravěč v profilu). Bez řádku =
-- není vypravěč.
create function public.my_storyteller_roles(p_event_year int)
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
-- připojit (obě cesty vedou přes přihlášku, proto trigger na ní). Opačný
-- směr — role pro hráče v týmu — hlídá guard_storyteller_role níže.
-- Kdo má obojí ze starších dat, uloží přihlášku se stejným týmem dál.
create function public.guard_storyteller_team()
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

create trigger before_registration_storyteller_team
  before insert or update of team_id on public.tournament_registrations
  for each row execute procedure public.guard_storyteller_team();

-- Roli „vede turnaj“ nejde přidělit hráči, který je v týmu — nejdřív musí
-- tým opustit. Platí pro web i Dashboard. Kdo roli už má, toho se
-- kontrola netýká (změna druhé role musí projít).
create function public.guard_storyteller_role()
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

create trigger before_storyteller_role
  before insert or update on public.storytellers
  for each row execute procedure public.guard_storyteller_role();

-- ─────────────────────────────────────────────
-- TROJICE VYPRAVĚČŮ (TURNAJ)
-- ─────────────────────────────────────────────
--
-- Trojice sestavuje jen organizátor na webu: /administrace#trojice
-- (organizer_save_trio). Vypravěči musí mít v ročníku roli „vede turnaj“.
-- Ručně, kdyby web nešel (SQL Editor) — přidání trojice:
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
create function public.guard_storyteller_trio()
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

create trigger before_storyteller_trio
  before insert or update on public.storyteller_trios
  for each row execute procedure public.guard_storyteller_trio();

-- Jméno vypravěče pro hráče: přezdívka, kdo ji nemá, jméno a příjmení
-- (jako soupiska týmu). Jen pro funkce níže, přes API nevolatelná.
create function public.storyteller_display_name(p_profile_id uuid)
returns text
language sql
security definer set search_path = public
stable
as $$
  select coalesce(nullif(btrim(nickname), ''), nullif(btrim(concat_ws(' ', first_name, last_name)), ''))
  from public.profiles where id = p_profile_id;
$$;

revoke execute on function public.storyteller_display_name(uuid) from public, anon, authenticated;

-- Trojice pro záložku Tým: volné a ta, kterou má můj tým (mine). Volné jen
-- úplné — rozpracované (s prázdným blokem) vidí jen organizátoři. Vlastní
-- trojice se ukáže, i když z ní vypravěč mezitím vypadl. Obsazené cizími
-- týmy se nevracejí (ani který tým je má). Vypravěči jen jménem pro hráče
-- (storyteller_display_name).
create function public.team_storyteller_trios(p_event_year int)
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

revoke execute on function public.team_storyteller_trios(int) from public, anon;
grant execute on function public.team_storyteller_trios(int) to authenticated;

-- Kapitán vybere (nebo změní) trojici svého týmu, jen úplnou. Předchozí se
-- uvolní. Když ji mezitím zabral jiný tým nebo z ní organizátor někoho
-- odebral, skončí chybou (dva kapitáni naráz: update s podmínkou team_id
-- is null projde jen jednomu).
create function public.choose_storyteller_trio(p_trio_id uuid, p_event_year int)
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

revoke execute on function public.choose_storyteller_trio(uuid, int) from public, anon;
grant execute on function public.choose_storyteller_trio(uuid, int) to authenticated;

-- Rozpis pro záložku Vypravěč: bloky, ve kterých přihlášený vypravěč
-- vede, s týmem (null = trojici si zatím žádný tým nevybral). O hráčích
-- JEN přezdívky (null = hráč bez přezdívky) a název týmu.
create function public.my_storyteller_blocks(p_event_year int)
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

-- ─────────────────────────────────────────────
-- HRY DOPROVODNÉHO PROGRAMU
-- ─────────────────────────────────────────────
--
-- Hry zadává a upravuje jen organizátor na webu: /administrace#program
-- (organizer_save_game). Ručně, kdyby web nešel (SQL Editor) — přidání hry:
--   insert into public.activities (event_year, type, title, description, capacity, storyteller_id, starts_at, ends_at, published)
--   select 2027, 'rpg', 'Název hry', 'Anotace…', 6, id, '2027-04-10 14:00 Europe/Prague', '2027-04-10 18:00 Europe/Prague', true
--   from auth.users where email = 'vypravec@example.cz';
-- (type: 'rpg' nebo 'larp'; termín jde vynechat; bez published = true hru
-- hráči neuvidí; vypravěč musí mít roli „vede doprovodný program“ v daném
-- ročníku — bez vypravěče: storyteller_id vynechat)
-- Změna vypravěče:
--   update public.activities set storyteller_id =
--     (select id from auth.users where email = 'jiny@example.cz')
--   where title = 'Název hry' and event_year = 2027;

-- Vypravěč hry musí mít v jejím ročníku roli vypravěče programu.
-- (Když organizátor roli později odebere, hra vypravěče nechá — je na něm,
-- aby ho u her vyměnil.)
create function public.guard_activity_storyteller()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if new.storyteller_id is null then
    return new;
  end if;
  -- Beze změny vypravěče i ročníku se nekontroluje — jiné úpravy hry musí
  -- projít, i když vypravěč roli mezitím ztratil.
  if tg_op = 'UPDATE' and new.storyteller_id = old.storyteller_id and new.event_year = old.event_year then
    return new;
  end if;
  -- Zámek profilu: souběžné odebrání role (organizer_set_storyteller_role).
  perform 1 from public.profiles where id = new.storyteller_id for share;
  if not exists (
    select 1 from public.storytellers
    where profile_id = new.storyteller_id and event_year = new.event_year and runs_program
  ) then
    raise exception 'Vypravěč hry nemá v ročníku % roli vypravěče doprovodného programu.', new.event_year;
  end if;
  return new;
end;
$$;

create trigger before_activity_storyteller
  before insert or update of storyteller_id, event_year on public.activities
  for each row execute procedure public.guard_activity_storyteller();

-- Hry ročníku pro záložku Program: vypravěč jen přezdívkou (kdo ji nemá,
-- jménem a příjmením — jako soupiska týmu), obsazenost jen počtem.
create function public.program_games(p_event_year int)
returns table (
  id uuid, type text, title text, description text, block_id int,
  capacity int, taken int, storyteller_name text,
  starts_at timestamptz, ends_at timestamptz
)
language sql
security definer set search_path = public
stable
as $$
  select a.id, a.type, a.title, a.description, a.block_id, a.capacity,
    (select count(*)::int from public.activity_signups s where s.activity_id = a.id),
    coalesce(nullif(btrim(p.nickname), ''), nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '')),
    a.starts_at, a.ends_at
  from public.activities a
  left join public.profiles p on p.id = a.storyteller_id
  where a.event_year = p_event_year and a.published
  order by a.starts_at nulls last, a.title;
$$;

revoke execute on function public.program_games(int) from public, anon;
grant execute on function public.program_games(int) to authenticated;

-- Hry, které přihlášený uživatel vede (záložka Vypravěč), s přihlášenými
-- hráči — JEN přezdívky (null = hráč bez přezdívky), žádné jiné údaje.
create function public.my_storyteller_games(p_event_year int)
returns table (
  id uuid, type text, title text, description text, block_id int,
  capacity int, players text[],
  starts_at timestamptz, ends_at timestamptz, published boolean
)
language sql
security definer set search_path = public
stable
as $$
  select a.id, a.type, a.title, a.description, a.block_id, a.capacity,
    coalesce((
      select array_agg(nullif(btrim(p.nickname), '') order by lower(p.nickname) nulls last, s.created_at)
      from public.activity_signups s
      join public.profiles p on p.id = s.profile_id
      where s.activity_id = a.id
    ), '{}'),
    a.starts_at, a.ends_at, a.published
  from public.activities a
  where a.event_year = p_event_year and a.storyteller_id = auth.uid()
  order by a.starts_at nulls last, a.title;
$$;

revoke execute on function public.my_storyteller_games(int) from public, anon;
grant execute on function public.my_storyteller_games(int) to authenticated;

-- ─────────────────────────────────────────────
-- ORGANIZÁTOŘI
-- ─────────────────────────────────────────────
--
-- Přidání organizátora (účet už musí být zaregistrovaný) — SQL Editor:
--   insert into public.organizers (profile_id)
--   select id from auth.users where email = 'nekdo@example.cz';
-- Odebrání:
--   delete from public.organizers
--   where profile_id = (select id from auth.users where email = 'nekdo@example.cz');
--
-- POZOR při mazání účtu v Dashboardu (Authentication → Users): smazání
-- účtu KAPITÁNA smaže i jeho tým (teams.created_by … on delete cascade) —
-- členové zůstanou bez týmu a vybraná trojice vypravěčů se uvolní. Před
-- smazáním proto předat kapitánství jinému členovi, třeba:
--   update public.teams set created_by =
--     (select id from auth.users where email = 'novy-kapitan@example.cz')
--   where created_by = (select id from auth.users where email = 'mazany@example.cz');
-- (nový kapitán musí být členem téhož týmu). Smazání z webu (delete_my_account)
-- kapitána s dalšími členy odmítne samo.
--
-- Organizátoři nedostávají žádné obecné RLS politiky na ostatní tabulky —
-- všechno jde přes níže uvedené funkce, které oprávnění ověřují samy.
-- Je tak na jednom místě vidět, co přesně organizátor vidí a smí měnit.

create function public.is_organizer()
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (select 1 from public.organizers where profile_id = auth.uid());
$$;

revoke execute on function public.is_organizer() from public, anon;
grant execute on function public.is_organizer() to authenticated;

-- Všechny přihlášky daného ročníku včetně kontaktů. E-mail je jen
-- v auth.users, kam se z API přímo nedostane, proto ho přidává tahle funkce.
create function public.organizer_registrations(p_event_year int)
returns table (
  registration_id uuid,
  registered_at timestamptz,
  first_name text,
  last_name text,
  email text,
  phone text,
  category text,
  experience text,
  team_id uuid,
  team_name text,
  is_captain boolean,
  interested_in_food boolean,
  interested_in_sleepover boolean,
  note text,
  payment_status text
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
    r.id, r.created_at, p.first_name, p.last_name, u.email::text, p.phone,
    r.category, r.experience, r.team_id, t.name, (t.created_by = r.profile_id),
    r.interested_in_food, r.interested_in_sleepover, r.note, r.payment_status
  from public.tournament_registrations r
  join public.profiles p on p.id = r.profile_id
  join auth.users u on u.id = r.profile_id
  left join public.teams t on t.id = r.team_id
  where r.event_year = p_event_year
  order by r.created_at;
end;
$$;

revoke execute on function public.organizer_registrations(int) from public, anon;
grant execute on function public.organizer_registrations(int) to authenticated;

-- Účty bez přihlášky na daný ročník — typicky nepotvrzený e-mail, nebo
-- se dokončení přihlášky nepovedlo (např. neplatný kód týmu) a uživatel
-- ji v profilu neopravil. pending_registration jsou údaje, které vyplnil
-- při registraci a které ještě nebyly uloženy (viz js/registration-flow.js).
-- Organizátoři se vynechávají, ti se na turnaj registrovat nemusí.
create function public.organizer_incomplete_accounts(p_event_year int)
returns table (
  profile_id uuid,
  account_created_at timestamptz,
  email_confirmed boolean,
  first_name text,
  last_name text,
  email text,
  phone text,
  pending_registration jsonb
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
    p.id, p.created_at, (u.email_confirmed_at is not null), p.first_name, p.last_name,
    u.email::text, p.phone, nullif(u.raw_user_meta_data->'pending_registration', 'null'::jsonb)
  from public.profiles p
  join auth.users u on u.id = p.id
  where not exists (
      select 1 from public.tournament_registrations r
      where r.profile_id = p.id and r.event_year = p_event_year
    )
    and not exists (select 1 from public.organizers o where o.profile_id = p.id)
  order by p.created_at;
end;
$$;

revoke execute on function public.organizer_incomplete_accounts(int) from public, anon;
grant execute on function public.organizer_incomplete_accounts(int) to authenticated;

-- Jediné, co organizátor u přihlášky mění: stav platby (platí se
-- na místě v hotovosti).
create function public.organizer_set_payment_status(p_registration_id uuid, p_status text)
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

revoke execute on function public.organizer_set_payment_status(uuid, text) from public, anon;
grant execute on function public.organizer_set_payment_status(uuid, text) to authenticated;

-- Všechny účty pro záložku Uživatelé a detail uživatele: kontakt, role,
-- přihláška na ročník (null = nemá) a co jako vypravěč vede.
-- blocks: [{"block": "friday", "team_name": …}], games: [{"title", "type",
-- "starts_at", "ends_at", "published"}].
create function public.organizer_accounts(p_event_year int)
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
      select jsonb_agg(jsonb_build_object(
        'title', a.title, 'type', a.type,
        'starts_at', a.starts_at, 'ends_at', a.ends_at, 'published', a.published
      ) order by a.starts_at nulls last, a.title)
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
create function public.organizer_set_storyteller_role(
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

-- ── Trojice vypravěčů (/administrace#trojice) ──

-- Otisk stavu trojice (kdo v ní je a který tým ji má). Web ho dostane se
-- seznamem a posílá zpět při změně: když se mezitím změnila (jiný
-- organizátor, výběr kapitánem), změna se odmítne a nic se nepřepíše.
create function public.storyteller_trio_version(p_trio public.storyteller_trios)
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
create function public.organizer_trios(p_event_year int)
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
create function public.lock_storyteller_trio(p_trio_id uuid, p_version text)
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
create function public.organizer_save_trio(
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
create function public.organizer_release_trio(p_trio_id uuid, p_version text)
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
create function public.organizer_delete_trio(p_trio_id uuid, p_version text)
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

-- ── Hry doprovodného programu (/administrace#program) ──

-- Otisk stavu hry — stejně jako storyteller_trio_version: změna hry, která
-- se od načtení změnila, se odmítne.
create function public.activity_version(p_game public.activities)
returns text
language sql
stable
set search_path = public
as $$
  select md5(jsonb_build_array(
    p_game.type, p_game.title, p_game.description, p_game.capacity, p_game.storyteller_id,
    extract(epoch from p_game.starts_at), extract(epoch from p_game.ends_at), p_game.published
  )::text);
$$;

revoke execute on function public.activity_version(public.activities) from public, anon, authenticated;

-- Všechny hry ročníku včetně nezveřejněných. Jména vypravěčů web bere
-- z organizer_accounts.
create function public.organizer_games(p_event_year int)
returns table (
  id uuid,
  type text,
  title text,
  description text,
  capacity int,
  taken int,
  storyteller_id uuid,
  starts_at timestamptz,
  ends_at timestamptz,
  published boolean,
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
  select a.id, a.type, a.title, a.description, a.capacity,
    (select count(*)::int from public.activity_signups s where s.activity_id = a.id),
    a.storyteller_id, a.starts_at, a.ends_at, a.published, public.activity_version(a)
  from public.activities a
  where a.event_year = p_event_year
  order by a.starts_at nulls last, a.title, a.created_at;
end;
$$;

revoke execute on function public.organizer_games(int) from public, anon;
grant execute on function public.organizer_games(int) to authenticated;

-- Zamkne hru a ověří, že je ve stavu, který organizátor viděl. Zámek drží
-- i nová přihlášení (check_activity_capacity zamyká totéž). Jen pro funkce
-- níže, přes API nevolatelná.
create function public.lock_activity(p_game_id uuid, p_version text)
returns public.activities
language plpgsql
security definer set search_path = public
as $$
declare
  v_game public.activities;
begin
  select * into v_game from public.activities where id = p_game_id for update;
  if not found or public.activity_version(v_game) is distinct from p_version then
    raise exception 'Hra se mezitím změnila. Zkontrolujte její aktuální stav a zkuste to znovu.';
  end if;
  return v_game;
end;
$$;

revoke execute on function public.lock_activity(uuid, text) from public, anon, authenticated;

-- Nová hra (p_game_id null) nebo úprava. hint = pole formuláře, ke kterému
-- chyba patří (js/pages/administrace.js, GAME_FIELDS).
create function public.organizer_save_game(
  p_event_year int,
  p_game_id uuid,
  p_version text,
  p_type text,
  p_title text,
  p_description text,
  p_capacity int,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_storyteller_id uuid,
  p_published boolean
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_old public.activities;
  v_taken int := 0;
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;
  if p_type is null or p_type not in ('rpg', 'larp') then
    raise exception 'Vyberte typ hry.' using hint = 'type';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 100 then
    raise exception 'Zadejte název hry, nejvýš 100 znaků.' using hint = 'title';
  end if;
  if char_length(p_description) > 2000 then
    raise exception 'Popis může mít nejvýš 2000 znaků.' using hint = 'description';
  end if;
  if p_capacity is null or p_capacity not between 1 and 100 then
    raise exception 'Kapacita musí být od 1 do 100.' using hint = 'capacity';
  end if;
  if (p_starts_at is null) <> (p_ends_at is null) then
    raise exception 'Zadejte začátek i konec, nebo termín nechte prázdný.' using hint = 'time';
  end if;
  if p_ends_at <= p_starts_at then
    raise exception 'Konec musí být po začátku.' using hint = 'time';
  end if;

  -- Nejdřív profil, až pak hra — stejné pořadí jako
  -- organizer_set_storyteller_role, jinak by se mohly zablokovat navzájem.
  perform 1 from public.profiles where id = p_storyteller_id for share;

  if p_game_id is not null then
    v_old := public.lock_activity(p_game_id, p_version);
    if v_old.event_year is distinct from p_event_year then
      raise exception 'Hra je z jiného ročníku.';
    end if;
    select count(*) into v_taken from public.activity_signups where activity_id = p_game_id;
  end if;

  if p_capacity < v_taken then
    raise exception 'Na hru už je přihlášeno %, kapacita nemůže být nižší.', v_taken using hint = 'capacity';
  end if;
  if p_published is not true and v_taken > 0 then
    raise exception 'Hru s přihlášenými hráči nejde skrýt.';
  end if;
  if p_storyteller_id is distinct from v_old.storyteller_id and p_storyteller_id is not null and not exists (
    select 1 from public.storytellers
    where profile_id = p_storyteller_id and event_year = p_event_year and runs_program
  ) then
    raise exception 'Vybraný vypravěč nemá roli „Vede doprovodný program“.' using hint = 'storyteller';
  end if;

  if p_game_id is null then
    insert into public.activities
      (event_year, type, title, description, capacity, starts_at, ends_at, storyteller_id, published)
    values
      (p_event_year, p_type, btrim(p_title), nullif(btrim(p_description), ''), p_capacity,
       p_starts_at, p_ends_at, p_storyteller_id, p_published is true);
  else
    update public.activities
    set type = p_type, title = btrim(p_title), description = nullif(btrim(p_description), ''),
        capacity = p_capacity, starts_at = p_starts_at, ends_at = p_ends_at,
        storyteller_id = p_storyteller_id, published = p_published is true
    where id = p_game_id;
  end if;
end;
$$;

revoke execute on function public.organizer_save_game(int, uuid, text, text, text, text, int, timestamptz, timestamptz, uuid, boolean) from public, anon;
grant execute on function public.organizer_save_game(int, uuid, text, text, text, text, int, timestamptz, timestamptz, uuid, boolean) to authenticated;

-- Smaže hru, na kterou není nikdo přihlášený.
create function public.organizer_delete_game(p_game_id uuid, p_version text)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not public.is_organizer() then
    raise exception 'Přístup jen pro organizátory.';
  end if;
  perform public.lock_activity(p_game_id, p_version);
  if exists (select 1 from public.activity_signups where activity_id = p_game_id) then
    raise exception 'Hru s přihlášenými hráči nejde smazat.';
  end if;
  delete from public.activities where id = p_game_id;
end;
$$;

revoke execute on function public.organizer_delete_game(uuid, text) from public, anon;
grant execute on function public.organizer_delete_game(uuid, text) to authenticated;

-- ─────────────────────────────────────────────
-- RLS POLITIKY
-- ─────────────────────────────────────────────

-- profiles
create policy "profiles: uživatel vidí jen sebe"
  on public.profiles for select
  using (auth.uid() = id);

-- Spoluhráči se navzájem nevidí přes tabulky (dostali by i telefon atd.),
-- jen přes funkci my_team_members(), která vrací jen jméno a kategorii.

create policy "profiles: uživatel upravuje jen sebe"
  on public.profiles for update
  using (auth.uid() = id);

-- Profil zakládá jen trigger handle_new_user() (insert politika proto není)
-- a uživatel smí měnit jen kontaktní údaje — ne např. consent_at.
revoke update on public.profiles from anon, authenticated;
grant update (first_name, last_name, phone, nickname) on public.profiles to authenticated;

-- teams
create policy "teams: vidím jen svůj vlastní tým"
  on public.teams for select
  using (
    auth.uid() = created_by
    or id in (select public.my_team_ids())
  );

-- Týmy zakládá jen complete_tournament_registration() (insert politika
-- proto není). Kapitán smí tým jen přejmenovat — ne měnit created_by,
-- invite_code nebo event_year.
create policy "teams: upravuje jen kapitán"
  on public.teams for update
  using (auth.uid() = created_by);

revoke update on public.teams from anon, authenticated;
grant update (name) on public.teams to authenticated;

-- tournament_registrations
create policy "registrace: uživatel vidí jen svou"
  on public.tournament_registrations for select
  using (auth.uid() = profile_id);

-- Spoluhráči viz my_team_members() (jen jméno a kategorie, ne poznámka
-- nebo stav platby).

-- Insert/update politiky schválně nejsou: přihlášku zapisuje jen funkce
-- complete_tournament_registration() (SECURITY DEFINER), která hlídá kód
-- týmu a nikdy nesahá na payment_status. Přímý zápis přes API by jinak
-- dovolil nastavit si payment_status = 'paid' nebo team_id cizího týmu.
create policy "registrace: uživatel maže jen svou"
  on public.tournament_registrations for delete
  using (auth.uid() = profile_id);

-- activities
-- Jen zveřejněné; nezveřejněné dávají organizer_games a my_storyteller_games.
create policy "activities: veřejně čitelné (i bez přihlášení)"
  on public.activities for select
  using (published);

-- activity_signups
create policy "signups: uživatel vidí jen své přihlášky"
  on public.activity_signups for select
  using (auth.uid() = profile_id);

create policy "signups: uživatel se přihlašuje jen sám sebe"
  on public.activity_signups for insert
  with check (auth.uid() = profile_id);

create policy "signups: uživatel se může jen sám odhlásit"
  on public.activity_signups for delete
  using (auth.uid() = profile_id);

-- ─────────────────────────────────────────────
-- PRÁVA NA TABULKY (GRANT)
-- ─────────────────────────────────────────────
--
-- Supabase projekt může být založený tak, že nové tabulky nejsou
-- automaticky zpřístupněné přes Data API (role anon/authenticated na ně
-- nemají žádná práva). Proto je tu výslovně vypsáno, co která role smí —
-- RLS politiky výše pak ještě omezují, KTERÉ řádky. Co tu chybí (insert/
-- update na přihlášky, cokoliv na organizers, storytellers a storyteller_trios…), nejde přes API vůbec,
-- jen přes SECURITY DEFINER funkce.

grant select on public.profiles to authenticated;
-- update (first_name, last_name, phone, nickname) je povolený výše u politik profiles

-- Bez invite_code: kód týmu vydává jen my_team_invite_code() kapitánovi.
grant select (id, name, created_by, event_year, created_at) on public.teams to authenticated;
-- update (name) je povolený výše u politik teams

grant select, delete on public.tournament_registrations to authenticated;

-- Bez storyteller_id (ID účtu vypravěče): jméno vypravěče dává jen
-- program_games().
grant select (id, event_year, type, title, block_id, capacity, description, created_at, starts_at, ends_at)
  on public.activities to anon, authenticated;

-- Přihlašování na aktivity (insert/delete) se otevře až s fází 4 — teď by
-- šlo přes API přihlásit se bez turnajové přihlášky a na libovolný počet
-- aktivit. Politiky výše jsou připravené, chybí jen tohle právo.
grant select on public.activity_signups to authenticated;

-- ─────────────────────────────────────────────
-- VEŘEJNÝ POHLED NA OBSAZENOST
-- ─────────────────────────────────────────────

-- Pro zobrazení "X/Y obsazeno" na webu bez nutnosti odhalovat jednotlivé
-- přihlášené osoby.
create view public.activity_capacity as
select
  a.id as activity_id,
  a.title,
  a.capacity,
  count(s.id) as taken,
  a.capacity - count(s.id) as remaining
from public.activities a
left join public.activity_signups s on s.activity_id = a.id
where a.published
group by a.id, a.title, a.capacity;

grant select on public.activity_capacity to anon, authenticated;
