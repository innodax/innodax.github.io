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

function authNavLinks() {
  if (!AUTH_LINKS_ENABLED) return [];
  const loggedIn = isLikelyLoggedIn();
  const organizer = loggedIn && isLikelyOrganizer();

  if (!loggedIn) {
    // Registrace v menu schválně není — vede se na ni z přihlašovací
    // stránky („Ještě nemáte účet?“) a z patičky.
    return [
      { href: '/prihlaseni', label: 'Přihlášení', cta: true },
    ];
  }
  const links = [];
  if (organizer) links.push({ href: '/organizace', label: 'Přihlášky' });
  links.push({ href: '/profil', label: 'Můj profil', cta: true });
  return links;
}

(() => {
  const authLinks = authNavLinks();
  const navAuthHtml = authLinks
    .map((l) => `<a href="${l.href}" class="${l.cta ? 'nav-cta' : 'nav-login'}">${l.label}</a>`)
    .join('\n      ');
  const drawerAuthHtml = authLinks.length
    ? `<div class="drawer-auth">
    ${authLinks.map((l) => `<a href="${l.href}" class="${l.cta ? 'drawer-cta' : 'drawer-login'}">${l.label}</a>`).join('\n    ')}
  </div>`
    : '';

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

  // Odkazy jsou bez .html (/turnaj), adresa v prohlížeči ale může být
  // i /turnaj.html nebo /index.html — sjednotit, ať se aktivní odkaz najde vždy.
  const current = window.location.pathname.replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
  document.querySelectorAll('.nav-links a, .nav-drawer a').forEach(a => {
    if (a.getAttribute('href') === current) a.classList.add('active');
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
