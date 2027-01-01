// Obecná logika přihlašování sdílená všemi stránkami s účtem (přihlášení,
// registrace, zapomenuté/nové heslo, profil, administrace).
// Potřebuje: js/supabase-config.js, js/supabase-client.js.

// ─── Validace vstupů ───

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

// Telefon bez předvolby: přesně 9 číslic (předvolba +420/+421 je zvlášť).
// Stejné pravidlo hlídá DB (check na profiles.phone).
function isValidPhoneNumber(value) {
  return /^[0-9]{9}$/.test(value);
}

// Pravidla hesla — musí odpovídat nastavení v Supabase (Authentication →
// Email: Minimum password length = 8, Password requirements = Letters and
// digits). Frontend je kontroluje předem kvůli srozumitelné hlášce, skutečně
// je vynucuje Supabase.
//
// Proč zrovna tohle: délka chrání víc než složitost (doporučení NIST), takže
// 8 znaků jako minimum + aspoň jedno písmeno a jedna číslice, ať heslo není
// jen slovo nebo jen datum. Bez povinných velkých písmen a speciálních znaků
// — ty vedou k heslům typu „Heslo123!“ a lidi je zapomínají.
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_RULES_MESSAGE = 'Heslo musí mít alespoň 8 znaků, aspoň jedno písmeno a jedna číslice.';

// Vrací konkrétní hlášku, co heslu chybí, nebo null, když je v pořádku.
function passwordProblem(password) {
  const longEnough = password.length >= PASSWORD_MIN_LENGTH;
  const hasLetter = /\p{L}/u.test(password);
  const hasDigit = /\d/.test(password);
  if (longEnough && hasLetter && hasDigit) return null;
  if (longEnough && hasLetter) return 'Heslo musí obsahovat i číslici.';
  if (longEnough && hasDigit) return 'Heslo musí obsahovat i písmeno.';
  return PASSWORD_RULES_MESSAGE;
}

// ─── Překlad chyb ───

const GENERIC_ERROR_MESSAGE = 'Něco se nepovedlo. Zkuste to prosím znovu.';
const NETWORK_ERROR_MESSAGE = 'Nepodařilo se spojit se serverem. Zkontrolujte připojení k internetu a zkuste to znovu.';

function isNetworkError(error) {
  return error?.name === 'AuthRetryableFetchError'
    || error?.status === 0
    || /Failed to fetch|NetworkError|Load failed/i.test(error?.message || '');
}

// Supabase vrací u chyb stabilní kód (error.code) — překládáme podle něj,
// anglický text (error.message) se může s novou verzí změnit. Text je jen
// záloha pro starší chyby bez kódu.
//
// Hlášky jsou schválně obecné: např. u špatného přihlášení nikdy neříkáme,
// jestli je špatně e-mail, nebo heslo (ani jestli účet s e-mailem existuje).
const AUTH_ERROR_MESSAGES = {
  invalid_credentials: 'Špatný e-mail nebo heslo.',
  email_not_confirmed: 'E-mail zatím není potvrzený. Zkontrolujte schránku, případně i složku se spamem.',
  user_already_exists: 'Tento e-mail už je zaregistrovaný. Zkuste se přihlásit.',
  email_exists: 'Tento e-mail už je zaregistrovaný. Zkuste se přihlásit.',
  weak_password: PASSWORD_RULES_MESSAGE,
  same_password: 'Nové heslo musí být jiné než současné.',
  email_address_invalid: 'Zadejte platnou e-mailovou adresu.',
  over_request_rate_limit: 'Příliš mnoho pokusů. Zkuste to prosím za chvíli.',
  over_email_send_rate_limit: 'Příliš mnoho e-mailů za krátkou dobu. Zkuste to prosím za chvíli.',
  captcha_failed: 'Ověření proti robotům se nepovedlo. Zkuste to prosím znovu.',
};

function authErrorCode(error) {
  if (error?.code) return error.code;
  if (error?.name === 'AuthWeakPasswordError') return 'weak_password';
  if (error?.status === 429) return 'over_request_rate_limit';
  const msg = error?.message || '';
  if (msg.includes('Invalid login credentials')) return 'invalid_credentials';
  if (msg.includes('Email not confirmed')) return 'email_not_confirmed';
  if (msg.includes('User already registered')) return 'user_already_exists';
  if (msg.includes('Password should')) return 'weak_password';
  return null;
}

function translateAuthError(error) {
  if (isNetworkError(error)) return NETWORK_ERROR_MESSAGE;
  // Jen na stránkách s účtem — na přihlášení/registraci session není.
  if (sessionUserId && isSessionExpiredError(error)) {
    showSessionExpired();
    return SESSION_EXPIRED_MESSAGE;
  }
  const code = authErrorCode(error);
  // Supabase u slabého hesla posílá důvody (reasons): length, characters,
  // pwned (heslo se objevilo v únicích dat — jen u placeného plánu).
  if (code === 'weak_password' && (error.reasons || []).includes('pwned')) {
    return 'Toto heslo se objevilo v únicích dat z jiných webů. Zvolte prosím jiné.';
  }
  if (code && AUTH_ERROR_MESSAGES[code]) return AUTH_ERROR_MESSAGES[code];
  // Neznámá chyba: technický text uživateli neukazujeme, jen do konzole.
  console.error(error);
  return GENERIC_ERROR_MESSAGE;
}

// ─── Vypršelé přihlášení ───
//
// Na stránkách s účtem (profil, administrace) může přihlášení skončit, zatímco
// je stránka otevřená: obnovení tokenu selže (odhlášení na jiném zařízení,
// změna hesla…) nebo token vyprší. Uložení pak selže chybou oprávnění.
// Místo obecné hlášky ukážeme pruh s odkazem na přihlášení v NOVÉM panelu —
// vyplněný formulář tady zůstane, a jakmile se uživatel přihlásí, Supabase
// klient se to dozví (sdílí přihlášení mezi panely) a akci jde zopakovat.
const SESSION_EXPIRED_MESSAGE = 'Vaše přihlášení vypršelo. Přihlaste se prosím znovu.';

// Kódy chyb, které znamenají neplatné/chybějící přihlášení: PostgREST
// (PGRST301/303 = neplatný/prošlý JWT), Supabase Auth (session_not_found…).
// 42501 (chybějící právo) jen bez uložené session — to je požadavek, který
// po ztrátě přihlášení odešel jako anonymní. S uloženou session je to
// skutečná chyba oprávnění v DB a „přihlaste se znovu“ by nepomohlo
// (profil ↔ přihlášení by se přesměrovávaly pořád dokola).
const SESSION_ERROR_CODES = [
  'PGRST301', 'PGRST303',
  'session_not_found', 'session_expired', 'refresh_token_not_found',
  'refresh_token_already_used', 'bad_jwt', 'no_authorization',
];

let sessionUserId = null; // nastaví requireSession() — jen stránky s účtem
let signingOut = false;
let sessionBannerEl = null;

function hasLocalSession() {
  try {
    return !!localStorage.getItem(supabaseClient.auth.storageKey);
  } catch {
    return false;
  }
}

// Smaže přihlášení jen z tohoto prohlížeče (bez dotazu na server).
function clearLocalSession() {
  const key = supabaseClient.auth.storageKey;
  try {
    [key, key + '-user', key + '-code-verifier', ORGANIZER_FLAG_KEY, STORYTELLER_FLAG_KEY].forEach((k) => localStorage.removeItem(k));
  } catch { /* localStorage nedostupné */ }
}

function isSessionExpiredError(error) {
  if (error?.code === '42501') return !hasLocalSession();
  return error?.name === 'AuthSessionMissingError'
    || SESSION_ERROR_CODES.includes(error?.code)
    || /JWT expired/i.test(error?.message || '');
}

function showSessionExpired() {
  if (!sessionUserId || signingOut) return;
  if (!sessionBannerEl) {
    sessionBannerEl = document.createElement('div');
    sessionBannerEl.setAttribute('role', 'alert');
    document.body.appendChild(sessionBannerEl);
  }
  const link = document.createElement('a');
  link.href = '/prihlaseni';
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = 'Přihlaste se v novém panelu';
  // Pruh mohl zůstat skrytý po předchozím „Jste znovu přihlášeni“.
  sessionBannerEl.hidden = false;
  sessionBannerEl.setAttribute('role', 'alert');
  sessionBannerEl.className = 'session-banner';
  sessionBannerEl.replaceChildren(
    'Vaše přihlášení vypršelo. ', link,
    ' – vyplněné údaje tady zůstanou a akci pak můžete zopakovat.'
  );
}

function watchSession() {
  supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      showSessionExpired();
      return;
    }
    if (!session || !sessionBannerEl || sessionBannerEl.hidden) return;
    if (session.user.id !== sessionUserId) {
      // Přihlásil se někdo jiný — stránka patří jinému účtu, načíst znovu.
      window.location.reload();
      return;
    }
    sessionBannerEl.className = 'session-banner success';
    sessionBannerEl.setAttribute('role', 'status');
    sessionBannerEl.textContent = 'Jste znovu přihlášeni. Akci teď můžete zopakovat.';
    setTimeout(() => { sessionBannerEl.hidden = true; }, 6000);
  });
}

// Chyby z DB (RPC i přímé dotazy): vlastní hlášky z `raise exception`
// (SQLSTATE P0001) jsou česky a pro uživatele (např. „Tým je už plný…“),
// ty ukážeme, jak jsou. Cokoliv jiného (porušené omezení, oprávnění…) je
// technické — uživateli obecnou hlášku, detail jen do konzole.
// Unikátní index na název týmu (souběh: trigger v DB to jinak hlídá sám
// a vrací P0001 s hláškou) — viz supabase/schema.sql.
const TEAM_NAME_TAKEN_MESSAGE = 'Tým s tímto názvem už existuje. Zvolte jiný název.';
function isTeamNameTaken(error) {
  return error?.code === '23505' && String(error.message || '').includes('teams_name_per_year_key');
}

function translateDbError(error) {
  if (isTeamNameTaken(error)) return TEAM_NAME_TAKEN_MESSAGE;
  if (error?.code === 'P0001' && error.message) {
    // Starší verze DB funkce (před úpravou schema.sql) ještě píše „kód skupiny“.
    return error.message.replace('kód skupiny', 'kód týmu');
  }
  if (isNetworkError(error)) return NETWORK_ERROR_MESSAGE;
  if (sessionUserId && isSessionExpiredError(error)) {
    showSessionExpired();
    return SESSION_EXPIRED_MESSAGE;
  }
  console.error(error);
  return GENERIC_ERROR_MESSAGE;
}

// Ke kterému poli formuláře DB chyba patří. DB funkce ho posílají v hint
// (`raise exception ... using hint = 'invite_code'`), viz supabase/schema.sql.
function dbErrorField(error) {
  if (isTeamNameTaken(error)) return 'team_name';
  return error?.code === 'P0001' && error.hint ? error.hint : null;
}

// Chyba z DB jako výjimka s přeloženou hláškou a polem, ke kterému patří
// (err.message, err.field) — pro funkce, které chybu vyhazují dál.
function dbErrorToException(error) {
  const err = new Error(translateDbError(error));
  err.field = dbErrorField(error);
  return err;
}

// ─── Session a role ───

// Stránky jen pro přihlášené (profil, administrace): bez session přesměruje
// na přihlášení a vrátí null.
async function requireSession() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) {
    window.location.replace('/prihlaseni');
    return null;
  }
  if (!sessionUserId) {
    sessionUserId = session.user.id;
    watchSession();
  }
  return session;
}

// Příznak „jsem organizátor“ pro menu. nav.js běží na všech stránkách
// a nemá Supabase klienta, proto si ho čte z localStorage (isLikelyOrganizer).
// Je to JEN nápověda, jestli ukázat odkaz — o skutečném přístupu k datům
// rozhoduje vždy databáze (is_organizer() uvnitř organizer_* funkcí).
const ORGANIZER_FLAG_KEY = 'fr_is_organizer';
// Stejně pro vypravěče (záložka Vypravěč, menu) — nastavuje js/pages/profil.js.
const STORYTELLER_FLAG_KEY = 'fr_is_storyteller';

//
// Vrací true/false, nebo null, když se to nepodařilo zjistit (výpadek sítě):
// výpadek není odpověď „ne“ — příznak v menu se pak nemění.
async function refreshOrganizerFlag() {
  let data, error;
  try {
    ({ data, error } = await supabaseClient.rpc('is_organizer'));
  } catch (err) {
    error = err;
  }
  if (error) {
    console.error(error);
    return null;
  }
  const isOrganizer = data === true;
  try {
    if (isOrganizer) localStorage.setItem(ORGANIZER_FLAG_KEY, '1');
    else localStorage.removeItem(ORGANIZER_FLAG_KEY);
  } catch { /* localStorage nedostupné (soukromý režim) — menu prostě odkaz neukáže */ }
  setOrganizerNav(isOrganizer); // nav.js — už vykreslené menu
  return isOrganizer;
}

// Odhlášení. Knihovna supabase-js při chybě sítě (server nedostupný)
// přihlášení v prohlížeči NESMAŽE a jen vrátí chybu — a to ani se
// scope: 'local'. Na sdíleném počítači by účet zůstal přihlášený, i když
// stránka vypadá odhlášeně. Proto ho v tom případě smažeme z úložiště sami
// (klíč sb-<projekt>-auth-token). Token na serveru pak sám vyprší.
async function signOutAndClear() {
  signingOut = true;
  try {
    localStorage.removeItem(ORGANIZER_FLAG_KEY);
    localStorage.removeItem(STORYTELLER_FLAG_KEY);
  } catch { /* viz výše */ }
  let error;
  try {
    ({ error } = await supabaseClient.auth.signOut());
  } catch (err) {
    error = err;
  }
  if (error) {
    console.error(error);
    clearLocalSession();
  }
}
