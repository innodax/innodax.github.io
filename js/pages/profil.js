// /profil
const subEl = document.getElementById('profile-sub');
const contentEl = document.getElementById('profile-content');
const form = document.getElementById('reg-form');
// Nahoře v přihlášce: problém s dokončením přihlášky z registrace (hned po
// načtení). U tlačítka Uložit: výsledek uložení / zrušení přihlášky.
const topMessageEl = document.getElementById('form-message');
const regMessageEl = document.getElementById('reg-message');
const teamMessageEl = document.getElementById('team-message');
const teamManageMessageEl = document.getElementById('team-manage-message');
const submitBtn = document.getElementById('submit-btn');
const loadErrorEl = document.getElementById('load-error');

const teamCard = document.getElementById('team-card');
const createTeamForm = document.getElementById('create-team-form');
const createTeamInput = document.getElementById('create-team-name');
const joinTeamForm = document.getElementById('join-team-form');
const joinTeamInput = document.getElementById('join-team-code');
const leaveTeamBtn = document.getElementById('leave-team-btn');

// Oranžový rámeček vyplněných polí (setupFilledState) tu záměrně není —
// v profilu je vyplněné skoro všechno a rámečky jen rušily.
setupPhoneInput(document.getElementById('profile-phone-number'), document.getElementById('profile-phone-prefix'));

let currentUser = null;
let currentTeamId = null;
let currentTeamName = '';
let currentTeamSize = 0;
let accountFieldsFilled = false;
// Přihláška tak, jak je uložená v DB (ne jak je rozepsaná ve formuláři).
// Akce v záložce Tým ji posílají beze změny — jinak by založení týmu
// tiše uložilo i neuložené úpravy přihlášky (nebo je naopak zahodilo).
let savedRegistration = null;

// ─── Záložky ───
// Každá záložka má adresu /profil#<název>. Panely nemají id shodné s kotvou,
// takže prohlížeč při změně kotvy nikam neskáče; přepnutí řeší showTab().
// Neznámou kotvu (#obsah ze „Přeskočit na obsah“, tokeny ze Supabase odkazů)
// záložky ignorují.
const TABS = ['udaje', 'prihlaska', 'tym', 'program', 'platba', 'vypravec'];
// Starší adresy záložek, které se sloučily do jiné (Účet → Údaje).
const TAB_ALIASES = { ucet: 'udaje' };
const DEFAULT_TAB = 'udaje';
// Organizace bývala záložka profilu, teď je to samostatná administrace.
function redirectOldOrganizerTab() {
  if (window.location.hash === '#organizace') window.location.replace('/administrace');
}
redirectOldOrganizerTab();
const tabsEl = document.getElementById('profil-tabs');

// Záložky jen pro některé role (Vypravěč). Nejdřív podle
// příznaku uloženého v prohlížeči (ať neblikne), po ověření na serveru se
// případně opraví. Přístup k datům hlídá databáze, tohle je jen navigace.
const roleTabs = {
  vypravec: { el: document.getElementById('tab-vypravec'), visible: isLikelyStoryteller() }, // nav.js
};
Object.values(roleTabs).forEach((t) => { t.el.hidden = !t.visible; });

function tabFromHash() {
  const hash = window.location.hash.slice(1);
  const name = TAB_ALIASES[hash] || hash;
  if (roleTabs[name] && !roleTabs[name].visible) return null;
  return TABS.includes(name) ? name : null;
}

function setRoleTab(name, visible) {
  roleTabs[name].visible = visible;
  roleTabs[name].el.hidden = !visible;
  scrollActiveTabIntoView();
  const current = document.querySelector('[data-panel]:not([hidden])')?.dataset.panel;
  if (!visible && (current === name || window.location.hash === '#' + name)) openTab(DEFAULT_TAB);
  // Adresa /profil#<záložka> otevřená dřív, než se role ověřila.
  if (visible && window.location.hash === '#' + name && current !== name) showTab(name);
}

// focus: po výběru záložky uživatelem přesunout focus na nadpis panelu
// (čtečka oznámí, kde je); při načtení stránky ne.
// Na telefonu se lišta záložek posouvá do strany — vybranou do obrazu
// (jen vodorovně, stránka se kvůli tomu neposune). Volá se i po zobrazení
// obsahu a doplnění záložky role: skrytá lišta nemá rozměry.
const tabsListEl = tabsEl.querySelector('ul');

function scrollActiveTabIntoView() {
  const link = tabsEl.querySelector('[aria-current="page"]');
  if (link && tabsListEl.scrollWidth > tabsListEl.clientWidth) {
    const l = link.getBoundingClientRect();
    const box = tabsListEl.getBoundingClientRect();
    // 48 px navíc: záložka nesmí skončit pod zprůhledněným okrajem.
    if (l.left < box.left + 40) tabsListEl.scrollLeft -= box.left + 48 - l.left;
    else if (l.right > box.right - 40) tabsListEl.scrollLeft += l.right - box.right + 48;
  }
  updateTabFades();
}

// Zprůhlednění okraje lišty na straně, kde jsou další záložky mimo obraz.
function updateTabFades() {
  const max = tabsListEl.scrollWidth - tabsListEl.clientWidth;
  tabsEl.classList.toggle('profil-tabs--more-left', max > 1 && tabsListEl.scrollLeft > 1);
  tabsEl.classList.toggle('profil-tabs--more-right', max > 1 && tabsListEl.scrollLeft < max - 1);
}
tabsListEl.addEventListener('scroll', updateTabFades, { passive: true });
// Lišta i záložky: šířka záložek se mění i bez změny lišty (dotažení
// písma, vykreslení ikon, zobrazení záložky Vypravěč).
const tabsResizeObserver = new ResizeObserver(() => scrollActiveTabIntoView());
tabsResizeObserver.observe(tabsListEl);
tabsListEl.querySelectorAll('li').forEach((li) => tabsResizeObserver.observe(li));

function showTab(name, { focus = false } = {}) {
  let panel = null;
  document.querySelectorAll('[data-panel]').forEach((p) => {
    p.hidden = p.dataset.panel !== name;
    if (!p.hidden) panel = p;
  });
  document.querySelectorAll('[data-tab]').forEach((a) => {
    if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  scrollActiveTabIntoView();
  if (focus && panel && !contentEl.hidden) {
    // Lišta odjetá mimo obrazovku (výběr z menu v horní liště po
    // odscrollování) — vrátit se k ní.
    const top = tabsEl.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight) tabsEl.scrollIntoView({ block: 'start' });
    panel.querySelector('.profil-panel-title').focus({ preventScroll: true });
  }
}

// Přepnutí z kódu (např. chyba v přihlášce): změní i adresu, bez nového
// záznamu v historii.
function openTab(name) {
  history.replaceState(null, '', window.location.pathname + window.location.search + '#' + name);
  showTab(name);
}

window.addEventListener('hashchange', () => {
  redirectOldOrganizerTab();
  const name = tabFromHash();
  if (name) showTab(name, { focus: true });
});
showTab(tabFromHash() || DEFAULT_TAB);

// ─── Tým ───

// ariaLabel: tlačítka se u každého hráče opakují — čtečka má slyšet i jméno.
function memberActionButton(text, className, onClick, ariaLabel) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
  btn.addEventListener('click', onClick);
  return btn;
}

// Soupiska jde přes DB funkci my_team_members() — vrací o spoluhráčích
// jen jméno, přezdívku, kategorii a kdo je kapitán (žádný telefon ani poznámku).
async function loadTeamMembers(isCaptain) {
  const { data, error } = await supabaseClient.rpc('my_team_members', { p_event_year: EVENT_YEAR });

  const listEl = document.getElementById('team-members-list');
  listEl.innerHTML = '';

  if (error) {
    document.getElementById('team-size-info').textContent = '';
    document.getElementById('captain-leave-hint').hidden = true;
    document.getElementById('team-manage-members').hidden = true;
    // Velikost týmu neznáme — Opustit tým nechat dostupné, DB případně odmítne.
    currentTeamSize = 0;
    FormErrors.form(teamMessageEl, 'Soupisku týmu se nepodařilo načíst. ' + translateDbError(error));
    return;
  }

  currentTeamSize = data.length;

  // Zobrazuje se přezdívka (kdo ji nemá, jménem a příjmením) — řadit podle
  // ní, česky a bez ohledu na velká/malá písmena. Kapitán vždy první.
  // (DB vrací pořadí podle příjmení, to by k přezdívkám nesedělo.)
  const displayName = (row) => row.nickname || (row.first_name + ' ' + row.last_name);
  const collator = new Intl.Collator('cs', { sensitivity: 'base' });
  data.sort((a, b) => (b.is_captain - a.is_captain) || collator.compare(displayName(a), displayName(b)));
  document.getElementById('team-size-info').textContent = '(' + data.length + ' / ' + MAX_TEAM_SIZE + ')';

  // Kapitán nemůže z týmu odejít, dokud v něm někdo zůstává (hlídá DB,
  // tady jen vysvětlujeme proč, ať to uživatele nepřekvapí až chybou).
  document.getElementById('captain-leave-hint').hidden = !(isCaptain && data.length > 1);

  const manageList = document.getElementById('team-manage-list');
  manageList.innerHTML = '';
  let others = 0;

  data.forEach((row) => {
    // Přehled: jen přezdívka (kdo ji nemá, jménem a příjmením), přihlášený
    // uživatel tučně, kapitán se štítkem.
    const name = displayName(row);
    const li = document.createElement('li');
    const nameWrap = document.createElement('span');
    nameWrap.className = 'team-member-name';
    const nameEl = document.createElement(row.profile_id === currentUser.id ? 'strong' : 'span');
    nameEl.textContent = name;
    nameWrap.appendChild(nameEl);
    if (row.is_captain) {
      const badge = document.createElement('span');
      badge.className = 'team-badge';
      badge.textContent = 'kapitán';
      nameWrap.appendChild(badge);
    }
    li.appendChild(nameWrap);
    listEl.appendChild(li);

    // Správa (jen kapitán): ostatní členové s tlačítky.
    if (!isCaptain || row.profile_id === currentUser.id) return;
    others++;
    const manageLi = document.createElement('li');
    const manageName = document.createElement('span');
    manageName.className = 'team-member-name';
    manageName.textContent = name;
    manageLi.appendChild(manageName);

    const actions = document.createElement('span');
    actions.className = 'team-member-actions';

    actions.appendChild(memberActionButton('Předat kapitánství', 'team-link-btn', async () => {
      if (!confirm('Předat kapitánství hráči „' + name + '“? Kód týmu a správu členů pak uvidí jen nový kapitán.')) return;
      clearTeamMessages();
      const { error: rpcError } = await supabaseClient.rpc('transfer_team_captain', {
        p_new_captain: row.profile_id,
        p_event_year: EVENT_YEAR,
      });
      if (rpcError) {
        showTeamResult(teamManageMessageEl, translateDbError(rpcError), true);
        return;
      }
      await loadAndRender({ keepForm: true });
      showTeamResult(teamManageMessageEl, 'Kapitánem je teď ' + name + '.');
    }, 'Předat kapitánství: ' + name));

    actions.appendChild(memberActionButton('Odebrat', 'team-link-btn team-link-btn--danger', async () => {
      if (!confirm('Opravdu odebrat „' + name + '“ z týmu?')) return;
      clearTeamMessages();
      const { error: rpcError } = await supabaseClient.rpc('remove_team_member', {
        p_profile_id: row.profile_id,
        p_event_year: EVENT_YEAR,
      });
      if (rpcError) {
        showTeamResult(teamManageMessageEl, translateDbError(rpcError), true);
        return;
      }
      // Databáze po odebrání vygeneruje nový kód týmu — načíst ho znovu.
      await loadAndRender({ keepForm: true });
      showTeamResult(teamManageMessageEl, name + ' už není v týmu. Kód týmu se změnil.');
    }, 'Odebrat: ' + name));

    manageLi.appendChild(actions);
    manageList.appendChild(manageLi);
  });
  document.getElementById('team-manage-members').hidden = others === 0;
}

// Záložka Tým podle stavu přihlášky: bez přihlášky / sobota / víkend bez
// týmu (založit, připojit se) / v týmu (soupiska, správa, odchod).
// ─── Vypravěč ───
// Role z DB (my_storyteller_roles): { tournament, program }, null = není
// vypravěč. Když se načtení nepovede (síť, migrace ještě nespuštěná),
// nechá se předchozí stav — profil se kvůli tomu nerozbije.
let storytellerRoles = null;

async function loadStorytellerRoles() {
  let data, error;
  try {
    ({ data, error } = await supabaseClient.rpc('my_storyteller_roles', { p_event_year: EVENT_YEAR }));
  } catch (err) {
    error = err;
  }
  if (error) {
    console.error(error);
    return;
  }
  const row = Array.isArray(data) ? data[0] : null;
  storytellerRoles = row ? { tournament: !!row.runs_tournament, program: !!row.runs_program } : null;
  try {
    if (storytellerRoles) localStorage.setItem(STORYTELLER_FLAG_KEY, '1');
    else localStorage.removeItem(STORYTELLER_FLAG_KEY);
  } catch { /* localStorage nedostupné */ }
  document.getElementById('storyteller-tournament').hidden = !storytellerRoles?.tournament;
  document.getElementById('storyteller-program').hidden = !storytellerRoles?.program;
  setRoleTab('vypravec', !!storytellerRoles);
  if (storytellerRoles?.program) loadStorytellerGames();
  if (storytellerRoles?.tournament) loadStorytellerBlocks();
}

// ─── Trojice vypravěčů (turnaj) ───
const BLOCKS = [
  { key: 'friday', label: 'Pátek', short: 'Pá' },
  { key: 'saturday', label: 'Sobota', short: 'So' },
  { key: 'sunday', label: 'Neděle', short: 'Ne' },
];
const NO_STORYTELLER = 'zatím neurčen';

function trioSummary(trio) {
  return BLOCKS.map((b) => b.short + ' ' + (trio[b.key] || NO_STORYTELLER)).join(' · ');
}

// Záložka Tým: trojice týmu (všichni členové) a výběr volné (kapitán).
// Vypravěči jsou jen přezdívkou (kdo ji nemá, jménem) — dává je DB
// (team_storyteller_trios). Chyba načtení (síť, migrace nespuštěná) jen
// oddíl skryje.
async function loadTeamTrios(isCaptain) {
  const block = document.getElementById('team-trio-block');
  const choose = document.getElementById('team-trio-choose');
  const trios = await callRpcSafe('team_storyteller_trios');
  if (!trios || trios.length === 0) {
    block.hidden = true;
    choose.hidden = true;
    return;
  }
  const mine = trios.find((t) => t.mine);
  const free = trios.filter((t) => !t.mine);

  block.hidden = false;
  const list = document.getElementById('team-trio-list');
  list.replaceChildren(...(mine ? BLOCKS.map((b) => {
    const li = document.createElement('li');
    li.className = 'team-trio-row';
    const label = document.createElement('span');
    label.className = 'team-trio-block-name';
    label.textContent = b.label;
    const name = document.createElement('span');
    name.className = mine[b.key] ? 'team-trio-storyteller' : 'team-trio-block-name';
    name.textContent = mine[b.key] || NO_STORYTELLER;
    li.append(label, name);
    return li;
  }) : []));
  list.hidden = !mine;
  const empty = document.getElementById('team-trio-empty');
  empty.hidden = !!mine;
  empty.textContent = isCaptain
    ? 'Tým zatím nemá vybranou trojici vypravěčů. Vyberete ji ve Správě níže.'
    : 'Tým zatím nemá vybranou trojici vypravěčů. Vybírá ji kapitán.';

  choose.hidden = !isCaptain || free.length === 0;
  if (choose.hidden) return;
  document.getElementById('team-trio-choose-label').textContent = mine
    ? 'Změnit trojici vypravěčů'
    : 'Vybrat trojici vypravěčů';
  document.getElementById('team-trio-free-list').replaceChildren(...free.map((trio) => {
    const summary = trioSummary(trio);
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.className = 'team-trio-free';
    text.textContent = summary;
    li.append(text, memberActionButton('Vybrat', 'team-link-btn', async (e) => {
      if (mine && !confirm('Změnit trojici vypravěčů? Současnou pak může vybrat jiný tým.')) return;
      clearTeamMessages();
      FormErrors.busy(e.currentTarget, true);
      const { error } = await supabaseClient.rpc('choose_storyteller_trio', {
        p_trio_id: trio.id,
        p_event_year: EVENT_YEAR,
      });
      if (error) {
        // Mezitím ji vybral jiný tým — seznam obnovit.
        await loadAndRender({ keepForm: true });
        showTeamResult(teamManageMessageEl, translateDbError(error), true);
        return;
      }
      await loadAndRender({ keepForm: true });
      showTeamResult(teamManageMessageEl, 'Trojice vypravěčů je vybraná.');
    }, 'Vybrat trojici: ' + summary));
    return li;
  }));
}

// Záložka Vypravěč: bloky, ve kterých vedu, s týmem a přezdívkami hráčů.
async function loadStorytellerBlocks() {
  const blocks = await callRpcSafe('my_storyteller_blocks');
  if (!blocks) return;
  const list = document.getElementById('storyteller-blocks-list');
  list.replaceChildren(...blocks.map((row) => {
    const li = document.createElement('li');
    li.className = 'program-game';
    const title = document.createElement('h4');
    title.className = 'program-game-title';
    title.textContent = BLOCKS.find((b) => b.key === row.block)?.label || row.block;
    const meta = document.createElement('p');
    meta.className = 'program-game-meta';
    meta.textContent = row.team_name ? 'Tým: ' + row.team_name : 'Trojici si zatím žádný tým nevybral.';
    li.append(title, meta);
    if (row.team_name) {
      const players = Array.isArray(row.players) ? row.players : [];
      const p = document.createElement('p');
      p.className = 'program-game-players';
      const label = document.createElement('strong');
      label.textContent = 'Hráči: ';
      // Vypravěč vidí jen přezdívky.
      p.append(label, players.length ? players.map((n) => n || 'hráč bez přezdívky').join(', ') : 'zatím nikdo');
      li.append(p);
    }
    return li;
  }));
  list.hidden = blocks.length === 0;
  document.getElementById('storyteller-tournament-empty').hidden = blocks.length > 0;
}

// ─── Hry doprovodného programu ───
// Jen výpis (přihlašování zatím otevřené není). Chyba načtení (síť,
// migrace nespuštěná) profil nerozbije — hry se jen nezobrazí.
async function callRpcSafe(name) {
  try {
    const { data, error } = await supabaseClient.rpc(name, { p_event_year: EVENT_YEAR });
    if (error) throw error;
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.error(err);
    return null;
  }
}

function gameElement(game, metaParts) {
  const li = document.createElement('li');
  li.className = 'program-game';
  const title = document.createElement('h4');
  title.className = 'program-game-title';
  title.textContent = game.title;
  const meta = document.createElement('p');
  meta.className = 'program-game-meta';
  // GAME_TYPE_LABELS, formatGameTime: js/program.js
  meta.textContent = [GAME_TYPE_LABELS[game.type] || game.type, formatGameTime(game), ...metaParts].filter(Boolean).join(' · ');
  li.append(title, meta);
  if (game.description) {
    const desc = document.createElement('p');
    desc.className = 'program-game-desc';
    desc.textContent = game.description;
    li.append(desc);
  }
  return li;
}

async function loadProgramGames() {
  const games = await callRpcSafe('program_games');
  if (!games) return;
  const list = document.getElementById('program-games-list');
  list.replaceChildren(...games.map((g) => gameElement(g, [
    g.storyteller_name ? 'Vypravěč: ' + g.storyteller_name : '',
    `obsazeno ${g.taken} / ${g.capacity}`,
  ])));
  document.getElementById('program-games').hidden = games.length === 0;
}

async function loadStorytellerGames() {
  const games = await callRpcSafe('my_storyteller_games');
  if (!games) return;
  const list = document.getElementById('storyteller-games-list');
  list.replaceChildren(...games.map((g) => {
    const players = Array.isArray(g.players) ? g.players : [];
    const li = gameElement(g, [
      `obsazeno ${players.length} / ${g.capacity}`,
      g.published === false ? 'zatím nezveřejněná' : '',
    ]);
    const p = document.createElement('p');
    p.className = 'program-game-players';
    const label = document.createElement('strong');
    label.textContent = 'Přihlášení: ';
    // Vypravěč vidí jen přezdívky.
    p.append(label, players.length
      ? players.map((n) => n || 'hráč bez přezdívky').join(', ')
      : 'zatím nikdo');
    li.append(p);
    return li;
  }));
  list.hidden = games.length === 0;
  document.getElementById('storyteller-program-empty').hidden = games.length > 0;
}

async function renderTeam(registration) {
  let state = 'member';
  if (!registration?.teams && storytellerRoles?.tournament) state = 'storyteller';
  else if (!registration) state = 'none';
  else if (registration.category !== 'weekend') state = 'saturday';
  else if (!registration.teams) state = 'free';

  document.getElementById('team-storyteller').hidden = state !== 'storyteller';
  document.getElementById('team-no-registration').hidden = state !== 'none';
  document.getElementById('team-saturday').hidden = state !== 'saturday';
  document.getElementById('team-free').hidden = state !== 'free';
  teamCard.hidden = state !== 'member';
  if (state !== 'member') return;

  const isCaptain = registration.teams.created_by === currentUser.id;

  // Název týmu si zadává uživatel sám — jen přes textContent (ne innerHTML,
  // stored XSS).
  document.getElementById('team-name').textContent = registration.teams.name;

  const codeBlock = document.getElementById('team-code-block');
  const codeEl = document.getElementById('team-code');
  const copyBtn = document.getElementById('team-code-copy');
  codeBlock.hidden = !isCaptain;
  if (isCaptain) {
    // Kód týmu databáze vydá jen kapitánovi (my_team_invite_code),
    // členové ho ze serveru vůbec nedostanou.
    const { data: inviteCode, error: codeError } = await supabaseClient.rpc('my_team_invite_code', { p_event_year: EVENT_YEAR });
    if (codeError || !inviteCode) {
      if (codeError) translateDbError(codeError);
      codeEl.textContent = 'nepodařilo se načíst, obnovte stránku';
      codeEl.classList.add('team-code--error');
      copyBtn.hidden = true;
    } else {
      codeEl.textContent = inviteCode;
      codeEl.classList.remove('team-code--error');
      copyBtn.hidden = false;
    }
    copyBtn.textContent = 'Kopírovat';
  }

  document.getElementById('team-rename-form').hidden = !isCaptain;
  document.getElementById('team-rename-input').value = registration.teams.name;

  await loadTeamMembers(isCaptain);
  await loadTeamTrios(isCaptain);
  // Kapitán s dalšími členy odejít nemůže (vysvětluje captain-leave-hint).
  leaveTeamBtn.hidden = isCaptain && currentTeamSize > 1;
}

// Aktuální přihláška přímo z DB (bez překreslení stránky). Vyhodí výjimku
// s přeloženou hláškou, když se načíst nepovede.
async function fetchCurrentRegistration() {
  const { data, error } = await supabaseClient
    .from('tournament_registrations')
    .select('category, experience, interested_in_food, interested_in_sleepover, note, team_id')
    .eq('profile_id', currentUser.id)
    .eq('event_year', EVENT_YEAR)
    .maybeSingle();
  if (error) throw new Error(translateDbError(error));
  return data;
}

const STALE_REGISTRATION_MESSAGE = 'Přihláška se mezitím změnila, třeba v jiném okně nebo zařízení. Níže je aktuální stav.';

// Změna týmu přes stejnou DB funkci jako uložení přihlášky. Ostatní údaje
// se pošlou tak, jak jsou TEĎ v databázi (ne ze stránky načtené třeba před
// hodinou — přepsala by stravu, poznámku nebo kategorii změněnou v jiném
// okně). Když se mezitím změnil tým nebo kategorie, akce se neprovede
// (err.stale) — stránka ukazuje neplatný stav.
async function saveTeamChoice(teamMode, { teamName = '', inviteCode = '' } = {}) {
  const r = await fetchCurrentRegistration();
  if (!r || r.category !== savedRegistration?.category || r.team_id !== (savedRegistration?.team_id ?? null)) {
    const err = new Error(STALE_REGISTRATION_MESSAGE);
    err.stale = true;
    throw err;
  }
  await completeTournamentRegistration({
    category: r.category,
    experience: r.experience || '',
    interestedInFood: !!r.interested_in_food,
    interestedInSleepover: !!r.interested_in_sleepover,
    note: r.note || '',
    teamMode,
    teamName,
    inviteCode,
  });
}

// Týmová akce skončila chybou. Buď je stránka neaktuální (err.stale), nebo
// mohla akce na serveru projít a jen nedorazila odpověď (výpadek signálu) —
// pak by opakování hlásilo třeba „Tým s tímto názvem už existuje“. Podle
// aktuální přihlášky v DB vrátí: 'stale' (stránka se překreslí), 'done'
// (akce ve skutečnosti proběhla, stránka se překreslí) nebo 'failed'.
async function resolveTeamActionError(err, teamMode) {
  let current;
  try {
    current = await fetchCurrentRegistration();
  } catch {
    return 'failed'; // pořád bez spojení — původní chyba
  }
  if (err.stale) {
    await loadAndRender({ keepForm: true });
    return 'stale';
  }
  const previousTeam = savedRegistration?.team_id ?? null;
  const done = teamMode === 'sam'
    ? !!current && !current.team_id && !!previousTeam
    : !!current?.team_id && current.team_id !== previousTeam;
  if (!done) return 'failed';
  await loadAndRender({ keepForm: true });
  return 'done';
}

// ─── Platba ───
// Ceny podle info.html (sekce Cena) — při změně upravit obojí.
const PRICES = { weekend: 700, saturday: 200, food: 300 };

// Jen rozpis ceny — jestli je zaplaceno, se na webu neukazuje (platby se
// řeší na místě, mimo web).
function renderPayment(registration) {
  const emptyEl = document.getElementById('payment-empty');
  const breakdownEl = document.getElementById('payment-breakdown');
  const noteEl = document.getElementById('payment-note');
  breakdownEl.textContent = '';
  emptyEl.hidden = !!registration;
  breakdownEl.hidden = !registration;
  noteEl.hidden = !registration;
  if (!registration) return;

  const rows = [];
  if (PRICES[registration.category] !== undefined) {
    rows.push([registration.category === 'weekend' ? 'Turnajový víkend' : 'Sobotní program', PRICES[registration.category]]);
  }
  if (registration.interested_in_food) rows.push(['Strava', PRICES.food]);
  const total = rows.reduce((sum, row) => sum + row[1], 0);
  rows.push(['Celkem', total]);
  rows.forEach(([label, price], i) => {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = price + ' Kč';
    if (i === rows.length - 1) {
      dt.className = 'payment-total';
      dd.className = 'payment-total';
    }
    breakdownEl.append(dt, dd);
  });
}

// ─── Načtení profilu ───

// Rozpracovaná přihláška z registrace, jejíž odeslání selhalo: údaje do
// formuláře přihlášky, tým do formulářů v záložce Tým (připojit se nebo
// tým založit půjde až s uloženou přihláškou).
function applyPendingFields(pending) {
  form.category.value = pending.category || '';
  form.experience.value = pending.experience || '';
  form.interested_in_food.checked = !!pending.interestedInFood;
  form.interested_in_sleepover.checked = !!pending.interestedInSleepover;
  form.note.value = pending.note || '';
  if (pending.teamMode === 'zalozit') createTeamInput.value = pending.teamName || '';
  if (pending.teamMode === 'pripojit') joinTeamInput.value = pending.inviteCode || '';
}

// Načtení se nepovedlo (výpadek sítě, Supabase…). Formulář se NESMÍ ukázat
// prázdný: vypadal by jako „zatím bez přihlášky“ a jeho uložení by přepsalo
// skutečnou přihlášku.
function showLoadError(error) {
  console.error(error);
  // Přihlášení skončilo dřív, než se stránka načetla — formulář ještě nikdo
  // nevyplnil, takže rovnou na přihlášení.
  if (isSessionExpiredError(error)) {
    // Uloženou session nejdřív smazat: server ji odmítl, ale /prihlaseni
    // by ji měl za platnou a poslal uživatele zpátky sem — pořád dokola
    // (např. při opožděných hodinách v zařízení).
    clearLocalSession();
    window.location.replace('/prihlaseni');
    return false;
  }
  contentEl.hidden = true;
  subEl.hidden = true;
  FormErrors.form(loadErrorEl, 'Profil se nepodařilo načíst. Zkontrolujte připojení k internetu a zkuste to znovu.', {
    label: 'Zkusit znovu',
    onClick: async (btn) => {
      FormErrors.busy(btn, true);
      await loadAndRender();
      FormErrors.busy(btn, false);
    },
  });
  return false;
}

// Vrací false, když se data nepodařilo načíst (obsah pak zůstane skrytý).
// keepForm: po akci v týmu překreslit jen tým a platbu — přihláška se
// nezměnila a rozepsané, ještě neuložené údaje ve formuláři přihlášky
// (poznámka, strava…) nesmí zmizet.
async function loadAndRender({ keepForm = false } = {}) {
  const { data: profile, error: profileError } = await supabaseClient
    .from('profiles')
    .select('first_name, last_name, nickname, phone')
    .eq('id', currentUser.id)
    .single();
  if (profileError) return showLoadError(profileError);

  // Jméno, telefon a e-mail jen při prvním načtení — pozdější obnovení
  // (po uložení přihlášky, akci v týmu…) by přepsalo, co má uživatel
  // v těch polích rozepsané a ještě neuložené.
  if (profile && !accountFieldsFilled) {
    document.getElementById('profile-nickname').value = profile.nickname || '';
    document.getElementById('profile-firstname').value = profile.first_name || '';
    document.getElementById('profile-lastname').value = profile.last_name || '';
    const knownPrefixes = ['+420', '+421'];
    const matchedPrefix = knownPrefixes.find((p) => profile.phone?.startsWith(p));
    if (matchedPrefix) {
      document.getElementById('profile-phone-prefix').value = matchedPrefix;
      document.getElementById('profile-phone-number').value = profile.phone.slice(matchedPrefix.length);
    }
    document.getElementById('profile-email').value = currentUser.email;
    document.getElementById('password-username').value = currentUser.email;
    accountFieldsFilled = true;
  }
  subEl.hidden = true; // „Načítám údaje…“

  const { data: registration, error: registrationError } = await supabaseClient
    .from('tournament_registrations')
    .select('category, experience, interested_in_food, interested_in_sleepover, note, team_id, teams(name, created_by)')
    .eq('profile_id', currentUser.id)
    .eq('event_year', EVENT_YEAR)
    .maybeSingle();
  if (registrationError) return showLoadError(registrationError);

  savedRegistration = registration;
  currentTeamId = registration ? registration.team_id : null;
  currentTeamName = registration?.teams?.name || '';
  if (!registration) currentTeamSize = 0;

  if (registration && !keepForm) {
    form.category.value = registration.category || '';
    form.experience.value = registration.experience || '';
    form.interested_in_food.checked = !!registration.interested_in_food;
    form.interested_in_sleepover.checked = !!registration.interested_in_sleepover;
    form.note.value = registration.note || '';
  } else if (!registration) {
    // Žádná přihláška (třeba právě zrušená): formulář vyprázdnit.
    form.category.value = '';
    form.experience.value = '';
    form.note.value = '';
    form.interested_in_food.checked = false;
    form.interested_in_sleepover.checked = false;
  }

  renderPayment(registration);
  await loadStorytellerRoles();
  await renderTeam(registration);

  document.getElementById('cancel-registration-btn').hidden = !registration;
  FormErrors.clear(form, loadErrorEl);
  contentEl.hidden = false;
  scrollActiveTabIntoView();
  return true;
}

(async () => {
  // „Odhlásit se“ z menu na stránkách bez Supabase klienta vede sem
  // (nav.js, navLogout).
  if (INITIAL_URL_HASH === '#odhlasit') {
    await signOutAndClear();
    window.location.replace('/');
    return;
  }

  const session = await requireSession();
  if (!session) return;
  currentUser = session.user;
  refreshOrganizerFlag(); // odkaz Administrace v menu
  loadProgramGames();

  const pending = getPendingRegistration(currentUser);
  // Už existující přihláška = rozpracovaná už jednou prošla; jen ji smazat
  // z metadat, neodesílat znovu (přepsala by pozdější úpravy).
  const alreadyRegistered = pending ? await hasTournamentRegistration(currentUser.id) : null;
  if (pending && alreadyRegistered) {
    currentUser = (await clearPendingRegistration()) || currentUser;
    await loadAndRender();
  } else if (pending && alreadyRegistered === false) {
    try {
      await completeTournamentRegistration(pending);
      currentUser = (await clearPendingRegistration()) || currentUser;
      await loadAndRender();
    } catch (err) {
      // Necháváme v metadatech účtu, ať to nezmizí beze stopy — načteme
      // aktuální (prázdný) stav a pak formulář přepíšeme rozpracovanými
      // údaji, ať je uživatel může rovnou opravit a znovu odeslat.
      if (await loadAndRender()) {
        applyPendingFields(pending);
        openTab('prihlaska');
        const teamHint = ['zalozit', 'pripojit'].includes(pending.teamMode)
          ? ' Tým pak založíte nebo se k němu připojíte v záložce Tým.'
          : '';
        FormErrors.form(topMessageEl, 'Dokončení přihlášky z registrace se nepovedlo: ' + err.message + ' Zkontrolujte prosím údaje níže a přihlášku uložte.' + teamHint);
      }
    }
  } else {
    await loadAndRender();
  }
})();

// ─── Přihláška ───

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(form, regMessageEl);
  FormErrors.clear(form, topMessageEl);

  validateMaxLength(form.note, FIELD_LIMITS.note, 'Poznámka');
  if (!form.category.value) FormErrors.field(form.category, 'Vyberte kategorii účasti.');
  if (FormErrors.focusFirst(form)) return;

  // Tým se tu nemění (zakládá/opouští se v záložce Tým) — jen sobotní
  // účast tým mít nemůže, a to jen po potvrzení.
  const isWeekend = form.category.value === 'weekend';
  if (currentTeamId && !isWeekend) {
    const deleted = currentTeamSize <= 1 ? ' Jste v něm sami, takže se tým smaže.' : '';
    if (!confirm('Sobotní účast nemůže být v týmu. Uložením odejdete z týmu „' + currentTeamName + '“.' + deleted + ' Pokračovat?')) return;
  }

  FormErrors.busy(submitBtn, true);
  try {
    await completeTournamentRegistration({
      category: form.category.value,
      experience: form.experience.value,
      interestedInFood: form.interested_in_food.checked,
      interestedInSleepover: form.interested_in_sleepover.checked,
      note: form.note.value.trim(),
      teamMode: isWeekend ? 'ponechat' : 'sam',
    });
    if (getPendingRegistration(currentUser)) {
      currentUser = (await clearPendingRegistration()) || currentUser;
    }
    await loadAndRender();
    FormErrors.success(regMessageEl, 'Přihláška uložena.');
  } catch (err) {
    // Chyby z DB (např. kapitán nemůže odejít) — hlášky jsou česky,
    // viz translateDbError().
    FormErrors.form(regMessageEl, err.message);
  }
  FormErrors.busy(submitBtn, false);
});

document.getElementById('cancel-registration-btn').addEventListener('click', async () => {
  if (!confirm('Opravdu chcete zrušit svou přihlášku?')) return;
  FormErrors.clear(form, regMessageEl);

  const { error } = await supabaseClient
    .from('tournament_registrations')
    .delete()
    .eq('profile_id', currentUser.id)
    .eq('event_year', EVENT_YEAR);

  if (error) {
    // Typicky kapitán týmu s dalšími členy (hlídá trigger v DB).
    FormErrors.form(regMessageEl, translateDbError(error));
    return;
  }
  await loadAndRender();
  FormErrors.success(regMessageEl, 'Přihláška byla zrušena.');
});

// ─── Akce v záložce Tým ───

// Hlášky záložky Tým: nahoře (založení / připojení — formulář je hned pod
// ní) a v kartě Správa (akce u tlačítek dole).
function clearTeamMessages() {
  [teamMessageEl, teamManageMessageEl].forEach((el) => {
    el.className = 'form-message';
    el.textContent = '';
  });
}

// Výsledek akce zobrazit a přesunout na něj focus: na mobilu by jinak zůstal
// mimo obrazovku a po překreslení seznamu by focus spadl na <body>.
function showTeamResult(el, text, isError = false) {
  if (isError) FormErrors.form(el, text);
  else FormErrors.success(el, text);
  el.focus();
}

// Chyba akce týmu k poli, kam patří (err.field z DB: team_name / invite_code),
// jinak do boxu nahoře v záložce.
function showTeamError(err, teamMode, input) {
  const field = registrationErrorField(err, teamMode);
  if (input && (field === 'team_name' || field === 'invite_code')) {
    FormErrors.field(input, err.message);
    input.focus();
  } else {
    showTeamResult(teamMessageEl, err.message, true);
  }
}

createTeamForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(createTeamForm);
  clearTeamMessages();
  const teamName = createTeamInput.value.trim();
  if (!teamName) FormErrors.field(createTeamInput, 'Zadejte název týmu.');
  else validateMaxLength(createTeamInput, FIELD_LIMITS.teamName, 'Název týmu');
  if (FormErrors.focusFirst(createTeamForm)) return;
  if (!savedRegistration) return;

  const btn = document.getElementById('create-team-btn');
  FormErrors.busy(btn, true);
  try {
    await saveTeamChoice('zalozit', { teamName });
    createTeamInput.value = '';
    await loadAndRender({ keepForm: true });
    showTeamResult(teamMessageEl, 'Tým je založený. Kód pro spoluhráče najdete níže.');
  } catch (err) {
    const outcome = await resolveTeamActionError(err, 'zalozit');
    if (outcome === 'done') {
      createTeamInput.value = '';
      showTeamResult(teamMessageEl, 'Tým je založený. Kód pro spoluhráče najdete níže.');
    } else if (outcome === 'stale') showTeamResult(teamMessageEl, err.message, true);
    else showTeamError(err, 'zalozit', createTeamInput);
  }
  FormErrors.busy(btn, false);
});

joinTeamForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(joinTeamForm);
  clearTeamMessages();
  const inviteCode = joinTeamInput.value.trim();
  if (!inviteCode) FormErrors.field(joinTeamInput, 'Zadejte kód týmu.');
  if (FormErrors.focusFirst(joinTeamForm)) return;
  if (!savedRegistration) return;

  const btn = document.getElementById('join-team-btn');
  FormErrors.busy(btn, true);
  try {
    await saveTeamChoice('pripojit', { inviteCode });
    joinTeamInput.value = '';
    await loadAndRender({ keepForm: true });
    showTeamResult(teamMessageEl, 'Jste v týmu.');
  } catch (err) {
    const outcome = await resolveTeamActionError(err, 'pripojit');
    if (outcome === 'done') {
      joinTeamInput.value = '';
      showTeamResult(teamMessageEl, 'Jste v týmu.');
    } else if (outcome === 'stale') showTeamResult(teamMessageEl, err.message, true);
    else showTeamError(err, 'pripojit', joinTeamInput);
  }
  FormErrors.busy(btn, false);
});

leaveTeamBtn.addEventListener('click', async () => {
  if (!savedRegistration || !currentTeamId) return;
  const deleted = currentTeamSize === 1 ? ' Jste v něm sami, takže se tým smaže.' : '';
  if (!confirm('Opravdu chcete opustit tým „' + currentTeamName + '“?' + deleted)) return;
  clearTeamMessages();
  FormErrors.busy(leaveTeamBtn, true);
  try {
    await saveTeamChoice('sam');
    await loadAndRender({ keepForm: true });
    // Karta Správa po odchodu zmizí — výsledek nahoře nad formuláři týmu.
    showTeamResult(teamMessageEl, 'Tým jste opustili.');
  } catch (err) {
    const outcome = await resolveTeamActionError(err, 'sam');
    if (outcome === 'done') showTeamResult(teamMessageEl, 'Tým jste opustili.');
    // Po překreslení může karta Správa zmizet (už není v týmu) — hláška nahoru.
    else if (outcome === 'stale') showTeamResult(teamMessageEl, err.message, true);
    else showTeamResult(teamManageMessageEl, err.message, true);
  }
  FormErrors.busy(leaveTeamBtn, false);
});

// Kopírování kódu týmu do schránky.
document.getElementById('team-code-copy').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  try {
    await navigator.clipboard.writeText(document.getElementById('team-code').textContent);
    btn.textContent = 'Zkopírováno';
  } catch {
    btn.textContent = 'Nepodařilo se, označte kód ručně';
  }
});

document.getElementById('team-rename-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('team-rename-input');
  const btn = document.getElementById('team-rename-btn');
  const newName = input.value.trim();
  FormErrors.clear(e.currentTarget);
  clearTeamMessages();
  if (!currentTeamId) return;
  // Chyba u pole (aria-invalid + aria-describedby), ne v boxu nahoře.
  if (!newName) FormErrors.field(input, 'Zadejte nový název týmu.');
  else validateMaxLength(input, FIELD_LIMITS.teamName, 'Název týmu');
  if (input.classList.contains('input-error')) {
    input.focus();
    return;
  }

  FormErrors.busy(btn, true);
  const { error } = await supabaseClient.from('teams').update({ name: newName }).eq('id', currentTeamId);
  FormErrors.busy(btn, false);
  if (error) {
    // Obsazený název (hlídá DB) patří k poli, ostatní chyby do boxu.
    if (dbErrorField(error) === 'team_name') {
      FormErrors.field(input, translateDbError(error));
      input.focus();
    } else {
      showTeamResult(teamManageMessageEl, translateDbError(error), true);
    }
    return;
  }
  await loadAndRender({ keepForm: true });
  showTeamResult(teamManageMessageEl, 'Tým byl přejmenován.');
});

// ─── Smazání účtu (s heslem) ───
// Heslo ověřuje databáze uvnitř delete_my_account — bez správného hesla
// účet nesmaže, ani při volání přímo přes API. Vrací false při špatném
// heslu; kapitána týmu s dalšími členy odmítne chybou (musí nejdřív
// předat kapitánství).
const deleteForm = document.getElementById('delete-form');
deleteForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('delete-message');
  const passwordInput = document.getElementById('delete-password');
  FormErrors.clear(deleteForm, msg);
  if (!passwordInput.value) FormErrors.field(passwordInput, 'Zadejte své heslo.');
  if (FormErrors.focusFirst(deleteForm)) return;
  if (!confirm('Opravdu chcete smazat svůj účet a všechny údaje v něm? Tento krok nejde vrátit.')) return;

  const btn = document.getElementById('delete-account-btn');
  FormErrors.busy(btn, true);
  const { data: deleted, error } = await supabaseClient.rpc('delete_my_account', {
    p_event_year: EVENT_YEAR,
    p_password: passwordInput.value,
  });
  if (error || deleted !== true) {
    FormErrors.busy(btn, false);
    if (error && dbErrorField(error) !== 'current_password') {
      FormErrors.form(msg, translateDbError(error));
    } else {
      FormErrors.field(passwordInput, error ? translateDbError(error) : 'Heslo není správné.');
      FormErrors.focusFirst(deleteForm);
    }
    return;
  }
  await signOutAndClear();
  alert('Účet byl smazán.');
  window.location.href = '/';
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  await signOutAndClear();
  window.location.href = '/';
});

// ─── Osobní údaje: přezdívka, jméno a telefon jedním tlačítkem Uložit ───
// E-mail se v profilu měnit nedá (slouží k přihlášení; změnu řeší
// organizátoři), jen se zobrazuje.
const profileForm = document.getElementById('profile-form');
const profileMessageEl = document.getElementById('profile-message');

profileForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(profileForm, profileMessageEl);
  const nicknameInput = document.getElementById('profile-nickname');
  const firstInput = document.getElementById('profile-firstname');
  const lastInput = document.getElementById('profile-lastname');
  const prefix = document.getElementById('profile-phone-prefix').value;
  const numberInput = document.getElementById('profile-phone-number');
  const nickname = nicknameInput.value.trim();
  const firstName = firstInput.value.trim();
  const lastName = lastInput.value.trim();
  const number = numberInput.value.trim();

  validateMaxLength(nicknameInput, FIELD_LIMITS.nickname, 'Přezdívka');
  if (!firstName) FormErrors.field(firstInput, 'Zadejte jméno.');
  else validateMaxLength(firstInput, FIELD_LIMITS.name, 'Jméno');
  if (!lastName) FormErrors.field(lastInput, 'Zadejte příjmení.');
  else validateMaxLength(lastInput, FIELD_LIMITS.name, 'Příjmení');
  if (!isValidPhoneNumber(number)) {
    FormErrors.field(numberInput, 'Zadejte telefonní číslo bez mezer – přesně 9 číslic.');
  }
  if (FormErrors.focusFirst(profileForm)) return;

  const btn = document.getElementById('profile-submit-btn');
  FormErrors.busy(btn, true);
  const { error } = await supabaseClient
    .from('profiles')
    // Prázdná přezdívka = žádná (null), ne prázdný text.
    .update({ nickname: nickname || null, first_name: firstName, last_name: lastName, phone: prefix + number })
    .eq('id', currentUser.id);
  FormErrors.busy(btn, false);
  if (error) {
    FormErrors.form(profileMessageEl, translateDbError(error));
    return;
  }
  nicknameInput.value = nickname;
  firstInput.value = firstName;
  lastInput.value = lastName;
  FormErrors.success(profileMessageEl, 'Údaje jsou uložené.');
  // Soupiska týmu ukazuje přezdívku — překreslit (formulář přihlášky nechat).
  if (currentTeamId) loadAndRender({ keepForm: true });
});

const passwordForm = document.getElementById('password-form');
const passwordMessageEl = document.getElementById('password-message');
passwordForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(passwordForm, passwordMessageEl);
  const currentInput = document.getElementById('current-password');
  const passwordInput = document.getElementById('new-password');
  const againInput = document.getElementById('new-password-again');
  const newPassword = passwordInput.value;
  if (!currentInput.value) FormErrors.field(currentInput, 'Zadejte současné heslo.');
  if (!newPassword) {
    FormErrors.field(passwordInput, 'Zadejte nové heslo.');
  } else if (passwordProblem(newPassword)) {
    FormErrors.field(passwordInput, passwordProblem(newPassword));
  } else if (newPassword !== againInput.value) {
    FormErrors.field(againInput, 'Hesla se neshodují.');
  }
  if (FormErrors.focusFirst(passwordForm)) return;

  const btn = document.getElementById('password-submit-btn');
  FormErrors.busy(btn, true);
  // Současné heslo ověří databáze (verify_my_password, s omezením počtu
  // pokusů). Supabase Auth samo staré heslo při změně nechce — skutečnou
  // ochranu na serveru dá až „Secure password change“ v nastavení Supabase.
  const { data: currentOk, error: verifyError } = await supabaseClient.rpc('verify_my_password', {
    p_password: currentInput.value,
  });
  if (verifyError || currentOk !== true) {
    FormErrors.busy(btn, false);
    if (verifyError && dbErrorField(verifyError) !== 'current_password') {
      FormErrors.form(passwordMessageEl, translateDbError(verifyError));
    } else {
      FormErrors.field(currentInput, verifyError ? translateDbError(verifyError) : 'Současné heslo není správné.');
      FormErrors.focusFirst(passwordForm);
    }
    return;
  }

  let error;
  try {
    ({ error } = await supabaseClient.auth.updateUser({ password: newPassword }));
  } catch (err) {
    error = err;
  }
  FormErrors.busy(btn, false);

  if (error) {
    const code = authErrorCode(error);
    if (code === 'weak_password' || code === 'same_password') {
      FormErrors.field(passwordInput, translateAuthError(error));
      FormErrors.focusFirst(passwordForm);
    } else {
      FormErrors.form(passwordMessageEl, translateAuthError(error));
    }
  } else {
    currentInput.value = '';
    passwordInput.value = '';
    againInput.value = '';
    FormErrors.success(passwordMessageEl, 'Heslo bylo změněno.');
  }
});
