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
  if (error) throw new Error(error.message);
}

function translateAuthError(error) {
  const msg = error?.message || '';
  if (msg.includes('User already registered')) return 'Tento e-mail už je zaregistrovaný. Zkuste se přihlásit.';
  if (msg.includes('Password should be at least')) return 'Heslo musí mít alespoň 6 znaků.';
  if (msg.includes('Invalid login credentials')) return 'Špatný e-mail nebo heslo.';
  if (msg.includes('Email not confirmed')) return 'E-mail zatím není potvrzený, zkontrolujte schránku.';
  return msg || 'Něco se nepovedlo, zkuste to prosím znovu.';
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
