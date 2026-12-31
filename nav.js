function closeDrawer() {
  document.getElementById('burger').classList.remove('open');
  document.getElementById('drawer').classList.remove('open');
  document.body.style.overflow = '';
}

// Odkazy na registraci/přihlášení/profil v menu (false = schovat, např.
// kdyby se registrace musela dočasně vypnout).
const AUTH_LINKS_ENABLED = true;

// nav.js nemá Supabase klienta, stav přihlášení proto jen odhaduje podle
// session, kterou supabase-js ukládá do localStorage (klíč sb-<projekt>-auth-token),
// a příznaku organizátora z js/registration-flow.js. Slouží jen k výběru
// odkazů — přístup k datům hlídá databáze.
function authNavLinks() {
  if (!AUTH_LINKS_ENABLED) return [];
  let loggedIn = false;
  let organizer = false;
  try {
    loggedIn = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
    organizer = loggedIn && localStorage.getItem('fr_is_organizer') === '1';
  } catch { /* localStorage nedostupné — ukážeme odkazy pro nepřihlášené */ }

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
    ${authLinks.map((l) => `<a href="${l.href}" class="${l.cta ? 'drawer-cta' : 'drawer-login'}" onclick="closeDrawer()">${l.label}</a>`).join('\n    ')}
  </div>`
    : '';

  const NAV_HTML = `
<nav class="nav" id="nav">
  <div class="nav-inner">
    <a href="/" class="nav-logo">
      <div class="nav-logo-icon">
        <img src="/img/logos/fokusroll-logo.svg" alt="" onerror="this.style.display='none';this.parentElement.textContent='🎲'" />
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
    <button class="nav-burger" id="burger" aria-label="Toggle menu">
      <span></span><span></span><span></span>
    </button>
  </div>
</nav>
<div class="nav-drawer" id="drawer">
  <a href="/" onclick="closeDrawer()">Domů</a>
  <a href="/turnaj" onclick="closeDrawer()">Turnaj</a>
  <a href="/info" onclick="closeDrawer()">Praktické info</a>
  <a href="/kontakty" onclick="closeDrawer()">Kontakty</a>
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
    const open = burger.classList.toggle('open');
    drawer.classList.toggle('open', open);
    document.body.style.overflow = open ? 'hidden' : '';
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && drawer.classList.contains('open')) closeDrawer();
  });
})();
