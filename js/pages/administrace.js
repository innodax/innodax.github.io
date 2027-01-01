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
const TABS = ['prehled', 'uzivatele', 'prihlasky', 'tymy'];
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
const BLOCK_LABELS = { friday: 'Pátek', saturday: 'Sobota', sunday: 'Neděle' };
const GAME_TYPE_LABELS = { rpg: 'RPG', larp: 'Larp' };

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
  return g.title + ' (' + (GAME_TYPE_LABELS[g.type] || g.type) + ')';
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
  await refreshAccounts();
}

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
