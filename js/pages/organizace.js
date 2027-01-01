// /organizace
// Popisky kategorií, zkušeností a plateb: CATEGORY_LABELS atd. z js/registration-flow.js.
const subEl = document.getElementById('page-sub');
const contentEl = document.getElementById('org-content');
const messageEl = document.getElementById('org-message');
const rowsEl = document.getElementById('org-rows');
const searchEl = document.getElementById('filter-search');
const categoryEl = document.getElementById('filter-category');
const paymentEl = document.getElementById('filter-payment');

let registrations = [];
let incompleteAccounts = [];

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
    if (!q) return true;
    return [fullName(r), r.email, r.phone, r.team_name, r.note].some((v) => {
      const text = normalizeSearch(v);
      return text.includes(q) || (qCompact && text.replace(/\s+/g, '').includes(qCompact));
    });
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
    td.colSpan = 10;
    tr.appendChild(td);
    rowsEl.appendChild(tr);
    return;
  }

  rows.forEach((r) => {
    const tr = el('tr');

    tr.appendChild(el('td', fullName(r), 'org-name'));

    const payTd = el('td');
    const payBtn = el('button', PAYMENT_LABELS[r.payment_status], 'org-pay ' + r.payment_status);
    payBtn.type = 'button';
    payBtn.title = 'Kliknutím přepnete stav platby';
    payBtn.setAttribute('aria-label', paymentAriaLabel(r));
    payBtn.dataset.regId = r.registration_id;
    // Ukládá se zrovna (tabulka se překreslila třeba při psaní do hledání):
    // tlačítko zůstane zablokované, jinak by druhý klik platbu vrátil.
    payBtn.disabled = savingPayments.has(r.registration_id);
    payBtn.addEventListener('click', () => togglePayment(r));
    payTd.appendChild(payBtn);
    tr.appendChild(payTd);

    const contact = el('td', null, 'org-contact');
    const mail = el('a', r.email);
    mail.href = 'mailto:' + r.email;
    const tel = el('a', formatPhone(r.phone));
    tel.href = 'tel:' + r.phone;
    contact.appendChild(mail);
    contact.appendChild(tel);
    tr.appendChild(contact);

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
    td.colSpan = 5;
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

  const status = incompleteStatus(a);
  const statusTd = el('td');
  statusTd.appendChild(el('span', status.label, 'org-status ' + status.cls));
  tr.appendChild(statusTd);

  const contact = el('td', null, 'org-contact');
  const mail = el('a', a.email);
  mail.href = 'mailto:' + a.email;
  const tel = el('a', formatPhone(a.phone));
  tel.href = 'tel:' + a.phone;
  contact.appendChild(mail);
  contact.appendChild(tel);
  tr.appendChild(contact);

  tr.appendChild(el('td', describePending(a.pending_registration) || '–', 'org-note'));
  tr.appendChild(el('td', formatDate(a.account_created_at), 'org-date'));
  return tr;
}

function renderAll() {
  renderStats();
  renderRows();
  renderIncomplete();
  renderTeams();
}

// Záznamy, jejichž platba se právě ukládá (registration_id).
const savingPayments = new Set();

// Aktuální tlačítko platby v tabulce — během ukládání se tabulka mohla
// překreslit (hledání, filtr) a původní tlačítko už v ní není.
function paymentButton(r) {
  return [...rowsEl.querySelectorAll('.org-pay')].find((b) => b.dataset.regId === r.registration_id) || null;
}

// Chyba se ukáže přímo u tlačítka v řádku (hláška nahoře nad statistikami
// by u dlouhé tabulky byla mimo obrazovku). Po úspěchu se mění jen tohle
// tlačítko, ne celá tabulka — focus klávesnice zůstane, kde byl.
async function togglePayment(r) {
  if (savingPayments.has(r.registration_id)) return;
  const btn = paymentButton(r);
  btn?.parentElement.querySelector('.org-row-error')?.remove();
  const next = r.payment_status === 'paid' ? 'unpaid' : 'paid';
  // Vypnuté tlačítko prohlížeč odfokusuje — po uložení focus vrátíme.
  const hadFocus = !!btn && document.activeElement === btn;
  savingPayments.add(r.registration_id);
  if (btn) btn.disabled = true;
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
  if (!error) r.payment_status = next;
  const current = paymentButton(r); // řádek může být mezitím vykreslený znovu
  if (current) {
    current.disabled = false;
    current.textContent = PAYMENT_LABELS[r.payment_status];
    current.setAttribute('aria-label', paymentAriaLabel(r));
    current.className = 'org-pay ' + r.payment_status;
  }
  if (error) {
    const msg = el('span', 'Neuloženo. ' + translateDbError(error), 'org-row-error');
    msg.setAttribute('role', 'alert');
    current?.parentElement.appendChild(msg);
    current?.focus();
    return;
  }
  if (hadFocus && current && (document.activeElement === document.body || !document.activeElement)) current.focus();
  renderStats();
}

let loadingRegistrations = false;

async function loadRegistrations() {
  if (loadingRegistrations) return; // dvojklik na Obnovit = jeden dotaz
  loadingRegistrations = true;
  const reloadBtn = document.getElementById('reload-btn');
  FormErrors.busy(reloadBtn, true);
  // Při prvním načtení je tabulka prázdná — ať nevypadá jako „0 přihlášek“.
  if (!registrations.length && !incompleteAccounts.length) {
    document.getElementById('org-count').textContent = 'Načítám přihlášky…';
  }
  const [regs, incomplete] = await Promise.all([
    supabaseClient.rpc('organizer_registrations', { p_event_year: EVENT_YEAR }),
    supabaseClient.rpc('organizer_incomplete_accounts', { p_event_year: EVENT_YEAR }),
  ]);
  loadingRegistrations = false;
  FormErrors.busy(reloadBtn, false);
  const error = regs.error || incomplete.error;
  if (error) {
    if (!registrations.length) document.getElementById('org-count').textContent = '';
    FormErrors.form(messageEl, 'Přihlášky se nepodařilo načíst. ' + translateDbError(error));
    return;
  }
  messageEl.className = 'form-message';
  registrations = regs.data || [];
  incompleteAccounts = incomplete.data || [];
  renderAll();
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
  subEl.textContent = 'Kliknutím na stav platby ho přepnete. Údaje jsou osobní — export nesdílejte mimo organizační tým.';
  contentEl.hidden = false;
  await loadRegistrations();
}

(async () => {
  if (!(await requireSession())) return;
  await start();
})();
