// Sdílené mezi registrace.html, prihlaseni.html a profil.html.
//
// Přihlašovací formulář sbírá jak účet, tak turnajové údaje najednou. Pokud
// má Supabase projekt zapnuté potvrzování e-mailu, po signUp() ještě nemáme
// aktivní session (auth.uid() je null) a přihlášku nejde zapsat. Turnajové
// údaje se proto pošlou se signUp() do metadat účtu (user_metadata.
// pending_registration) a dokončí se při prvním přihlášení — na prihlaseni.html
// nebo profil.html, na jakémkoli zařízení (dřív se držely v localStorage
// a při potvrzení e-mailu z mobilu se přihláška tiše ztratila).
const PENDING_REGISTRATION_META_KEY = 'pending_registration';

function getPendingRegistration(user) {
  const pending = user?.user_metadata?.[PENDING_REGISTRATION_META_KEY];
  return pending && typeof pending === 'object' ? pending : null;
}

// Volat až POTÉ, co completeTournamentRegistration() skutečně uspěje —
// jinak by se při chybě (např. překlep v kódu týmu) rozpracovaná přihláška
// ztratila, aniž by se to uživatel dozvěděl.
// Vrací aktualizovaného uživatele (nebo null při chybě).
async function clearPendingRegistration() {
  const { data, error } = await supabaseClient.auth.updateUser({
    data: { [PENDING_REGISTRATION_META_KEY]: null },
  });
  if (error) {
    console.error(error);
    return null;
  }
  return data.user;
}

// payload.teamMode:
//   'sam'      – bez týmu (team_id se nastaví na null); registrace.html sem
//                převádí i volbu „Kód týmu doplním později“
//   'zalozit'  – založí nový tým, uživatel se stává kapitánem
//   'pripojit' – připojí se přes payload.inviteCode
//   'ponechat' – nechá beze změny stávající tým (DB funkce si ho sama
//                dohledá podle přihlášeného uživatele, payload nic neurčuje)
//
// Založení týmu + zápis přihlášky proběhne na serveru v jedné DB funkci
// (jedna transakce) — dřív to byly dva oddělené příkazy odsud z JS, a při
// selhání druhého zůstal po prvním osiřelý tým bez přihlášky.
async function completeTournamentRegistration(user, payload) {
  const { error } = await supabaseClient.rpc('complete_tournament_registration', {
    p_team_mode: payload.teamMode,
    p_team_name: payload.teamName || null,
    p_invite_code: payload.inviteCode ? payload.inviteCode.trim() : null,
    p_category: payload.category,
    p_experience: payload.experience || null,
    p_interested_in_food: !!payload.interestedInFood,
    p_interested_in_sleepover: !!payload.interestedInSleepover,
    p_note: payload.note || null,
    p_event_year: EVENT_YEAR,
  });
  if (error) throw new Error(translateDbError(error));
}

// Chyby z DB funkcí: vlastní hlášky z `raise exception` (SQLSTATE P0001)
// jsou česky a pro uživatele (např. „Tým je už plný…“), ty ukážeme, jak jsou.
// Cokoliv jiného (porušené omezení, oprávnění, síť…) je technické — uživateli
// obecnou hlášku, detail jen do konzole.
function translateDbError(error) {
  if (error?.code === 'P0001' && error.message) return error.message;
  if (isNetworkError(error) || /Failed to fetch|NetworkError/i.test(error?.message || '')) {
    return 'Nepodařilo se spojit se serverem. Zkontrolujte připojení k internetu a zkuste to znovu.';
  }
  console.error(error);
  return 'Něco se nepovedlo. Zkuste to prosím znovu.';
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
  same_password: 'Nové heslo musí být jiné než současné.',
  email_address_invalid: 'Zadejte platnou e-mailovou adresu.',
  over_request_rate_limit: 'Příliš mnoho pokusů. Zkuste to prosím za chvíli.',
  over_email_send_rate_limit: 'Příliš mnoho e-mailů za krátkou dobu. Zkuste to prosím za chvíli.',
  captcha_failed: 'Ověření proti robotům se nepovedlo. Zkuste to prosím znovu.',
};

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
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
const PASSWORD_RULES_TEXT = 'Alespoň 8 znaků, aspoň jedno písmeno a jedna číslice.';

// Vrací konkrétní hlášku, co heslu chybí, nebo null, když je v pořádku.
function passwordProblem(password) {
  const missing = [];
  if (password.length < PASSWORD_MIN_LENGTH) missing.push('alespoň 8 znaků');
  if (!/\p{L}/u.test(password)) missing.push('písmeno');
  if (!/\d/.test(password)) missing.push('číslici');
  if (missing.length === 0) return null;
  if (missing.length === 1 && password.length >= PASSWORD_MIN_LENGTH) {
    return 'Heslo musí obsahovat i ' + missing[0] + '.';
  }
  return 'Heslo musí mít ' + PASSWORD_RULES_TEXT.charAt(0).toLowerCase() + PASSWORD_RULES_TEXT.slice(1);
}

function isNetworkError(error) {
  return error?.name === 'AuthRetryableFetchError' || error?.status === 0
    || (error instanceof TypeError && /fetch/i.test(error.message));
}

function translateAuthError(error) {
  if (isNetworkError(error)) {
    return 'Nepodařilo se spojit se serverem. Zkontrolujte připojení k internetu a zkuste to znovu.';
  }
  if (error?.code === 'weak_password' || error?.name === 'AuthWeakPasswordError') {
    // Supabase u slabého hesla posílá důvody (reasons): length, characters,
    // pwned (heslo se objevilo v únicích dat — jen u placeného plánu).
    if ((error.reasons || []).includes('pwned')) {
      return 'Toto heslo se objevilo v únicích dat z jiných webů. Zvolte prosím jiné.';
    }
    return 'Heslo musí mít ' + PASSWORD_RULES_TEXT.charAt(0).toLowerCase() + PASSWORD_RULES_TEXT.slice(1);
  }
  if (error?.code && AUTH_ERROR_MESSAGES[error.code]) return AUTH_ERROR_MESSAGES[error.code];
  if (error?.status === 429) return AUTH_ERROR_MESSAGES.over_request_rate_limit;

  const msg = error?.message || '';
  if (msg.includes('User already registered')) return AUTH_ERROR_MESSAGES.user_already_exists;
  if (msg.includes('Password should')) return 'Heslo musí mít ' + PASSWORD_RULES_TEXT.charAt(0).toLowerCase() + PASSWORD_RULES_TEXT.slice(1);
  if (msg.includes('Invalid login credentials')) return AUTH_ERROR_MESSAGES.invalid_credentials;
  if (msg.includes('Email not confirmed')) return AUTH_ERROR_MESSAGES.email_not_confirmed;

  // Neznámá chyba: technický text uživateli neukazujeme, jen do konzole.
  console.error(error);
  return 'Něco se nepovedlo. Zkuste to prosím znovu.';
}

function authErrorCode(error) {
  if (error?.code) return error.code;
  const msg = error?.message || '';
  if (msg.includes('Invalid login credentials')) return 'invalid_credentials';
  if (msg.includes('Email not confirmed')) return 'email_not_confirmed';
  return null;
}

// Příznak „jsem organizátor“ pro menu. nav.js běží na všech stránkách
// a nemá Supabase klienta, proto si ho čte z localStorage. Je to JEN
// nápověda, jestli ukázat odkaz — o skutečném přístupu k datům rozhoduje
// vždy databáze (is_organizer() uvnitř organizer_* funkcí).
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
