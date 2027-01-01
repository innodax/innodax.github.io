// Mobilní menu. Otevřené menu překrývá celou stránku, takže zbytek stránky
// (vše mimo horní lištu a menu) je mezitím inert — Tab ani čtečka se
// nedostanou „pod“ menu.
function setPageInert(on) {
  Array.from(document.body.children).forEach((el) => {
    if (el.id === 'nav' || el.id === 'drawer' || el.tagName === 'SCRIPT') return;
    el.inert = on;
  });
}

function openDrawer() {
  const burger = document.getElementById('burger');
  const drawer = document.getElementById('drawer');
  burger.classList.add('open');
  drawer.classList.add('open');
  burger.setAttribute('aria-expanded', 'true');
  burger.setAttribute('aria-label', 'Zavřít menu');
  document.body.style.overflow = 'hidden';
  setPageInert(true);
  const firstLink = drawer.querySelector('a');
  if (firstLink) firstLink.focus();
}

// returnFocus: po zavření Escapem vrátit focus na tlačítko menu.
function closeDrawer(returnFocus) {
  const burger = document.getElementById('burger');
  const drawer = document.getElementById('drawer');
  const wasOpen = drawer.classList.contains('open');
  burger.classList.remove('open');
  drawer.classList.remove('open');
  burger.setAttribute('aria-expanded', 'false');
  burger.setAttribute('aria-label', 'Otevřít menu');
  document.body.style.overflow = '';
  setPageInert(false);
  if (wasOpen && returnFocus === true) burger.focus();
}

// Odkazy na registraci/přihlášení/profil v menu (false = schovat, např.
// kdyby se registrace musela dočasně vypnout).
const AUTH_LINKS_ENABLED = true;

// Odhad, jestli je uživatel přihlášený — bez Supabase klienta (nav.js běží
// na všech stránkách a klienta nemá). supabase-js ukládá session do
// localStorage pod klíčem sb-<projekt>-auth-token. Slouží JEN k výběru
// odkazů a tlačítek (menu, tlačítko v hero) — přístup k datům hlídá databáze.
function isLikelyLoggedIn() {
  try {
    return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
  } catch {
    return false; // localStorage nedostupné (soukromý režim) — bereme jako nepřihlášený
  }
}

// Příznak organizátora ukládá js/auth.js (refreshOrganizerFlag).
function isLikelyOrganizer() {
  try {
    return localStorage.getItem('fr_is_organizer') === '1';
  } catch {
    return false;
  }
}

function isLikelyStoryteller() {
  try {
    return localStorage.getItem('fr_is_storyteller') === '1';
  } catch {
    return false;
  }
}

// Sekce profilu — stejné kotvy jako záložky v profil.html.
const PROFILE_SECTIONS = [
  { hash: 'udaje', label: 'Osobní údaje a účet', short: 'Údaje' },
  { hash: 'prihlaska', label: 'Přihláška', short: 'Přihláška' },
  { hash: 'tym', label: 'Tým', short: 'Tým' },
  { hash: 'program', label: 'Doprovodný program', short: 'Program' },
  { hash: 'platba', label: 'Platba', short: 'Platba' },
];

// Odhlášení z menu. Stránky účtu mají Supabase klienta (signOutAndClear
// z js/auth.js), veřejné stránky ne — ty pošlou na /profil#odhlasit,
// kde se odhlášení dokončí (js/pages/profil.js).
async function navLogout() {
  if (typeof signOutAndClear === 'function') {
    await signOutAndClear();
    window.location.href = '/';
  } else {
    window.location.href = '/profil#odhlasit';
  }
}

// HTML pro přihlášené/nepřihlášené: { nav, drawer }.
function authNavHtml() {
  if (!AUTH_LINKS_ENABLED) return { nav: '', drawer: '' };
  if (!isLikelyLoggedIn()) {
    // Registrace v menu schválně není — vede se na ni z přihlašovací
    // stránky („Ještě nemáte účet?“) a z patičky.
    return {
      nav: '<a href="/prihlaseni" class="nav-cta">Přihlášení</a>',
      drawer: '<div class="drawer-auth"><a href="/prihlaseni" class="drawer-cta">Přihlášení</a></div>',
    };
  }
  // Záložka Vypravěč v profilu jen pro vypravěče.
  const sections = [
    ...PROFILE_SECTIONS,
    ...(isLikelyStoryteller() ? [{ hash: 'vypravec', label: 'Vypravěč', short: 'Vypravěč' }] : []),
  ];
  const sectionItems = sections
    .map((s) => `<li><a href="/profil#${s.hash}">${s.label}</a></li>`)
    .join('');
  // Administrace je v menu vždy, neorganizátorům skrytá — po ověření role
  // ji setOrganizerNav() ukáže/schová bez obnovení stránky.
  const adminHidden = isLikelyOrganizer() ? '' : ' hidden';
  const nav = `<div class="nav-user" id="nav-user">
        <button type="button" class="nav-cta nav-user-btn" id="nav-user-btn" aria-expanded="false" aria-controls="nav-user-menu">
          <ion-icon name="person-outline" aria-hidden="true"></ion-icon>
          <span class="nav-user-name">Můj profil</span>
          <ion-icon name="chevron-down-outline" class="nav-user-chevron" aria-hidden="true"></ion-icon>
        </button>
        <ul class="nav-user-menu" id="nav-user-menu" hidden>
          ${sectionItems}
          <li class="nav-user-sep" data-organizer-nav${adminHidden}><a href="/administrace" class="nav-user-admin"><ion-icon name="shield-outline" aria-hidden="true"></ion-icon>Administrace</a></li>
          <li class="nav-user-sep"><button type="button" class="nav-user-logout" data-logout>Odhlásit se</button></li>
        </ul>
      </div>`;
  const drawer = `<div class="drawer-auth">
    <a href="/profil" class="drawer-cta">Můj profil</a>
    <ul class="drawer-profile-links">${sections.map((s) => `<li><a href="/profil#${s.hash}">${s.short}</a></li>`).join('')}</ul>
    <div class="drawer-admin" data-organizer-nav${adminHidden}><a href="/administrace"><ion-icon name="shield-outline" aria-hidden="true"></ion-icon>Administrace</a></div>
    <button type="button" class="drawer-login drawer-logout" data-logout>Odhlásit se</button>
  </div>`;
  return { nav, drawer };
}

// Ukáže/schová Administraci v obou menu. Volá refreshOrganizerFlag
// (js/auth.js), když databáze roli potvrdí nebo vyvrátí.
function setOrganizerNav(visible) {
  document.querySelectorAll('[data-organizer-nav]').forEach((el) => { el.hidden = !visible; });
}

// Rozbalovací menu u jména: tlačítko + seznam odkazů (vzor „disclosure“,
// ne role=menu — jsou to obyčejné odkazy). Zavírá se Escapem, kliknutím
// mimo, odchodem focusu mimo menu a výběrem položky.
function setupUserMenu() {
  const wrap = document.getElementById('nav-user');
  if (!wrap) return;
  const btn = document.getElementById('nav-user-btn');
  const menu = document.getElementById('nav-user-menu');
  function setOpen(open, returnFocus) {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    wrap.classList.toggle('open', open);
    if (!open && returnFocus) btn.focus();
  }
  btn.addEventListener('click', () => setOpen(menu.hidden));
  menu.addEventListener('click', (e) => {
    if (e.target.closest('a')) setOpen(false);
  });
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !wrap.contains(e.target)) setOpen(false);
  });
  wrap.addEventListener('focusout', (e) => {
    if (!menu.hidden && e.relatedTarget && !wrap.contains(e.relatedTarget)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) setOpen(false, true);
  });
}

(() => {
  const authHtml = authNavHtml();
  const navAuthHtml = authHtml.nav;
  const drawerAuthHtml = authHtml.drawer;

  // Odkaz „Přeskočit na obsah“: první prvek stránky pro Tab, viditelný jen
  // při focusu. Vede na <main id="obsah" tabindex="-1"> každé stránky.
  const NAV_HTML = `
<a href="#obsah" class="skip-link">Přeskočit na obsah</a>
<nav class="nav" id="nav">
  <div class="nav-inner">
    <a href="/" class="nav-logo">
      <div class="nav-logo-icon">
        <img src="/img/logos/fokusroll-logo.svg" alt="" />
      </div>
      <span class="nav-logo-text">Fokus<span>Roll</span></span>
    </a>
    <ul class="nav-links">
      <li><a href="/turnaj" class="nav-link">Turnaj</a></li>
      <li><a href="/info" class="nav-link">Praktické info</a></li>
      <li><a href="/kontakty" class="nav-link">Kontakty</a></li>
    </ul>
    <div class="nav-actions">
      ${navAuthHtml}
    </div>
    <button type="button" class="nav-burger" id="burger" aria-label="Otevřít menu" aria-expanded="false" aria-controls="drawer">
      <span></span><span></span><span></span>
    </button>
  </div>
</nav>
<div class="nav-drawer" id="drawer">
  <a href="/">Domů</a>
  <a href="/turnaj">Turnaj</a>
  <a href="/info">Praktické info</a>
  <a href="/kontakty">Kontakty</a>
  ${drawerAuthHtml}
</div>
`;

  document.getElementById('nav-placeholder').outerHTML = NAV_HTML;
  setupUserMenu();
  document.querySelectorAll('[data-logout]').forEach((b) => b.addEventListener('click', navLogout));

  // Odkazy jsou bez .html (/turnaj), adresa v prohlížeči ale může být
  // i /turnaj.html nebo /index.html — sjednotit, ať se aktivní odkaz najde vždy.
  const current = window.location.pathname.replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
  document.querySelectorAll('.nav-links a, .nav-drawer a').forEach(a => {
    if (a.getAttribute('href') === current) a.classList.add('active');
  });

  document.querySelectorAll('[data-organizer-nav] a').forEach((a) => {
    if (a.getAttribute('href') === current) a.setAttribute('aria-current', 'page');
  });

  const nav = document.getElementById('nav');
  window.addEventListener('scroll', () => nav.classList.toggle('scrolled', window.scrollY > 8));

  const burger = document.getElementById('burger');
  const drawer = document.getElementById('drawer');
  burger.addEventListener('click', () => {
    if (drawer.classList.contains('open')) closeDrawer();
    else openDrawer();
  });
  // Kliknutí na odkaz v mobilním menu menu zavře. Delegovaně přes listener,
  // ne inline onclick="" — ty by zablokovala Content-Security-Policy.
  drawer.addEventListener('click', (e) => {
    if (e.target.closest('a')) closeDrawer();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && drawer.classList.contains('open')) closeDrawer(true);
  });
  // Mobilní menu existuje jen do 1024 px (style.css, @media max-width: 1024px).
  // Po rozšíření okna (např. otočení tabletu) by zůstalo otevřené bez
  // křížku a se zamčeným posouváním stránky — proto ho zavřít.
  const mobileMenuQuery = window.matchMedia('(max-width: 1024px)');
  mobileMenuQuery.addEventListener('change', (e) => {
    if (!e.matches) closeDrawer();
  });
})();
