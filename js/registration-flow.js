// Přihláška na turnaj: rozpracovaná přihláška z registrace, zápis přes DB
// funkci a sdílená část formuláře (sekce Tým). Používají registrace.html,
// prihlaseni.html a profil.html (popisky i administrace.html).
// Potřebuje: js/supabase-client.js, js/auth.js.

const CATEGORY_LABELS = { weekend: 'Víkend', saturday: 'Sobota' };
const EXPERIENCE_LABELS = { beginner: 'Začátečník', intermediate: 'Pokročilý', expert: 'Veterán' };
const PAYMENT_LABELS = { paid: 'Zaplaceno', unpaid: 'Nezaplaceno' };

// ─── Rozpracovaná přihláška ───
//
// Registrační formulář sbírá jak účet, tak turnajové údaje najednou. Pokud
// má Supabase projekt zapnuté potvrzování e-mailu, po signUp() ještě nemáme
// aktivní session (auth.uid() je null) a přihlášku nejde zapsat. Turnajové
// údaje se proto pošlou se signUp() do metadat účtu (user_metadata.
// pending_registration) a dokončí se při prvním přihlášení — na prihlaseni.html
// nebo profil.html, na jakémkoli zařízení (dřív se držely v localStorage
// a při potvrzení e-mailu z mobilu se přihláška tiše ztratila).
const PENDING_REGISTRATION_META_KEY = 'pending_registration';

// Maximální délky polí — stejné jako check constrainty v supabase/schema.sql
// a maxlength ve formulářích (registrace.html, profil.html). Bez kontroly
// na frontendu by databáze vrátila jen obecnou chybu, u týmu a poznámky
// navíc až po potvrzení e-mailu.
const FIELD_LIMITS = { name: 100, nickname: 40, teamName: 60, note: 2000 };

function getPendingRegistration(user) {
  const pending = user?.user_metadata?.[PENDING_REGISTRATION_META_KEY];
  return pending && typeof pending === 'object' ? pending : null;
}

// Rozpracovaná přihláška z registrace se smí odeslat jen tehdy, když
// přihláška na tento ročník ještě neexistuje. Jinak už jednou prošla
// (jen se ji nepodařilo smazat z metadat) a nové odeslání by přepsalo
// pozdější úpravy z profilu. Vrací true/false, při chybě null.
async function hasTournamentRegistration(userId) {
  const { data, error } = await supabaseClient
    .from('tournament_registrations')
    .select('id')
    .eq('profile_id', userId)
    .eq('event_year', EVENT_YEAR)
    .maybeSingle();
  if (error) {
    console.error(error);
    return null;
  }
  return !!data;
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

// ─── Zápis přihlášky ───
//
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
//
// Při chybě vyhodí výjimku s přeloženou hláškou (err.message) a polem
// formuláře, ke kterému patří (err.field, např. 'invite_code').
async function completeTournamentRegistration(payload) {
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
  if (error) throw dbErrorToException(error);
}

// Pole formuláře, ke kterému patří chyba z completeTournamentRegistration().
// Primárně podle err.field z DB (hint); záložně podle textu hlášky — pro
// případ, že v Supabase ještě běží starší verze funkcí bez hintů
// (supabase/migrations/2026-12-31-hardening.sql). Až migrace poběží, záložní
// větev jde smazat.
function registrationErrorField(err, teamMode) {
  if (err.field) return err.field;
  if (teamMode === 'pripojit' && /kód|plný/i.test(err.message)) return 'invite_code';
  return null;
}

// ─── Sekce Tým ve formuláři registrace (registrace.html) ───
// (Profil má tým ve vlastní záložce, viz js/pages/profil.js.)
//
// Tým dává smysl jen pro účastníky celého turnajového víkendu — u sobotního
// programu se sekce schová a volba týmu se vrátí na výchozí. Volba týmu pak
// ukazuje pole pro název (zalozit) nebo kód (pripojit).
//
// Volba týmu se při odchodu z víkendu zapamatuje a při návratu obnoví —
// přepnutí Víkend → Sobota → Víkend tak nezmění „Zůstat v týmu“ na „Bez týmu“.
//
// Vrací funkci update(), kterou je potřeba zavolat po programovém nastavení
// hodnot (form.category.value = …), protože to nevyvolá událost change.
function setupTeamSection(form, sectionEl, defaultMode) {
  const nameWrap = document.getElementById('team-name-wrap');
  const codeWrap = document.getElementById('team-code-wrap');

  function updateTeamInputs() {
    const mode = form.team_mode.value;
    nameWrap.hidden = mode !== 'zalozit';
    codeWrap.hidden = mode !== 'pripojit';
  }

  let lastCategory = null;
  let savedTeam = null; // volba týmu z doby, kdy byl vybraný víkend

  function apply() {
    const showTeam = form.category.value === 'weekend';
    sectionEl.hidden = !showTeam;
    if (!showTeam) {
      form.team_mode.value = defaultMode;
      form.team_name.value = '';
      form.invite_code.value = '';
    }
    updateTeamInputs();
    lastCategory = form.category.value;
  }

  // Změna kategorie uživatelem.
  function onCategoryChange() {
    const wasWeekend = lastCategory === 'weekend';
    const isWeekend = form.category.value === 'weekend';
    if (wasWeekend && !isWeekend) {
      savedTeam = { mode: form.team_mode.value, name: form.team_name.value, code: form.invite_code.value };
    }
    apply();
    if (isWeekend && savedTeam) {
      form.team_mode.value = savedTeam.mode;
      form.team_name.value = savedTeam.name;
      form.invite_code.value = savedTeam.code;
      savedTeam = null;
      updateTeamInputs();
      // Oranžový rámeček vyplněných polí (setupFilledState) se řídí událostí input.
      form.team_name.dispatchEvent(new Event('input', { bubbles: true }));
      form.invite_code.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  // Programové nastavení hodnot (načtení přihlášky): staré zapamatování neplatí.
  function update() {
    savedTeam = null;
    apply();
  }

  form.querySelectorAll('input[name="team_mode"]').forEach((radio) => {
    radio.addEventListener('change', updateTeamInputs);
  });
  form.category.addEventListener('change', onCategoryChange);
  update();
  return update;
}
