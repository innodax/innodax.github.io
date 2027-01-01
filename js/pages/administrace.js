// /administrace
// Popisky kategorií, zkušeností a plateb: CATEGORY_LABELS atd. z js/registration-flow.js.
const subEl = document.getElementById('page-sub');
const contentEl = document.getElementById('org-content');
const messageEl = document.getElementById('org-message');
const rowsEl = document.getElementById('org-rows');
const searchEl = document.getElementById('filter-search');
const categoryEl = document.getElementById('filter-category');
const paymentEl = document.getElementById('filter-payment');

// ─── Záložky ───
// Každá má adresu /administrace#<název>. Panely nemají id shodné s kotvou,
// takže prohlížeč nikam neskáče. Neznámou kotvu (#obsah) ignorují.
const TABS = ['prehled', 'uzivatele', 'prihlasky', 'tymy', 'trojice', 'program'];
const DEFAULT_TAB = 'prehled';
const tabsEl = document.getElementById('org-tabs');
const panelsEl = document.getElementById('org-panels');

function tabFromHash() {
  const name = window.location.hash.slice(1);
  return TABS.includes(name) ? name : null;
}

// focus: po výběru záložky uživatelem přesunout focus na nadpis panelu
// (čtečka oznámí, kde je); při načtení stránky ne.
function showTab(name, { focus = false } = {}) {
  let panel = null;
  document.querySelectorAll('[data-panel]').forEach((p) => {
    p.hidden = p.dataset.panel !== name;
    if (!p.hidden) panel = p;
  });
  tabsEl.querySelectorAll('[data-tab]').forEach((a) => {
    if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  if (focus && !contentEl.hidden && !panelsEl.hidden) {
    // Zpět/Vpřed po odscrollování dlouhé tabulky — vrátit se k záložkám.
    const top = tabsEl.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight) tabsEl.scrollIntoView({ block: 'start' });
    panel.querySelector('.org-panel-title').focus({ preventScroll: true });
  }
}

window.addEventListener('hashchange', () => {
  // Bez kotvy (Zpět na /administrace) = výchozí záložka.
  const name = window.location.hash ? tabFromHash() : DEFAULT_TAB;
  if (name) showTab(name, { focus: true });
});
showTab(tabFromHash() || DEFAULT_TAB);

// ─── Data ───
let registrations = [];
let incompleteAccounts = [];
// Všechny účty (organizer_accounts): záložka Uživatelé a detail uživatele.
let accounts = [];
// Trojice vypravěčů turnaje (organizer_trios): jen ID, jména jsou v accounts.
let trios = [];
// Hry doprovodného programu (organizer_games), i nezveřejněné.
let games = [];

// Proč účet nemá přihlášku — pořadí odpovídá tomu, co je potřeba udělat:
// nepotvrzený e-mail → připomenout potvrzení; čekající údaje → přihláška
// se při přihlášení nedokončila (chyba), jinak ji člověk nevyplnil/zrušil.
function incompleteStatus(a) {
  if (!a.email_confirmed) return { label: 'Nepotvrzený e-mail', cls: 'muted' };
  if (a.pending_registration) return { label: 'Dokončení selhalo', cls: 'warning' };
  return { label: 'Bez přihlášky', cls: 'muted' };
}

// pending_registration jsou metadata účtu, která si uživatel může přes API
// přepsat na cokoliv — brát z nich jen textové hodnoty, jinak by jeden účet
// (např. {"category": {"toString": 1}}) shodil vykreslení celého přehledu.
function pendingText(v) {
  return typeof v === 'string' ? v : '';
}

function describePending(p) {
  if (!p || typeof p !== 'object') return '';
  const category = pendingText(p.category);
  const parts = [(Object.hasOwn(CATEGORY_LABELS, category) && CATEGORY_LABELS[category]) || category || '?'];
  if (p.teamMode === 'zalozit') parts.push('zakládá tým „' + pendingText(p.teamName) + '“');
  if (p.teamMode === 'pripojit') parts.push('kód týmu ' + pendingText(p.inviteCode));
  if (pendingText(p.note)) parts.push('pozn.: ' + pendingText(p.note));
  return parts.join(', ');
}

// Tlačítka platby se v tabulce opakují — čtečka má slyšet i jméno.
function paymentAriaLabel(r) {
  return PAYMENT_LABELS[r.payment_status] + ': ' + fullName(r) + ', kliknutím přepnete';
}

document.getElementById('event-year').textContent = EVENT_YEAR;

function fullName(r) {
  return (r.first_name + ' ' + r.last_name).trim();
}

function formatPhone(phone) {
  // +420601234567 → +420 601 234 567
  const m = /^(\+\d{3})(\d{3})(\d{3})(\d{3})$/.exec(phone || '');
  return m ? m.slice(1).join(' ') : (phone || '');
}

function formatDate(iso) {
  return new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Všechny hodnoty od uživatelů (jména, poznámky, názvy týmů) se vkládají
// jen přes textContent — nikdy přes innerHTML (stored XSS).
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Hledání bez ohledu na diakritiku a velikost písmen („Novak“ najde
// „Novák“). Porovnává se i bez mezer, aby „601 234 567“ (jak číslo ukazuje
// tabulka) našlo uložené „+420601234567“.
function normalizeSearch(value) {
  return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function filteredRegistrations() {
  const q = normalizeSearch(searchEl.value.trim());
  const qCompact = q.replace(/\s+/g, '');
  return registrations.filter((r) => {
    if (categoryEl.value && r.category !== categoryEl.value) return false;
    if (paymentEl.value && r.payment_status !== paymentEl.value) return false;
    return matchesSearch([fullName(r), r.email, r.phone, r.team_name, r.note], q, qCompact);
  });
}

function matchesSearch(values, q, qCompact) {
  if (!q) return true;
  return values.some((v) => {
    const text = normalizeSearch(v);
    return text.includes(q) || (qCompact && text.replace(/\s+/g, '').includes(qCompact));
  });
}

function renderStats() {
  const count = (fn) => registrations.filter(fn).length;
  const teamCount = new Set(registrations.map((r) => r.team_id).filter(Boolean)).size;
  const paid = count((r) => r.payment_status === 'paid');
  const stats = [
    ['Přihlášek celkem', registrations.length],
    ['Celý víkend', count((r) => r.category === 'weekend')],
    ['Jen sobota', count((r) => r.category === 'saturday')],
    ['Týmů', teamCount],
    ['Zaplaceno', paid + ' / ' + registrations.length],
    ['Strava', count((r) => r.interested_in_food)],
    ['Zájem o přespání', count((r) => r.interested_in_sleepover)],
    ['Nedokončených', incompleteAccounts.length],
  ];
  const wrap = document.getElementById('org-stats');
  wrap.textContent = '';
  stats.forEach(([label, value]) => {
    const tile = el('div', null, 'org-stat');
    tile.appendChild(el('span', String(value), 'org-stat-value'));
    tile.appendChild(el('span', label, 'org-stat-label'));
    wrap.appendChild(tile);
  });
}

function contactLinks(r) {
  const mail = el('a', r.email);
  mail.href = 'mailto:' + r.email;
  const tel = el('a', formatPhone(r.phone));
  tel.href = 'tel:' + r.phone;
  return [mail, tel];
}

function contactCell(r) {
  const td = el('td', null, 'org-contact');
  td.append(...contactLinks(r));
  return td;
}

// Účet k přihlášce (null, když se účty nepodařilo načíst).
function accountOfRegistration(r) {
  return accounts.find((a) => a.registration_id === r.registration_id) || null;
}

function detailButton(account) {
  const btn = el('button', null, 'org-icon-btn');
  btn.type = 'button';
  btn.title = 'Detail uživatele';
  btn.setAttribute('aria-label', 'Detail: ' + fullName(account));
  btn.dataset.detailId = account.profile_id;
  const icon = el('ion-icon');
  icon.setAttribute('name', 'eye-outline');
  icon.setAttribute('aria-hidden', 'true');
  btn.appendChild(icon);
  btn.addEventListener('click', () => openDetail(account.profile_id));
  return btn;
}

function detailCell(account) {
  const td = el('td');
  if (account) td.appendChild(detailButton(account));
  return td;
}

function createPaymentButton(r) {
  const btn = el('button', PAYMENT_LABELS[r.payment_status], 'org-pay ' + r.payment_status);
  btn.type = 'button';
  btn.title = 'Kliknutím přepnete stav platby';
  btn.setAttribute('aria-label', paymentAriaLabel(r));
  btn.dataset.regId = r.registration_id;
  // Ukládá se zrovna (tabulka se překreslila třeba při psaní do hledání):
  // tlačítko zůstane zablokované, jinak by druhý klik platbu vrátil.
  btn.disabled = savingPayments.has(r.registration_id);
  btn.addEventListener('click', () => togglePayment(r, btn));
  return btn;
}

function renderRows() {
  const rows = filteredRegistrations();
  document.getElementById('org-count').textContent =
    rows.length === registrations.length
      ? 'Zobrazeno všech ' + rows.length + ' přihlášek.'
      : 'Zobrazeno ' + rows.length + ' z ' + registrations.length + ' přihlášek (export stáhne jen zobrazené).';

  rowsEl.textContent = '';
  if (rows.length === 0) {
    const tr = el('tr');
    const td = el('td', registrations.length ? 'Filtru neodpovídá žádná přihláška.' : 'Zatím žádné přihlášky.', 'org-empty');
    td.colSpan = 11;
    tr.appendChild(td);
    rowsEl.appendChild(tr);
    return;
  }

  rows.forEach((r) => {
    const tr = el('tr');

    tr.appendChild(el('td', fullName(r), 'org-name'));
    tr.appendChild(detailCell(accountOfRegistration(r)));

    const payTd = el('td');
    payTd.appendChild(createPaymentButton(r));
    tr.appendChild(payTd);

    tr.appendChild(contactCell(r));

    tr.appendChild(el('td', CATEGORY_LABELS[r.category] || r.category));

    const team = el('td', r.team_name || '–');
    if (r.is_captain) team.appendChild(el('span', 'kapitán', 'org-badge'));
    tr.appendChild(team);

    tr.appendChild(el('td', EXPERIENCE_LABELS[r.experience] || '–'));
    tr.appendChild(el('td', r.interested_in_food ? 'ano' : '–', 'org-center'));
    tr.appendChild(el('td', r.interested_in_sleepover ? 'ano' : '–', 'org-center'));
    tr.appendChild(el('td', r.note || '', 'org-note'));
    tr.appendChild(el('td', formatDate(r.registered_at), 'org-date'));


    rowsEl.appendChild(tr);
  });
}

function renderTeams() {
  const teams = new Map();
  registrations.forEach((r) => {
    if (!r.team_id) return;
    if (!teams.has(r.team_id)) teams.set(r.team_id, { name: r.team_name, members: [] });
    teams.get(r.team_id).members.push(r);
  });

  const wrap = document.getElementById('org-teams');
  wrap.textContent = '';
  if (teams.size === 0) {
    wrap.appendChild(el('p', 'Zatím žádné týmy.', 'org-muted'));
    return;
  }

  [...teams.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'cs'))
    .forEach((team) => {
      const card = el('div', null, 'card org-team');
      const head = el('h3', null, 'org-team-name');
      head.appendChild(el('span', team.name));
      head.appendChild(el('span', team.members.length + ' ' + (team.members.length === 1 ? 'člen' : team.members.length < 5 ? 'členové' : 'členů'), 'org-muted'));
      card.appendChild(head);
      if (!team.members.some((m) => m.is_captain)) {
        card.appendChild(el('p', 'Kapitán už v týmu není přihlášený.', 'org-warning'));
      }
      const list = el('ul');
      team.members.forEach((m) => {
        const li = el('li', fullName(m));
        if (m.is_captain) li.appendChild(el('span', 'kapitán', 'org-badge'));
        const account = accountOfRegistration(m);
        if (account) li.appendChild(detailButton(account));
        list.appendChild(li);
      });
      card.appendChild(list);
      wrap.appendChild(card);
    });
}

function renderIncomplete() {
  const body = document.getElementById('org-incomplete-rows');
  body.textContent = '';
  if (incompleteAccounts.length === 0) {
    const tr = el('tr');
    const td = el('td', 'Žádné nedokončené přihlášky.', 'org-empty');
    td.colSpan = 6;
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }

  incompleteAccounts.forEach((a) => {
    // Chyba v jednom řádku (podivná data) nesmí zastavit zbytek přehledu.
    try {
      body.appendChild(incompleteRow(a));
    } catch (err) {
      console.error(err);
    }
  });
}

function incompleteRow(a) {
  const tr = el('tr');
  tr.appendChild(el('td', fullName(a), 'org-name'));
  tr.appendChild(detailCell(accounts.find((x) => x.profile_id === a.profile_id)));

  const status = incompleteStatus(a);
  const statusTd = el('td');
  statusTd.appendChild(el('span', status.label, 'org-status ' + status.cls));
  tr.appendChild(statusTd);

  tr.appendChild(contactCell(a));

  tr.appendChild(el('td', describePending(a.pending_registration) || '–', 'org-note'));
  tr.appendChild(el('td', formatDate(a.account_created_at), 'org-date'));
  return tr;
}

function renderAll() {
  renderStats();
  renderRows();
  renderIncomplete();
  renderTeams();
  renderUsers();
  renderTrios();
  renderGames();
  if (detailEl.open) renderDetail();
}

// Záznamy, jejichž platba se právě ukládá (registration_id).
const savingPayments = new Set();

// Tlačítka platby téže přihlášky: v tabulce a v otevřeném detailu. Hledají
// se vždy znovu — během ukládání se tabulka i detail mohly překreslit.
function paymentButtons(r, root = document) {
  return [...root.querySelectorAll('.org-pay')].filter((b) => b.dataset.regId === r.registration_id);
}

// Chyba se ukáže přímo u tlačítka, na které se kliklo (hláška nahoře nad
// záložkami by u dlouhé tabulky byla mimo obrazovku). Po úspěchu se mění jen
// tlačítka, ne celá tabulka — focus klávesnice zůstane, kde byl.
async function togglePayment(r, btn) {
  if (savingPayments.has(r.registration_id)) return;
  const root = detailEl.contains(btn) ? detailEl : rowsEl;
  btn.parentElement.querySelector('.org-row-error')?.remove();
  const next = r.payment_status === 'paid' ? 'unpaid' : 'paid';
  // Vypnuté tlačítko prohlížeč odfokusuje — po uložení focus vrátíme.
  const hadFocus = document.activeElement === btn;
  savingPayments.add(r.registration_id);
  paymentButtons(r).forEach((b) => { b.disabled = true; });
  let error;
  try {
    ({ error } = await supabaseClient.rpc('organizer_set_payment_status', {
      p_registration_id: r.registration_id,
      p_status: next,
    }));
  } catch (err) {
    error = err;
  }
  savingPayments.delete(r.registration_id);
  if (!error) {
    r.payment_status = next;
    // Obnovit mezitím mohlo načíst nové záznamy — upravit i ten aktuální.
    const fresh = registrations.find((x) => x.registration_id === r.registration_id);
    if (fresh) fresh.payment_status = next;
  }
  paymentButtons(r).forEach((b) => {
    b.disabled = false;
    b.textContent = PAYMENT_LABELS[r.payment_status];
    b.setAttribute('aria-label', paymentAriaLabel(r));
    b.className = 'org-pay ' + r.payment_status;
  });
  const current = paymentButtons(r, root)[0];
  if (error) {
    const msg = el('span', 'Neuloženo. ' + translateDbError(error), 'org-row-error');
    msg.setAttribute('role', 'alert');
    current?.parentElement.appendChild(msg);
    current?.focus();
    return;
  }
  const active = document.activeElement;
  if (hadFocus && current && (!active || active === document.body || active === detailEl)) current.focus();
  renderStats();
  await refreshAccounts(); // kdo a kdy platbu změnil (detail)
}

// ─── Uživatelé ───
const usersSearchEl = document.getElementById('users-search');
const usersFilterEl = document.getElementById('users-filter');
const usersMessageEl = document.getElementById('users-message');

// Načte účty. Samostatná chyba: když selže jen tohle, přihlášky a platby
// musí fungovat dál. Starší odpověď nesmí přepsat novější.
let accountsRequest = 0;
async function fetchAccounts() {
  const request = ++accountsRequest;
  let data, error;
  try {
    ({ data, error } = await supabaseClient.rpc('organizer_accounts', { p_event_year: EVENT_YEAR }));
  } catch (err) {
    error = err;
  }
  if (request !== accountsRequest) return;
  if (error) {
    FormErrors.form(usersMessageEl, 'Uživatele se nepodařilo načíst. ' + translateDbError(error));
  } else {
    usersMessageEl.className = 'form-message';
    accounts = data || [];
  }
  // Bez dat neukazovat prázdnou tabulku — vypadala by jako „žádné účty“.
  document.getElementById('users-content').hidden = !accounts.length && !!error;
}

async function refreshAccounts() {
  await fetchAccounts();
  renderUsers();
  if (detailEl.open) renderDetail();
}

// Role, trojice a hry spolu souvisí (odebrání role uvolní trojice i hry,
// obojí je vidět v detailu) — po změně obnovit všechno.
async function refreshStorytellers() {
  await Promise.all([fetchAccounts(), fetchTrios(), fetchGames()]);
  renderUsers();
  renderTrios();
  renderGames();
  if (trioEditorEl.open) renderTrioOptions();
  if (detailEl.open) renderDetail();
}

function accountStatus(a) {
  if (a.registration_id) return CATEGORY_LABELS[a.category] || a.category;
  return a.email_confirmed ? 'Bez přihlášky' : 'Nepotvrzený e-mail';
}

function roleLabels(a) {
  return [
    a.is_organizer && 'organizátor',
    a.runs_tournament && 'vypravěč turnaje',
    a.runs_program && 'vypravěč programu',
  ].filter(Boolean);
}

function filteredAccounts() {
  const q = normalizeSearch(usersSearchEl.value.trim());
  const qCompact = q.replace(/\s+/g, '');
  const filter = usersFilterEl.value;
  return accounts.filter((a) => {
    if (filter === 'tournament' && !a.runs_tournament) return false;
    if (filter === 'program' && !a.runs_program) return false;
    if (filter === 'unregistered' && a.registration_id) return false;
    return matchesSearch([fullName(a), a.nickname, a.email, a.phone, a.team_name], q, qCompact);
  });
}

function renderUsers() {
  const rows = filteredAccounts();
  document.getElementById('users-count').textContent = 'Zobrazeno ' + rows.length + ' z ' + accounts.length + ' účtů.';
  const body = document.getElementById('users-rows');
  body.textContent = '';
  if (rows.length === 0) {
    const tr = el('tr');
    const td = el('td', accounts.length ? 'Filtru neodpovídá žádný účet.' : 'Zatím žádné účty.', 'org-empty');
    td.colSpan = 7;
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  rows.forEach((a) => {
    const tr = el('tr');
    const name = el('td', fullName(a), 'org-name');
    if (a.nickname) name.appendChild(el('span', a.nickname, 'org-nick'));
    tr.appendChild(name);
    tr.appendChild(detailCell(a));
    const roles = el('td', null, 'org-roles');
    roles.append(...roleLabels(a).map((label) => el('span', label, 'org-badge')));
    tr.appendChild(roles);
    tr.appendChild(contactCell(a));
    tr.appendChild(el('td', accountStatus(a)));
    tr.appendChild(el('td', a.team_name || '–'));
    tr.appendChild(el('td', formatDate(a.account_created_at), 'org-date'));
    body.appendChild(tr);
  });
}

// ─── Detail uživatele ───
const detailEl = document.getElementById('user-detail');
const detailTitleEl = document.getElementById('user-detail-title');
const detailBodyEl = document.getElementById('user-detail-body');
// Bloky turnaje. Časy jsou stejné jako v harmonogramu na turnaj.html —
// při změně upravit na obou místech.
const BLOCKS = [
  { key: 'friday', label: 'Pátek', round: '1. kolo', time: '19:00–23:00' },
  { key: 'saturday', label: 'Sobota', round: '2. kolo', time: '9:00–13:00' },
  { key: 'sunday', label: 'Neděle', round: 'Finále', time: '9:00–13:00' },
];
const BLOCK_LABELS = Object.fromEntries(BLOCKS.map((b) => [b.key, b.label]));

let detailId = null;
let savingRole = false;
// Výsledek poslední změny role v otevřeném detailu: { text, error }.
let roleMessage = null;

function openDetail(profileId) {
  detailId = profileId;
  roleMessage = null;
  renderDetail();
  detailEl.showModal();
  detailBodyEl.scrollTop = 0;
  detailTitleEl.focus();
  document.body.style.overflow = 'hidden'; // stránka pod oknem se neposouvá
}

detailEl.addEventListener('close', () => {
  document.body.style.overflow = '';
  // Tabulka se mohla mezitím překreslit, prohlížeč by focus neměl kam vrátit.
  const btn = [...document.querySelectorAll('[data-panel]:not([hidden]) [data-detail-id]')]
    .find((b) => b.dataset.detailId === detailId);
  btn?.focus();
  detailId = null;
  detailBodyEl.replaceChildren(); // ať v zavřeném okně nezůstávají cizí údaje
});
document.getElementById('user-detail-close').addEventListener('click', () => detailEl.close());
// Klik mimo okno (na tmavé pozadí dialogu) ho zavře.
detailEl.addEventListener('mousedown', (e) => {
  if (e.target === detailEl) detailEl.close();
});

function detailSection(title, ...content) {
  const section = el('section', null, 'org-detail-section');
  if (title) section.appendChild(el('h3', title));
  section.append(...content);
  return section;
}

function detailList(rows) {
  const dl = el('dl');
  rows.forEach(([label, value]) => {
    dl.appendChild(el('dt', label));
    const dd = el('dd');
    dd.append(value || '–');
    dl.appendChild(dd);
  });
  return dl;
}

function roleSwitch(a, role, label, hint, { checked, blocked }) {
  const row = el('label', null, 'org-switch-row');
  const text = el('span');
  text.appendChild(el('strong', label));
  text.appendChild(el('span', hint, 'org-muted'));
  const input = el('input', null, 'org-switch');
  input.type = 'checkbox';
  input.id = 'role-' + role;
  input.setAttribute('role', 'switch');
  input.checked = checked;
  input.disabled = savingRole || blocked;
  input.addEventListener('change', () => setStorytellerRole(a, role, input));
  row.append(text, input);
  return row;
}

function blockText(b) {
  return (BLOCK_LABELS[b.block] || b.block) + ' – ' + (b.team_name ? 'tým ' + b.team_name : 'zatím bez týmu');
}

function gameText(g) {
  return g.title + ' (' + (GAME_TYPE_LABELS[g.type] || g.type) + ', ' + formatGameTime(g) + (g.published === false ? ', skrytá' : '') + ')';
}

function renderDetail() {
  const a = accounts.find((x) => x.profile_id === detailId);
  if (!a) { // účet mezitím zmizel
    detailEl.close();
    return;
  }
  // Překreslení po uložení: zachovat focus a posun.
  const focusedId = detailBodyEl.contains(document.activeElement) ? document.activeElement.id : '';
  const scrollTop = detailBodyEl.scrollTop;

  detailTitleEl.textContent = a.nickname || fullName(a);
  const [mail, tel] = contactLinks(a);
  const sections = [detailSection('', detailList([
    ['Jméno', fullName(a)],
    ['Přezdívka', a.nickname],
    ['E-mail', mail],
    ['Telefon', tel],
    ['Účet založen', formatDate(a.account_created_at) + (a.email_confirmed ? '' : ' (nepotvrzený e-mail)')],
    ...(a.is_organizer ? [['Oprávnění', 'organizátor']] : []),
  ]))];

  // Vypravěč turnaje nesmí hrát turnaj (hlídá i databáze).
  const blocked = !a.runs_tournament && !!a.team_name;
  const roles = detailSection('Role vypravěče',
    roleSwitch(a, 'tournament', 'Vede turnaj',
      blocked ? 'Hraje v týmu „' + a.team_name + '“. Roli může dostat, až tým opustí.' : 'Může být v trojici vypravěčů. Nesmí hrát turnaj v týmu.',
      { checked: a.runs_tournament, blocked }),
    roleSwitch(a, 'program', 'Vede doprovodný program', 'Může vést hry doprovodného programu.',
      { checked: a.runs_program, blocked: false }));
  if (roleMessage) {
    const msg = el('div');
    roles.appendChild(msg);
    if (roleMessage.error) FormErrors.form(msg, roleMessage.text);
    else FormErrors.success(msg, roleMessage.text);
  }
  sections.push(roles);

  const leads = [...a.blocks.map(blockText), ...a.games.map(gameText)];
  if (leads.length || a.runs_tournament || a.runs_program) {
    const list = el('ul');
    list.append(...leads.map((text) => el('li', text)));
    sections.push(detailSection('Vede (' + leads.length + ')', leads.length ? list : el('p', 'Zatím nemá přidělený blok ani hru.', 'org-muted')));
  }

  if (a.registration_id) {
    sections.push(detailSection('Přihláška', detailList([
      ['Kategorie', CATEGORY_LABELS[a.category] || a.category],
      ['Tým', a.team_name && a.team_name + (a.is_captain ? ' (kapitán)' : '')],
      ['Zkušenosti', EXPERIENCE_LABELS[a.experience]],
      ['Strava', a.interested_in_food ? 'ano' : 'ne'],
      ['Přespání', a.interested_in_sleepover ? 'ano' : 'ne'],
      ['Poznámka', a.note],
      ['Odesláno', formatDate(a.registered_at)],
    ])));
    const r = registrations.find((x) => x.registration_id === a.registration_id);
    const pay = el('div');
    if (r) {
      const btn = createPaymentButton(r);
      btn.id = 'detail-pay';
      pay.appendChild(btn);
    } else {
      pay.appendChild(el('span', PAYMENT_LABELS[a.payment_status]));
    }
    const payment = detailSection('Platba', pay);
    if (a.payment_updated_at) {
      payment.appendChild(el('p', 'Naposledy změněno ' + formatDate(a.payment_updated_at) + (a.payment_updated_by ? ', ' + a.payment_updated_by : ''), 'org-muted'));
    }
    sections.push(payment);
  } else {
    sections.push(detailSection('Přihláška', el('p', 'Na tento ročník nemá přihlášku.', 'org-muted')));
  }

  detailBodyEl.replaceChildren(...sections);
  detailBodyEl.scrollTop = scrollTop;
  if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
}

async function setStorytellerRole(a, role, input) {
  const enabled = input.checked;
  const leads = role === 'tournament' ? a.blocks.map(blockText) : a.games.map(gameText);
  if (!enabled && leads.length && !confirm(
    'Odebrat roli? ' + fullName(a) + ' zároveň přestane vést:\n\n' + leads.map((t) => '• ' + t).join('\n')
    + '\n\nVypravěč tam pak bude „zatím neurčený“.'
  )) {
    input.checked = true;
    return;
  }

  savingRole = true;
  roleMessage = null;
  detailBodyEl.querySelectorAll('.org-switch').forEach((s) => { s.disabled = true; });
  let error;
  try {
    ({ error } = await supabaseClient.rpc('organizer_set_storyteller_role', {
      p_profile_id: a.profile_id,
      p_event_year: EVENT_YEAR,
      p_role: role,
      p_enabled: enabled,
      p_release: !enabled && leads.length > 0,
    }));
  } catch (err) {
    error = err;
  }
  savingRole = false;

  const message = error
    ? { error: true, text: 'Neuloženo. ' + translateDbError(error) }
    : { error: false, text: enabled ? 'Role přidělena.' : 'Role odebrána.' };
  if (!error) {
    // Hned i bez nového načtení (to se může nepovést).
    const current = accounts.find((x) => x.profile_id === a.profile_id);
    if (current) {
      current[role === 'tournament' ? 'runs_tournament' : 'runs_program'] = enabled;
      if (!enabled) current[role === 'tournament' ? 'blocks' : 'games'] = [];
    }
  }
  if (detailId === a.profile_id) {
    roleMessage = message;
    renderUsers();
    renderDetail();
    document.getElementById(input.id)?.focus({ preventScroll: true });
  } else {
    // Detail mezitím zavřený nebo otevřený u někoho jiného.
    renderUsers();
    if (detailEl.open) renderDetail();
    if (error) FormErrors.form(messageEl, fullName(a) + ': ' + message.text);
  }
  await refreshStorytellers();
}

// ─── Trojice vypravěčů ───
const triosMessageEl = document.getElementById('trios-message');
const triosResultEl = document.getElementById('trios-result');
const trioEditorEl = document.getElementById('trio-editor');
const trioTitleEl = document.getElementById('trio-editor-title');
const trioFormEl = document.getElementById('trio-form');
const trioEditorMessageEl = document.getElementById('trio-editor-message');
const trioSaveBtn = document.getElementById('trio-save');
const NO_STORYTELLER = 'zatím neurčený';

// Stejně jako fetchAccounts: samostatná chyba, zbytek administrace běží dál.
let triosRequest = 0;
let triosError = null;
async function fetchTrios() {
  const request = ++triosRequest;
  let data, error;
  try {
    ({ data, error } = await supabaseClient.rpc('organizer_trios', { p_event_year: EVENT_YEAR }));
  } catch (err) {
    error = err;
  }
  if (request !== triosRequest) return;
  triosError = error ? translateDbError(error) : null;
  if (!error) trios = data || [];
}

function accountById(id) {
  return accounts.find((a) => a.profile_id === id) || null;
}

// Jméno a příjmení, v závorce přezdívka — ať se lidé nepletou.
function storytellerLabel(a) {
  if (!a) return 'neznámý účet';
  return fullName(a) + (a.nickname ? ' (' + a.nickname + ')' : '');
}

function isCompleteTrio(t) {
  return BLOCKS.every((b) => t[b.key + '_id']);
}

// „Jan Novák, zatím neurčený, Eva Malá“ — do potvrzení a popisků tlačítek.
function trioText(t) {
  return BLOCKS.map((b) => {
    const id = t[b.key + '_id'];
    return id ? storytellerLabel(accountById(id)) : NO_STORYTELLER;
  }).join(', ');
}

function teamsWithoutTrio() {
  const taken = new Set(trios.map((t) => t.team_id).filter(Boolean));
  const teams = new Map();
  registrations.forEach((r) => {
    if (r.team_id && !taken.has(r.team_id)) teams.set(r.team_id, r.team_name);
  });
  return [...teams.values()].sort((a, b) => a.localeCompare(b, 'cs'));
}

function tournamentStorytellers() {
  return sortedByName(accounts.filter((a) => a.runs_tournament));
}

function sortedByName(list) {
  return list
    .sort((a, b) => a.last_name.localeCompare(b.last_name, 'cs') || a.first_name.localeCompare(b.first_name, 'cs'));
}

function renderTriosHead() {
  const row = document.getElementById('trios-head');
  row.replaceChildren(...BLOCKS.map((b) => {
    const th = el('th', b.label);
    th.appendChild(el('span', b.round + ' · ' + b.time, 'org-block-time'));
    return th;
  }), el('th', 'Tým'), el('th', 'Akce'));
}

// Vypravěč s ikonou detailu. hasRole: má roli, kterou k tomu potřebuje?
function storytellerCell(id, hasRole, roleName) {
  const td = el('td');
  if (!id) {
    td.appendChild(el('span', NO_STORYTELLER, 'org-muted'));
    return td;
  }
  const account = accountById(id);
  const person = el('div', null, 'org-trio-person');
  person.appendChild(el('span', storytellerLabel(account)));
  if (account) person.appendChild(detailButton(account));
  td.appendChild(person);
  // Jen po ručním zásahu v Supabase — web při odebrání role trojici uvolní.
  if (account && !hasRole(account)) td.appendChild(el('p', 'Nemá roli „' + roleName + '“.', 'org-warning'));
  return td;
}

function trioButton(label, t, onClick) {
  const btn = el('button', label, 'btn-secondary');
  btn.type = 'button';
  btn.setAttribute('aria-label', label + ' trojici: ' + trioText(t));
  btn.addEventListener('click', () => onClick(btn));
  return btn;
}

function renderTrios() {
  const ready = !triosError && accounts.length > 0;
  // Po chybě nechat poslední načtená data, jen když nějaká jsou.
  document.getElementById('trios-content').hidden = !ready && !(trios.length && accounts.length);
  if (ready) triosMessageEl.className = 'form-message';
  else FormErrors.form(triosMessageEl, 'Trojice se nepodařilo načíst. ' + (triosError || 'Chybí seznam uživatelů.'));

  const teams = teamsWithoutTrio();
  const stats = document.getElementById('trios-stats');
  stats.replaceChildren(...[
    ['Volné', trios.filter((t) => !t.team_id && isCompleteTrio(t)).length],
    ['Obsazené', trios.filter((t) => t.team_id).length],
    ['Rozpracované', trios.filter((t) => !t.team_id && !isCompleteTrio(t)).length],
    ['Týmů bez trojice', teams.length],
  ].map(([label, value]) => {
    const tile = el('div', null, 'org-stat');
    tile.append(el('span', String(value), 'org-stat-value'), el('span', label, 'org-stat-label'));
    return tile;
  }));

  const body = document.getElementById('trios-rows');
  body.textContent = '';
  if (trios.length === 0) {
    const tr = el('tr');
    const td = el('td', 'Zatím žádné trojice.', 'org-empty');
    td.colSpan = BLOCKS.length + 2;
    tr.appendChild(td);
    body.appendChild(tr);
  }
  trios.forEach((t) => {
    const tr = el('tr');
    tr.append(...BLOCKS.map((b) => storytellerCell(t[b.key + '_id'], (a) => a.runs_tournament, 'Vede turnaj')));

    const team = el('td');
    if (t.team_id) {
      team.appendChild(el('strong', t.team_name));
      if (!isCompleteTrio(t)) team.appendChild(el('p', 'Chybí vypravěč.', 'org-warning'));
    } else {
      team.appendChild(el('span', isCompleteTrio(t) ? 'volná' : 'rozpracovaná', 'org-status muted'));
    }
    tr.appendChild(team);

    const actions = el('div', null, 'org-trio-actions');
    const edit = trioButton('Upravit', t, () => openTrioEditor(t));
    edit.dataset.trioEdit = t.id;
    actions.append(edit, t.team_id ? trioButton('Uvolnit', t, (btn) => releaseTrio(t, btn)) : trioButton('Smazat', t, (btn) => deleteTrio(t, btn)));
    const actionsTd = el('td');
    actionsTd.appendChild(actions);
    tr.appendChild(actionsTd);
    body.appendChild(tr);
  });

  const teamsEl = document.getElementById('trios-teams');
  teamsEl.replaceChildren(...(teams.length ? teams.map((name) => el('li', name)) : [el('li', 'Všechny týmy mají trojici.', 'org-muted')]));

  const available = tournamentStorytellers()
    .map((a) => ({ a, led: BLOCKS.filter((b) => trios.some((t) => t[b.key + '_id'] === a.profile_id)) }))
    .filter(({ led }) => led.length < BLOCKS.length);
  document.getElementById('trios-available').replaceChildren(...(available.length ? available.map(({ a, led }) => {
    const li = el('li');
    const free = BLOCKS.filter((b) => !led.includes(b)).map((b) => b.label.toLowerCase()).join(', ');
    li.append(el('span', storytellerLabel(a) + ' – volno: ' + free + (led.length ? '; vede: ' + led.map((b) => b.label.toLowerCase()).join(', ') : '')), detailButton(a));
    return li;
  }) : [el('li', 'Nikdo.', 'org-muted')]));
}

// Uvolnění / smazání: potvrdit, provést, obnovit. Chyba i úspěch nad tabulkou.
async function changeTrio(rpc, t, btn, question, done) {
  if (!confirm(question)) return;
  FormErrors.busy(btn, true);
  let error;
  try {
    ({ error } = await supabaseClient.rpc(rpc, { p_trio_id: t.id, p_version: t.version }));
  } catch (err) {
    error = err;
  }
  await refreshStorytellers(); // i po chybě — trojice se mohla mezitím změnit
  if (error) FormErrors.form(triosResultEl, translateDbError(error));
  else FormErrors.success(triosResultEl, done);
  // Tlačítko překreslením zmizelo — focus na úpravu téže trojice, jinak na novou.
  focusTrioButton(t.id);
}

function releaseTrio(t, btn) {
  return changeTrio('organizer_release_trio', t, btn,
    'Odebrat trojici týmu „' + t.team_name + '“? Tým bude muset vybrat jinou a tuhle si může vzít kdokoli.',
    'Trojice je uvolněná.');
}

function deleteTrio(t, btn) {
  return changeTrio('organizer_delete_trio', t, btn, 'Smazat trojici ' + trioText(t) + '?', 'Trojice je smazaná.');
}

function focusTrioButton(trioId) {
  const btn = [...document.querySelectorAll('[data-trio-edit]')].find((b) => b.dataset.trioEdit === trioId)
    || document.getElementById('trio-new-btn');
  btn.focus();
}

// ── Okno Nová trojice / Upravit ──
// Trojice, jak vypadala při otevření (null = nová). Ukládá se s její
// verzí: když se mezitím změnila, databáze uložení odmítne.
let editedTrio = null;

function trioSelect(block) {
  return document.getElementById('trio-' + block.key);
}

function openTrioEditor(t) {
  editedTrio = t;
  triosResultEl.className = 'form-message';
  trioEditorMessageEl.className = 'form-message';
  trioTitleEl.textContent = t ? 'Upravit trojici' : 'Nová trojice';
  const teamEl = document.getElementById('trio-editor-team');
  teamEl.hidden = !t?.team_id;
  teamEl.textContent = t?.team_id ? 'Trojici má tým „' + t.team_name + '“. Změnu uvidí v profilu, upozornění nedostane.' : '';
  document.getElementById('trio-fields').replaceChildren(...BLOCKS.map((b) => {
    const group = el('div', null, 'form-group');
    const label = el('label', b.label + ' (' + b.round + ', ' + b.time + ')');
    label.htmlFor = 'trio-' + b.key;
    const select = el('select');
    select.id = 'trio-' + b.key;
    select.addEventListener('change', () => {
      trioEditorMessageEl.className = 'form-message'; // výběr se opravuje
      renderTrioOptions();
    });
    group.append(label, select);
    return group;
  }));
  renderTrioOptions(t || {});
  trioEditorEl.showModal();
  trioTitleEl.focus();
  document.body.style.overflow = 'hidden';
}

// Naplní výběry. Nedostupné vypravěče ukáže zašedlé s důvodem. Bez
// parametru zachová, co je zrovna vybrané (změna výběru, obnovení dat).
function renderTrioOptions(initial) {
  const chosen = Object.fromEntries(BLOCKS.map((b) => [
    b.key,
    (initial ? initial[b.key + '_id'] : trioSelect(b).value) || '',
  ]));
  const storytellers = tournamentStorytellers();
  BLOCKS.forEach((b) => {
    const key = b.key + '_id';
    const options = [new Option(NO_STORYTELLER, '')];
    // Vybraný (nebo původní) vypravěč v nabídce zůstane, i když roli nemá.
    const extra = [...new Set([chosen[b.key], editedTrio?.[key]])]
      .filter((id) => id && !storytellers.some((a) => a.profile_id === id));
    [...extra.map((id) => ({ id, account: accountById(id), noRole: true })),
      ...storytellers.map((a) => ({ id: a.profile_id, account: a }))].forEach(({ id, account, noRole }) => {
      const other = trios.find((t) => t.id !== editedTrio?.id && t[key] === id);
      const sameTrio = BLOCKS.find((x) => x !== b && chosen[x.key] === id);
      let reason = '';
      if (other) reason = other.team_name ? 'vede tým ' + other.team_name : 'je v jiné trojici';
      else if (sameTrio) reason = 'vybraný na blok ' + sameTrio.label.toLowerCase();
      else if (noRole) reason = 'nemá roli „Vede turnaj“';
      const option = new Option(storytellerLabel(account) + (reason ? ' – ' + reason : ''), id);
      option.disabled = !!(other || sameTrio) && chosen[b.key] !== id;
      options.push(option);
    });
    const select = trioSelect(b);
    select.replaceChildren(...options);
    select.value = chosen[b.key];
  });
}

async function saveTrio(e) {
  e.preventDefault();
  if (trioSaveBtn.disabled) return;
  const t = editedTrio;
  const ids = Object.fromEntries(BLOCKS.map((b) => [b.key, trioSelect(b).value || null]));
  trioEditorMessageEl.className = 'form-message';
  if (!BLOCKS.some((b) => ids[b.key])) {
    FormErrors.form(trioEditorMessageEl, 'Vyberte aspoň jednoho vypravěče.' + (t ? ' Celou trojici můžete smazat v rozpisu.' : ''));
    return;
  }
  if (t && BLOCKS.every((b) => ids[b.key] === t[b.key + '_id'])) { // beze změny
    trioEditorEl.close();
    return;
  }
  if (t?.team_id && !confirm('Trojici má tým „' + t.team_name + '“. Opravdu mu změnit vypravěče?')) return;

  FormErrors.busy(trioSaveBtn, true);
  let error;
  try {
    ({ error } = await supabaseClient.rpc('organizer_save_trio', {
      p_event_year: EVENT_YEAR,
      p_trio_id: t ? t.id : null,
      p_version: t ? t.version : null,
      p_friday_id: ids.friday,
      p_saturday_id: ids.saturday,
      p_sunday_id: ids.sunday,
    }));
  } catch (err) {
    error = err;
  }
  await refreshStorytellers(); // i po chybě — ať nabídka odpovídá skutečnosti
  FormErrors.busy(trioSaveBtn, false);

  const stillOpen = trioEditorEl.open && editedTrio === t;
  if (error) {
    // Trojice se od otevření okna změnila: další uložení by odmítla taky.
    const changed = t && trios.find((x) => x.id === t.id)?.version !== t.version;
    const text = 'Neuloženo. ' + translateDbError(error)
      + (changed && stillOpen ? ' Zavřete toto okno a úpravu otevřete znovu.' : '');
    // Výběr v okně zůstává. Zavřené okno → hláška nad rozpisem.
    FormErrors.form(stillOpen ? trioEditorMessageEl : triosResultEl, text);
    return;
  }
  FormErrors.success(triosResultEl, t ? 'Trojice je uložená.' : 'Trojice je vytvořená.');
  if (stillOpen) trioEditorEl.close();
}

trioFormEl.addEventListener('submit', saveTrio);
trioEditorEl.addEventListener('close', () => {
  document.body.style.overflow = '';
  focusTrioButton(editedTrio?.id);
});
document.getElementById('trio-editor-close').addEventListener('click', () => trioEditorEl.close());
document.getElementById('trio-cancel').addEventListener('click', () => trioEditorEl.close());
document.getElementById('trio-new-btn').addEventListener('click', () => openTrioEditor(null));
renderTriosHead();

// ─── Doprovodný program ───
const gamesMessageEl = document.getElementById('games-message');
const gamesResultEl = document.getElementById('games-result');
const gamesSearchEl = document.getElementById('games-search');
const gamesStateEl = document.getElementById('games-filter-state');
const gamesTypeEl = document.getElementById('games-filter-type');
const gameEditorEl = document.getElementById('game-editor');
const gameTitleEl = document.getElementById('game-editor-title');
const gameFormEl = document.getElementById('game-form');
const gameEditorMessageEl = document.getElementById('game-editor-message');
const gameSaveBtn = document.getElementById('game-save');

// Obvyklé termíny programu — rychlá volba v okně. Jiný se zadá ručně.
const GAME_SLOTS = [
  { day: 'saturday', from: '14:00', to: '18:00' },
  { day: 'saturday', from: '19:00', to: '23:00' },
];

// Pole formuláře; klíče = hint chyb z organizer_save_game.
const GAME_FIELDS = {
  title: document.getElementById('game-title'),
  type: document.getElementById('game-type'),
  description: document.getElementById('game-description'),
  time: document.getElementById('game-term'),
  storyteller: document.getElementById('game-storyteller'),
  capacity: document.getElementById('game-capacity'),
};
const gameDayEl = document.getElementById('game-day');
const gameFromEl = document.getElementById('game-from');
const gameToEl = document.getElementById('game-to');
const gamePublishedEl = document.getElementById('game-published');

// Stejně jako fetchTrios: samostatná chyba, zbytek administrace běží dál.
let gamesRequest = 0;
let gamesError = null;
async function fetchGames() {
  const request = ++gamesRequest;
  let data, error;
  try {
    ({ data, error } = await supabaseClient.rpc('organizer_games', { p_event_year: EVENT_YEAR }));
  } catch (err) {
    error = err;
  }
  if (request !== gamesRequest) return;
  gamesError = error ? translateDbError(error) : null;
  if (!error) games = data || [];
}

function filteredGames() {
  const q = normalizeSearch(gamesSearchEl.value.trim());
  const qCompact = q.replace(/\s+/g, '');
  const state = gamesStateEl.value;
  return games.filter((g) => {
    if (state === 'published' && !g.published) return false;
    if (state === 'hidden' && g.published) return false;
    if (state === 'no-storyteller' && g.storyteller_id) return false;
    if (state === 'no-time' && g.starts_at) return false;
    if (gamesTypeEl.value && g.type !== gamesTypeEl.value) return false;
    const account = accountById(g.storyteller_id);
    return matchesSearch([g.title, account && storytellerLabel(account)], q, qCompact);
  });
}

function gameButton(label, g, onClick) {
  const btn = el('button', label, 'btn-secondary');
  btn.type = 'button';
  btn.setAttribute('aria-label', label + ': ' + g.title + ', ' + formatGameTime(g));
  btn.addEventListener('click', () => onClick(btn));
  return btn;
}

function renderGames() {
  const ready = !gamesError && accounts.length > 0;
  // Po chybě nechat poslední načtená data, jen když nějaká jsou.
  document.getElementById('games-content').hidden = !ready && !(games.length && accounts.length);
  if (ready) gamesMessageEl.className = 'form-message';
  else FormErrors.form(gamesMessageEl, 'Hry se nepodařilo načíst. ' + (gamesError || 'Chybí seznam uživatelů.'));

  const published = games.filter((g) => g.published);
  const sum = (key) => published.reduce((total, g) => total + g[key], 0);
  document.getElementById('games-stats').replaceChildren(...[
    ['Zveřejněné', published.length],
    ['Skryté', games.length - published.length],
    ['Bez vypravěče', games.filter((g) => !g.storyteller_id).length],
    ['Bez termínu', games.filter((g) => !g.starts_at).length],
    ['Obsazená místa', sum('taken') + ' / ' + sum('capacity')],
  ].map(([label, value]) => {
    const tile = el('div', null, 'org-stat');
    tile.append(el('span', String(value), 'org-stat-value'), el('span', label, 'org-stat-label'));
    return tile;
  }));

  const rows = filteredGames();
  document.getElementById('games-count').textContent = games.length ? 'Zobrazeno ' + rows.length + ' z ' + games.length + ' her.' : '';
  const body = document.getElementById('games-rows');
  body.textContent = '';
  if (rows.length === 0) {
    const tr = el('tr');
    const td = el('td', games.length ? 'Filtru neodpovídá žádná hra.' : 'Zatím žádné hry.', 'org-empty');
    td.colSpan = 6;
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  rows.forEach((g) => {
    const tr = el('tr');
    const name = el('td', null, 'org-game-name');
    name.append(el('strong', g.title), el('span', GAME_TYPE_LABELS[g.type] || g.type, 'org-nick'));
    tr.appendChild(name);
    tr.appendChild(el('td', formatGameTime(g), g.starts_at ? '' : 'org-muted'));
    tr.appendChild(storytellerCell(g.storyteller_id, (a) => a.runs_program, 'Vede doprovodný program'));
    tr.appendChild(el('td', g.taken + ' / ' + g.capacity));
    const state = el('td');
    state.appendChild(el('span', g.published ? 'zveřejněná' : 'skrytá', 'org-status ' + (g.published ? 'ok' : 'muted')));
    tr.appendChild(state);

    const actions = el('div', null, 'org-trio-actions');
    const edit = gameButton('Upravit', g, () => openGameEditor(g));
    edit.dataset.gameEdit = g.id;
    actions.append(edit, gameButton('Kopírovat', g, () => openGameEditor(g, { copy: true })), gameButton('Smazat', g, (btn) => deleteGame(g, btn)));
    const actionsTd = el('td');
    actionsTd.appendChild(actions);
    tr.appendChild(actionsTd);
    body.appendChild(tr);
  });
}

function focusGameButton(gameId) {
  const btn = [...document.querySelectorAll('[data-game-edit]')].find((b) => b.dataset.gameEdit === gameId)
    || document.getElementById('game-new-btn');
  btn.focus();
}

async function deleteGame(g, btn) {
  if (g.taken > 0) {
    FormErrors.form(gamesResultEl, 'Hru „' + g.title + '“ nejde smazat, jsou na ni přihlášení hráči (' + g.taken + ').');
    return;
  }
  if (!confirm('Smazat hru „' + g.title + '“ (' + formatGameTime(g) + ')? Tento krok nejde vrátit.')) return;
  FormErrors.busy(btn, true);
  let error;
  try {
    ({ error } = await supabaseClient.rpc('organizer_delete_game', { p_game_id: g.id, p_version: g.version }));
  } catch (err) {
    error = err;
  }
  await refreshStorytellers(); // i po chybě — hra se mohla mezitím změnit
  if (error) FormErrors.form(gamesResultEl, translateDbError(error));
  else FormErrors.success(gamesResultEl, 'Hra je smazaná.');
  focusGameButton(g.id);
}

// ── Okno Nová hra / Upravit ──
// Hra, jak vypadala při otevření (null = nová nebo kopie). Ukládá se s její
// verzí: když se mezitím změnila, databáze uložení odmítne.
let editedGame = null;
// Hodnoty formuláře po otevření — pozná neuložené změny.
let gameFormBefore = '';

function slotLabel(slot) {
  return formatGameTime({ starts_at: eventTime(slot.day, slot.from), ends_at: eventTime(slot.day, slot.to) });
}

function setupGameForm() {
  GAME_FIELDS.time.replaceChildren(
    new Option('čas upřesníme', ''),
    ...GAME_SLOTS.map((slot, i) => new Option(slotLabel(slot), 'slot-' + i)),
    new Option('Jiný termín…', 'custom'),
  );
  gameDayEl.replaceChildren(...EVENT_DAYS.map((d) => new Option(d.label, d.key)));
}

// Termín hry → výběr (obvyklý termín, jinak ruční zadání).
function fillGameTerm(g) {
  GAME_FIELDS.time.value = '';
  gameDayEl.value = 'saturday';
  gameFromEl.value = '';
  gameToEl.value = '';
  if (!g?.starts_at) return;
  const from = eventDateParts(g.starts_at);
  const to = eventDateParts(g.ends_at);
  const day = EVENT_DAYS.find((d) => d.date === from.date);
  const slot = GAME_SLOTS.findIndex((x) => x.day === day?.key && x.from === from.time && x.to === to.time);
  GAME_FIELDS.time.value = slot >= 0 ? 'slot-' + slot : 'custom';
  // Den mimo akci (ruční zásah v Supabase) zůstane nevybraný — je potřeba zvolit.
  gameDayEl.value = day ? day.key : '';
  gameFromEl.value = from.time;
  gameToEl.value = to.time;
}

// Zadaný termín: { start, end } (null = čas upřesníme), nebo { error, field }.
function readGameTerm() {
  const term = GAME_FIELDS.time.value;
  if (!term) return { start: null, end: null };
  if (term !== 'custom') {
    const slot = GAME_SLOTS[Number(term.slice('slot-'.length))];
    return { start: eventTime(slot.day, slot.from), end: eventTime(slot.day, slot.to) };
  }
  if (!gameDayEl.value) return { error: 'Vyberte den.', field: gameDayEl };
  if (!gameFromEl.value) return { error: 'Zadejte začátek.', field: gameFromEl };
  if (!gameToEl.value) return { error: 'Zadejte konec.', field: gameToEl };
  const start = eventTime(gameDayEl.value, gameFromEl.value);
  const end = eventTime(gameDayEl.value, gameToEl.value);
  if (end <= start) return { error: 'Konec musí být po začátku.', field: gameToEl };
  return { start, end };
}

// Nabídka vypravěčů. Současný v ní zůstane, i když mu role chybí.
function fillGameStorytellers(selectedId) {
  const list = sortedByName(accounts.filter((a) => a.runs_program));
  const options = [new Option(NO_STORYTELLER, '')];
  if (selectedId && !list.some((a) => a.profile_id === selectedId)) {
    options.push(new Option(storytellerLabel(accountById(selectedId)) + ' – nemá roli „Vede doprovodný program“', selectedId));
  }
  options.push(...list.map((a) => new Option(storytellerLabel(a), a.profile_id)));
  GAME_FIELDS.storyteller.replaceChildren(...options);
  GAME_FIELDS.storyteller.value = selectedId || '';
}

// Co vybraný vypravěč vede ve stejnou dobu: jiné hry a bloky turnaje.
// Navazující termíny (konec = začátek) kolize nejsou.
function gameCollisions() {
  const id = GAME_FIELDS.storyteller.value;
  const { start, end, error } = readGameTerm();
  if (!id || error || !start) return [];
  const overlaps = (from, to) => from < end && to > start;
  const otherGames = games.filter((g) => g.storyteller_id === id && g.id !== editedGame?.id && g.starts_at
    && overlaps(new Date(g.starts_at), new Date(g.ends_at)));
  const blocks = BLOCKS.filter((b) => {
    const [from, to] = b.time.split('–');
    return trios.some((t) => t[b.key + '_id'] === id) && overlaps(eventTime(b.key, from), eventTime(b.key, to));
  });
  return [
    ...otherGames.map((g) => 'hru „' + g.title + '“ (' + formatGameTime(g) + ')'),
    ...blocks.map((b) => 'turnaj (' + b.label + ' ' + b.time + ')'),
  ];
}

// Přepočítat, co na vybraných hodnotách závisí.
function updateGameForm() {
  document.getElementById('game-custom-time').hidden = GAME_FIELDS.time.value !== 'custom';
  const collisions = gameCollisions();
  const box = document.getElementById('game-collision');
  box.hidden = collisions.length === 0;
  box.textContent = collisions.length ? 'Vypravěč ve stejnou dobu vede ' + collisions.join(' a ') + '.' : '';
}

function gameFormState() {
  return JSON.stringify([...Object.values(GAME_FIELDS), gameDayEl, gameFromEl, gameToEl].map((f) => f.value).concat(gamePublishedEl.checked));
}

function openGameEditor(g, { copy = false } = {}) {
  editedGame = copy ? null : g;
  gamesResultEl.className = 'form-message';
  FormErrors.clear(gameFormEl, gameEditorMessageEl);
  gameTitleEl.textContent = copy ? 'Kopie hry' : g ? 'Upravit hru' : 'Nová hra';
  GAME_FIELDS.title.value = g?.title || '';
  GAME_FIELDS.type.value = g?.type || 'rpg';
  GAME_FIELDS.description.value = g?.description || '';
  GAME_FIELDS.capacity.value = g?.capacity || '';
  // Kopie: stejná hra v jiném termínu — skrytá, termín se vybere znovu.
  fillGameTerm(copy ? null : g);
  const keepStoryteller = g && (!copy || accountById(g.storyteller_id)?.runs_program);
  fillGameStorytellers(keepStoryteller ? g.storyteller_id : null);
  const locked = !copy && g?.published && g.taken > 0;
  gamePublishedEl.checked = !copy && !!g?.published;
  gamePublishedEl.disabled = locked;
  document.getElementById('game-published-hint').textContent = locked
    ? 'Nejde skrýt, jsou na ni přihlášení hráči (' + g.taken + ').'
    : 'Hráči ji uvidí v profilu v záložce Program.';
  updateGameForm();
  gameFormBefore = gameFormState();
  gameEditorEl.showModal();
  gameFormEl.scrollTop = 0;
  gameTitleEl.focus();
  document.body.style.overflow = 'hidden';
}

// Zavření bez uložení: na rozepsané změny se zeptat.
function requestCloseGameEditor() {
  if (gameSaveBtn.disabled) return; // právě se ukládá
  if (gameFormState() !== gameFormBefore && !confirm('Zavřít bez uložení? Změny se ztratí.')) return;
  gameEditorEl.close();
}

function validateGameForm() {
  if (!GAME_FIELDS.title.value.trim()) FormErrors.field(GAME_FIELDS.title, 'Zadejte název hry.');
  validateMaxLength(GAME_FIELDS.title, 100, 'Název');
  validateMaxLength(GAME_FIELDS.description, 2000, 'Popis');
  const term = readGameTerm();
  if (term.error) FormErrors.field(term.field, term.error);
  const capacity = Number(GAME_FIELDS.capacity.value);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
    FormErrors.field(GAME_FIELDS.capacity, 'Zadejte celé číslo od 1 do 100.');
  } else if (editedGame && capacity < editedGame.taken) {
    FormErrors.field(GAME_FIELDS.capacity, 'Na hru už je přihlášeno ' + editedGame.taken + ', kapacita nemůže být nižší.');
  }
  return !FormErrors.focusFirst(gameFormEl);
}

async function saveGame(e) {
  e.preventDefault();
  if (gameSaveBtn.disabled) return;
  FormErrors.clear(gameFormEl, gameEditorMessageEl);
  if (!validateGameForm()) return;
  const g = editedGame;
  if (g && gameFormState() === gameFormBefore) { // beze změny
    gameEditorEl.close();
    return;
  }
  const collisions = gameCollisions();
  if (collisions.length && !confirm('Vypravěč ve stejnou dobu vede ' + collisions.join(' a ') + '. Přesto uložit?')) return;

  const { start, end } = readGameTerm();
  FormErrors.busy(gameSaveBtn, true);
  let error;
  try {
    ({ error } = await supabaseClient.rpc('organizer_save_game', {
      p_event_year: EVENT_YEAR,
      p_game_id: g ? g.id : null,
      p_version: g ? g.version : null,
      p_type: GAME_FIELDS.type.value,
      p_title: GAME_FIELDS.title.value.trim(),
      p_description: GAME_FIELDS.description.value.trim() || null,
      p_capacity: Number(GAME_FIELDS.capacity.value),
      p_starts_at: start && start.toISOString(),
      p_ends_at: end && end.toISOString(),
      p_storyteller_id: GAME_FIELDS.storyteller.value || null,
      p_published: gamePublishedEl.checked,
    }));
  } catch (err) {
    error = err;
  }
  await refreshStorytellers(); // i po chybě — ať kolize a výpis odpovídají skutečnosti
  FormErrors.busy(gameSaveBtn, false);

  if (error) {
    updateGameForm();
    const field = GAME_FIELDS[dbErrorField(error)];
    if (field) {
      FormErrors.field(field, translateDbError(error));
      FormErrors.focusFirst(gameFormEl);
      return;
    }
    // Hra se od otevření okna změnila: další uložení by odmítla taky.
    const changed = g && games.find((x) => x.id === g.id)?.version !== g.version;
    FormErrors.form(gameEditorMessageEl, 'Neuloženo. ' + translateDbError(error)
      + (changed ? ' Zavřete toto okno a úpravu otevřete znovu.' : ''));
    return;
  }
  FormErrors.success(gamesResultEl, g ? 'Hra je uložená.' : 'Hra je vytvořená.');
  gameEditorEl.close();
}

setupGameForm();
gameFormEl.addEventListener('submit', saveGame);
gameFormEl.addEventListener('input', updateGameForm);
gameEditorEl.addEventListener('close', () => {
  document.body.style.overflow = '';
  focusGameButton(editedGame?.id);
});
// Escape: nejdřív dotaz na neuložené změny (událost cancel prohlížeč napodruhé
// zrušit nedovolí, proto i keydown).
gameEditorEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  requestCloseGameEditor();
});
gameEditorEl.addEventListener('cancel', (e) => {
  e.preventDefault();
  requestCloseGameEditor();
});
document.getElementById('game-editor-close').addEventListener('click', requestCloseGameEditor);
document.getElementById('game-cancel').addEventListener('click', requestCloseGameEditor);
document.getElementById('game-new-btn').addEventListener('click', () => openGameEditor(null));
gamesSearchEl.addEventListener('input', renderGames);
gamesStateEl.addEventListener('change', renderGames);
gamesTypeEl.addEventListener('change', renderGames);

let loadingRegistrations = false;

async function loadRegistrations() {
  if (loadingRegistrations) return; // dvojklik na Obnovit = jeden dotaz
  loadingRegistrations = true;
  const reloadBtn = document.getElementById('reload-btn');
  FormErrors.busy(reloadBtn, true);
  // Do prvního načtení jsou panely skryté (i při opakování po chybě).
  if (panelsEl.hidden) {
    subEl.textContent = 'Načítám přihlášky…';
    subEl.hidden = false;
  }
  const [regs, incomplete] = await Promise.all([
    supabaseClient.rpc('organizer_registrations', { p_event_year: EVENT_YEAR }),
    supabaseClient.rpc('organizer_incomplete_accounts', { p_event_year: EVENT_YEAR }),
    fetchAccounts(),
    fetchTrios(),
    fetchGames(),
  ]);
  loadingRegistrations = false;
  FormErrors.busy(reloadBtn, false);
  subEl.hidden = true;
  const error = regs.error || incomplete.error;
  if (error) {
    FormErrors.form(messageEl, 'Přihlášky se nepodařilo načíst. ' + translateDbError(error));
    return;
  }
  messageEl.className = 'form-message';
  registrations = regs.data || [];
  incompleteAccounts = incomplete.data || [];
  renderAll();
  panelsEl.hidden = false;
}

// ── Export CSV ──
// Středník a BOM, aby soubor rovnou správně otevřel český Excel
// (s čárkou by vše skončilo v jednom sloupci, bez BOM rozsypaná diakritika).
function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  // Ochrana proti CSV/formula injection: buňku začínající = + - @
  // by Excel vyhodnotil jako vzorec. Tabulátor na začátku to zastaví
  // a v buňce není vidět (týká se i telefonů začínajících na +).
  if (/^[=+\-@\t\r]/.test(s)) s = '\t' + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function downloadCsv(name, header, lines) {
  const csv = [header, ...lines].map((row) => row.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'fokusroll-' + name + '-' + EVENT_YEAR + '-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function exportIncompleteCsv() {
  const header = ['Jméno', 'Příjmení', 'E-mail', 'Telefon', 'Stav', 'Vyplněno při registraci', 'Účet založen'];
  const lines = incompleteAccounts.map((a) => [
    a.first_name,
    a.last_name,
    a.email,
    a.phone,
    incompleteStatus(a).label,
    describePending(a.pending_registration),
    formatDate(a.account_created_at),
  ]);
  downloadCsv('nedokoncene', header, lines);
}

function exportCsv() {
  const header = ['Jméno', 'Příjmení', 'E-mail', 'Telefon', 'Kategorie', 'Tým', 'Kapitán', 'Zkušenosti', 'Strava (objednaná)', 'Zájem o přespání', 'Poznámka', 'Platba', 'Registrováno'];
  const lines = filteredRegistrations().map((r) => [
    r.first_name,
    r.last_name,
    r.email,
    r.phone,
    CATEGORY_LABELS[r.category] || r.category,
    r.team_name || '',
    r.is_captain ? 'ano' : '',
    EXPERIENCE_LABELS[r.experience] || '',
    r.interested_in_food ? 'ano' : 'ne',
    r.interested_in_sleepover ? 'ano' : 'ne',
    r.note || '',
    PAYMENT_LABELS[r.payment_status],
    formatDate(r.registered_at),
  ]);
  downloadCsv('prihlasky', header, lines);
}

usersSearchEl.addEventListener('input', renderUsers);
usersFilterEl.addEventListener('change', renderUsers);
searchEl.addEventListener('input', renderRows);
categoryEl.addEventListener('change', renderRows);
paymentEl.addEventListener('change', renderRows);
document.getElementById('export-btn').addEventListener('click', exportCsv);
document.getElementById('export-incomplete-btn').addEventListener('click', exportIncompleteCsv);
document.getElementById('reload-btn').addEventListener('click', loadRegistrations);

const accessMessageEl = document.getElementById('access-message');

async function start() {
  const isOrganizer = await refreshOrganizerFlag();
  if (isOrganizer === null) {
    // Výpadek sítě není „nemáte oprávnění“ — nabídnout opakování.
    subEl.textContent = '';
    FormErrors.form(accessMessageEl, 'Oprávnění se nepodařilo ověřit. Zkontrolujte připojení k internetu a zkuste to znovu.', {
      label: 'Zkusit znovu',
      onClick: async (btn) => {
        FormErrors.busy(btn, true);
        await start();
      },
    });
    return;
  }
  accessMessageEl.className = 'form-message';
  accessMessageEl.textContent = '';
  if (!isOrganizer) {
    subEl.textContent = 'Tato stránka je jen pro organizátory. Pokud jím jste, požádejte o přidání oprávnění ke svému účtu.';
    return;
  }
  contentEl.hidden = false;
  document.getElementById('reload-btn').hidden = false;
  await loadRegistrations();
}

(async () => {
  if (!(await requireSession())) return;
  await start();
})();
