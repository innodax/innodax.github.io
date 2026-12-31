// Obecná logika přihlašování sdílená všemi stránkami s účtem (přihlášení,
// registrace, zapomenuté/nové heslo, profil, organizace).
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

// Chyby z DB (RPC i přímé dotazy): vlastní hlášky z `raise exception`
// (SQLSTATE P0001) jsou česky a pro uživatele (např. „Tým je už plný…“),
// ty ukážeme, jak jsou. Cokoliv jiného (porušené omezení, oprávnění…) je
// technické — uživateli obecnou hlášku, detail jen do konzole.
function translateDbError(error) {
  if (error?.code === 'P0001' && error.message) return error.message;
  if (isNetworkError(error)) return NETWORK_ERROR_MESSAGE;
  console.error(error);
  return GENERIC_ERROR_MESSAGE;
}

// Ke kterému poli formuláře DB chyba patří. DB funkce ho posílají v hint
// (`raise exception ... using hint = 'invite_code'`), viz supabase/schema.sql.
function dbErrorField(error) {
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

// Stránky jen pro přihlášené (profil, organizace): bez session přesměruje
// na přihlášení a vrátí null.
async function requireSession() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) {
    window.location.replace('/prihlaseni');
    return null;
  }
  return session;
}

// Příznak „jsem organizátor“ pro menu. nav.js běží na všech stránkách
// a nemá Supabase klienta, proto si ho čte z localStorage (isLikelyOrganizer).
// Je to JEN nápověda, jestli ukázat odkaz — o skutečném přístupu k datům
// rozhoduje vždy databáze (is_organizer() uvnitř organizer_* funkcí).
const ORGANIZER_FLAG_KEY = 'fr_is_organizer';

async function refreshOrganizerFlag() {
  const { data, error } = await supabaseClient.rpc('is_organizer');
  const isOrganizer = !error && data === true;
  try {
    if (isOrganizer) localStorage.setItem(ORGANIZER_FLAG_KEY, '1');
    else localStorage.removeItem(ORGANIZER_FLAG_KEY);
  } catch { /* localStorage nedostupné (soukromý režim) — menu prostě odkaz neukáže */ }
  return isOrganizer;
}

async function signOutAndClear() {
  try { localStorage.removeItem(ORGANIZER_FLAG_KEY); } catch { /* viz výše */ }
  await supabaseClient.auth.signOut();
}
