// /profil
const headingEl = document.getElementById('profile-heading');
const subEl = document.getElementById('profile-sub');
const contentEl = document.getElementById('profile-content');
const teamCard = document.getElementById('team-card');
const teamInfo = document.getElementById('team-info');
const form = document.getElementById('reg-form');
// Nahoře: problém s dokončením přihlášky z registrace (hned po načtení).
// U tlačítka Uložit: výsledek uložení / zrušení přihlášky.
const topMessageEl = document.getElementById('form-message');
const regMessageEl = document.getElementById('reg-message');
const teamMessageEl = document.getElementById('team-message');
const submitBtn = document.getElementById('submit-btn');
const paymentStatusEl = document.getElementById('payment-status');
const loadErrorEl = document.getElementById('load-error');

// Oranžový rámeček vyplněných polí napříč všemi formuláři na stránce
// (přihláška i nastavení účtu).
const syncFilledFields = setupFilledState(document);
setupPhoneInput(document.getElementById('profile-phone-number'), document.getElementById('profile-phone-prefix'));

const teamModeSection = document.getElementById('team-mode-section');
const updateTeamSection = setupTeamSection(form, teamModeSection, 'sam');

let currentUser = null;
let currentTeamId = null;
let currentTeamName = '';
let currentTeamSize = 0;
let accountFieldsFilled = false;

function memberActionButton(text, className, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  btn.addEventListener('click', onClick);
  return btn;
}

// Soupiska jde přes DB funkci my_team_members() — vrací o spoluhráčích
// jen jméno, kategorii a kdo je kapitán (žádný telefon ani poznámku).
async function loadTeamMembers(isCaptain) {
  const { data, error } = await supabaseClient.rpc('my_team_members', { p_event_year: EVENT_YEAR });

  const listEl = document.getElementById('team-members-list');
  listEl.innerHTML = '';

  if (error) {
    document.getElementById('team-size-info').textContent = '';
    FormErrors.form(teamMessageEl, 'Soupisku týmu se nepodařilo načíst. ' + translateDbError(error));
    return;
  }

  currentTeamSize = data.length;
  document.getElementById('team-size-info').textContent =
    'Členů: ' + data.length + ' / ' + MAX_TEAM_SIZE;

  // Kapitán nemůže z týmu odejít, dokud v něm někdo zůstává (hlídá DB,
  // tady jen vysvětlujeme proč, ať to uživatele nepřekvapí až chybou).
  document.getElementById('captain-leave-hint').hidden = !(isCaptain && data.length > 1);

  data.forEach((row) => {
    const li = document.createElement('li');
    const name = row.first_name + ' ' + row.last_name;
    const label = CATEGORY_LABELS[row.category] || '';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = name
      + (label ? ' – ' + label : '')
      + (row.is_captain ? ' · kapitán' : '')
      + (row.profile_id === currentUser.id ? ' (vy)' : '');
    li.appendChild(nameSpan);

    if (isCaptain && row.profile_id !== currentUser.id) {
      const actions = document.createElement('span');
      actions.className = 'team-member-actions';

      actions.appendChild(memberActionButton('Předat kapitánství', 'team-member-remove team-member-transfer', async () => {
        if (!confirm('Předat kapitánství hráči „' + name + '“? Kód týmu a správu členů pak uvidí jen nový kapitán.')) return;
        const { error: rpcError } = await supabaseClient.rpc('transfer_team_captain', {
          p_new_captain: row.profile_id,
          p_event_year: EVENT_YEAR,
        });
        if (rpcError) {
          FormErrors.form(teamMessageEl, translateDbError(rpcError));
          return;
        }
        await loadAndRender({ keepForm: true });
        FormErrors.success(teamMessageEl, 'Kapitánem je teď ' + name + '.');
      }));

      actions.appendChild(memberActionButton('Odebrat', 'team-member-remove', async () => {
        if (!confirm('Opravdu odebrat „' + name + '“ z týmu?')) return;
        const { error: rpcError } = await supabaseClient.rpc('remove_team_member', {
          p_profile_id: row.profile_id,
          p_event_year: EVENT_YEAR,
        });
        if (rpcError) {
          FormErrors.form(teamMessageEl, translateDbError(rpcError));
          return;
        }
        // Databáze po odebrání vygeneruje nový kód týmu — načíst ho znovu.
        await loadAndRender({ keepForm: true });
        FormErrors.success(teamMessageEl, name + ' už není v týmu. Kód týmu se změnil, nový je výše.');
      }));

      li.appendChild(actions);
    }

    listEl.appendChild(li);
  });
}

function applyPendingFields(pending) {
  form.category.value = pending.category || '';
  form.experience.value = pending.experience || '';
  form.interested_in_food.checked = !!pending.interestedInFood;
  form.interested_in_sleepover.checked = !!pending.interestedInSleepover;
  form.note.value = pending.note || '';
  form.team_mode.value = pending.teamMode || 'sam';
  form.team_name.value = pending.teamName || '';
  form.invite_code.value = pending.inviteCode || '';
  updateTeamSection();
  syncFilledFields();
}

// Načtení se nepovedlo (výpadek sítě, Supabase…). Formulář se NESMÍ ukázat
// prázdný: vypadal by jako „zatím bez přihlášky“ a jeho uložení by přepsalo
// skutečnou přihlášku (poznámku, tým — tým o jednom členovi by se smazal).
function showLoadError(error) {
  console.error(error);
  // Přihlášení skončilo dřív, než se stránka načetla — formulář ještě nikdo
  // nevyplnil, takže rovnou na přihlášení.
  if (isSessionExpiredError(error)) {
    // Uloženou session nejdřív smazat: server ji odmítl, ale /prihlaseni
    // by ji měl za platnou a poslal uživatele zpátky sem — pořád dokola
    // (např. při opožděných hodinách v zařízení).
    clearLocalSession();
    window.location.replace('/prihlaseni');
    return false;
  }
  contentEl.hidden = true;
  subEl.textContent = '';
  FormErrors.form(loadErrorEl, 'Profil se nepodařilo načíst. Zkontrolujte připojení k internetu a zkuste to znovu.', {
    label: 'Zkusit znovu',
    onClick: async (btn) => {
      FormErrors.busy(btn, true);
      await loadAndRender();
      FormErrors.busy(btn, false);
    },
  });
  return false;
}

// Vrací false, když se data nepodařilo načíst (formulář pak zůstane skrytý).
// keepForm: po akci v týmu (přejmenování, odebrání, předání kapitánství)
// překreslit jen kartu týmu — přihláška se nezměnila a rozepsané, ještě
// neuložené údaje ve formuláři (poznámka, strava…) nesmí zmizet.
async function loadAndRender({ keepForm = false } = {}) {
  const { data: profile, error: profileError } = await supabaseClient
    .from('profiles')
    .select('first_name, last_name, phone')
    .eq('id', currentUser.id)
    .single();
  if (profileError) return showLoadError(profileError);

  if (profile) headingEl.textContent = 'Ahoj, ' + profile.first_name + '!';
  // Telefon a e-mail v Nastavení účtu jen při prvním načtení — pozdější
  // obnovení (po uložení přihlášky, akci v týmu…) by přepsalo, co má
  // uživatel v těch polích rozepsané a ještě neuložené.
  if (profile && !accountFieldsFilled) {
    document.getElementById('profile-firstname').value = profile.first_name || '';
    document.getElementById('profile-lastname').value = profile.last_name || '';
    const knownPrefixes = ['+420', '+421'];
    const matchedPrefix = knownPrefixes.find((p) => profile.phone?.startsWith(p));
    if (matchedPrefix) {
      document.getElementById('profile-phone-prefix').value = matchedPrefix;
      document.getElementById('profile-phone-number').value = profile.phone.slice(matchedPrefix.length);
    }
    document.getElementById('new-email').value = currentUser.email;
    accountFieldsFilled = true;
  }
  subEl.textContent = currentUser.email;

  const { data: registration, error: registrationError } = await supabaseClient
    .from('tournament_registrations')
    .select('category, experience, interested_in_food, interested_in_sleepover, note, payment_status, team_id, teams(name, created_by)')
    .eq('profile_id', currentUser.id)
    .eq('event_year', EVENT_YEAR)
    .maybeSingle();
  if (registrationError) return showLoadError(registrationError);

  currentTeamId = registration ? registration.team_id : null;
  currentTeamName = registration?.teams?.name || '';
  const keepOption = document.getElementById('keep-team-option');

  if (registration) {
    if (!keepForm) {
      form.category.value = registration.category || '';
      form.experience.value = registration.experience || '';
      form.interested_in_food.checked = !!registration.interested_in_food;
      form.interested_in_sleepover.checked = !!registration.interested_in_sleepover;
      form.note.value = registration.note || '';
    }
    paymentStatusEl.textContent = registration.payment_status === 'paid' ? 'Zaplaceno' : 'Nezaplaceno (platba na místě v hotovosti)';

    if (registration.teams) {
      keepOption.hidden = false;
      if (!keepForm) form.team_mode.value = 'ponechat';
      teamCard.hidden = false;
      const isCaptain = registration.teams.created_by === currentUser.id;

      // Název týmu si zadává uživatel sám — nikdy ho nevkládat přes
      // innerHTML (stored XSS), jen jako textContent uzlů.
      teamInfo.textContent = '';
      teamInfo.appendChild(document.createTextNode('Tým: '));
      const teamNameEl = document.createElement('strong');
      teamNameEl.style.color = 'var(--white)';
      teamNameEl.textContent = registration.teams.name;
      teamInfo.appendChild(teamNameEl);
      if (isCaptain) {
        // Kód týmu databáze vydá jen kapitánovi (my_team_invite_code),
        // členové ho ze serveru vůbec nedostanou.
        const { data: inviteCode, error: codeError } = await supabaseClient.rpc('my_team_invite_code', { p_event_year: EVENT_YEAR });
        teamInfo.appendChild(document.createElement('br'));
        teamInfo.appendChild(document.createTextNode('Kód týmu pro připojení dalších členů: '));
        const codeEl = document.createElement('strong');
        if (codeError || !inviteCode) {
          if (codeError) translateDbError(codeError);
          codeEl.textContent = 'nepodařilo se načíst, obnovte stránku';
        } else {
          codeEl.style.color = 'var(--hot-orange)';
          codeEl.textContent = inviteCode;
        }
        teamInfo.appendChild(codeEl);
      }

      document.getElementById('team-rename-wrap').hidden = !isCaptain;
      document.getElementById('team-rename-input').value = registration.teams.name;

      await loadTeamMembers(isCaptain);
    } else {
      keepOption.hidden = true;
      form.team_mode.value = 'sam';
      teamCard.hidden = true;
    }
  } else {
    // Žádná přihláška (třeba právě zrušená): formulář vyprázdnit a kartu
    // týmu schovat — tým mohl zaniknout a jeho kód už neplatí.
    keepOption.hidden = true;
    teamCard.hidden = true;
    form.category.value = '';
    form.experience.value = '';
    form.note.value = '';
    form.team_mode.value = 'sam';
    form.team_name.value = '';
    form.invite_code.value = '';
    form.interested_in_food.checked = false;
    form.interested_in_sleepover.checked = false;
    paymentStatusEl.textContent = 'Zatím nemáte vyplněnou přihlášku na turnaj.';
  }

  // Hodnoty výše se nastavily přímo přes .value, což nevyvolá 'input'/
  // 'change' — sekce Tým ani oranžový rámeček by se jinak neaktualizovaly.
  updateTeamSection();
  syncFilledFields();
  document.getElementById('cancel-registration-btn').hidden = !registration;
  FormErrors.clear(form, loadErrorEl);
  contentEl.hidden = false;
  return true;
}

// ─── Výsledek změny e-mailu ───
// Odkazy z potvrzovacích e-mailů (viz emailForm níže) vedou sem. Supabase
// přidá do adresy výsledek: #message=… (první ze dvou odkazů potvrzen),
// #access_token=…&type=email_change (změna hotová) nebo #error=…. Adresu si
// bereme z doby načtení (INITIAL_URL_HASH), klient ji po zpracování smaže.
// Výsledek se uloží i do sessionStorage, kdyby odkaz otevřel nepřihlášený
// prohlížeč — ukáže se po přihlášení.
const EMAIL_CHANGE_RESULT_KEY = 'fr_email_change_result';

function readEmailChangeResult() {
  const params = new URLSearchParams(INITIAL_URL_HASH.slice(1));
  let result = null;
  if (params.get('error')) {
    result = { ok: false, text: 'Odkaz pro změnu e-mailu je neplatný nebo vypršel. Pokud se adresa nezměnila, zadejte ji prosím znovu.' };
  } else if (params.get('type') === 'email_change') {
    result = { ok: true, text: 'E-mailová adresa byla změněna.' };
  } else if (params.get('message')) {
    result = { ok: true, text: 'Odkaz je potvrzený. Změnu ještě dokončete odkazem z e-mailu, který přišel na druhou adresu.' };
  }
  if (!result) return;
  history.replaceState(null, '', window.location.pathname + window.location.search);
  try { sessionStorage.setItem(EMAIL_CHANGE_RESULT_KEY, JSON.stringify(result)); } catch { /* soukromý režim */ }
}

function showEmailChangeResult() {
  let result = null;
  try {
    result = JSON.parse(sessionStorage.getItem(EMAIL_CHANGE_RESULT_KEY));
    sessionStorage.removeItem(EMAIL_CHANGE_RESULT_KEY);
  } catch { /* soukromý režim */ }
  if (!result) return;
  const messageEl = document.getElementById('email-message');
  if (result.ok) FormErrors.success(messageEl, result.text);
  else FormErrors.form(messageEl, result.text);
  messageEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

readEmailChangeResult();

(async () => {
  const session = await requireSession();
  if (!session) return;
  currentUser = session.user;
  refreshOrganizerFlag().then((isOrganizer) => {
    document.getElementById('organizer-card').hidden = !isOrganizer;
  });

  const pending = getPendingRegistration(currentUser);
  // Už existující přihláška = rozpracovaná už jednou prošla; jen ji smazat
  // z metadat, neodesílat znovu (přepsala by pozdější úpravy).
  const alreadyRegistered = pending ? await hasTournamentRegistration(currentUser.id) : null;
  if (pending && alreadyRegistered) {
    currentUser = (await clearPendingRegistration()) || currentUser;
    await loadAndRender();
  } else if (pending && alreadyRegistered === false) {
    try {
      await completeTournamentRegistration(pending);
      currentUser = (await clearPendingRegistration()) || currentUser;
      await loadAndRender();
    } catch (err) {
      // Necháváme v metadatech účtu, ať to nezmizí beze stopy — načteme
      // aktuální (prázdný) stav a pak formulář přepíšeme rozpracovanými
      // údaji, ať je uživatel může rovnou opravit a znovu odeslat.
      await loadAndRender();
      applyPendingFields(pending);
      FormErrors.form(topMessageEl, 'Dokončení přihlášky z registrace se nepovedlo: ' + err.message + ' Opravte prosím údaje níže a uložte znovu.');
      if (registrationErrorField(err, pending.teamMode) === 'invite_code') {
        FormErrors.field(form.invite_code, err.message);
      }
    }
  } else {
    await loadAndRender();
  }
  if (!contentEl.hidden) showEmailChangeResult();
})();

// Chyba při uložení přihlášky: chyby kódu týmu (neplatný kód, plný tým)
// patří k poli s kódem, ostatní (např. kapitán nemůže odejít) do boxu
// u tlačítka. DB hlášky z raise exception jsou česky, viz translateDbError().
function showRegistrationError(err, teamMode) {
  const field = registrationErrorField(err, teamMode);
  if (field && form[field]) {
    FormErrors.field(form[field], err.message);
    FormErrors.focusFirst(form);
  } else {
    FormErrors.form(regMessageEl, err.message);
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(form, regMessageEl);
  FormErrors.clear(form, topMessageEl);

  // Bez zobrazené sekce Tým (mimo turnajový víkend) se ukládá vždy bez týmu.
  const teamMode = teamModeSection.hidden ? 'sam' : form.team_mode.value;
  const teamName = form.team_name.value.trim();
  const inviteCode = form.invite_code.value.trim();
  if (teamMode === 'zalozit' && !teamName) FormErrors.field(form.team_name, 'Zadejte název týmu.');
  else if (teamMode === 'zalozit') validateMaxLength(form.team_name, FIELD_LIMITS.teamName, 'Název týmu');
  validateMaxLength(form.note, FIELD_LIMITS.note, 'Poznámka');
  if (teamMode === 'pripojit' && !inviteCode) FormErrors.field(form.invite_code, 'Zadejte kód týmu.');
  if (!form.category.value) FormErrors.field(form.category, 'Vyberte kategorii účasti.');
  if (FormErrors.focusFirst(form)) return;

  // Odchod z týmu (jiná volba týmu nebo sobota, která tým mít nemůže) jen
  // po potvrzení — jedním kliknutím na Uložit se to stát nesmí.
  if (currentTeamId && teamMode !== 'ponechat') {
    const reason = teamModeSection.hidden ? 'Sobotní účast nemůže být v týmu. ' : '';
    const deleted = currentTeamSize <= 1 ? ' Jste v něm sami, takže se tým smaže.' : '';
    if (!confirm(reason + 'Uložením odejdete z týmu „' + currentTeamName + '“.' + deleted + ' Pokračovat?')) return;
  }

  FormErrors.busy(submitBtn, true);
  try {
    await completeTournamentRegistration({
      category: form.category.value,
      experience: form.experience.value,
      interestedInFood: form.interested_in_food.checked,
      interestedInSleepover: form.interested_in_sleepover.checked,
      note: form.note.value.trim(),
      teamMode,
      teamName,
      inviteCode,
    });
    if (getPendingRegistration(currentUser)) {
      currentUser = (await clearPendingRegistration()) || currentUser;
    }
    await loadAndRender();
    FormErrors.success(regMessageEl, 'Přihláška uložena.');
  } catch (err) {
    showRegistrationError(err, teamMode);
  }
  FormErrors.busy(submitBtn, false);
});

document.getElementById('cancel-registration-btn').addEventListener('click', async () => {
  if (!confirm('Opravdu chcete zrušit svou přihlášku na turnaj?')) return;
  FormErrors.clear(form, regMessageEl);

  const { error } = await supabaseClient
    .from('tournament_registrations')
    .delete()
    .eq('profile_id', currentUser.id)
    .eq('event_year', EVENT_YEAR);

  if (error) {
    // Typicky kapitán týmu s dalšími členy (hlídá trigger v DB).
    FormErrors.form(regMessageEl, translateDbError(error));
    return;
  }
  await loadAndRender();
  FormErrors.success(regMessageEl, 'Přihláška na turnaj byla zrušena.');
});

document.getElementById('team-rename-btn').addEventListener('click', async () => {
  const input = document.getElementById('team-rename-input');
  const btn = document.getElementById('team-rename-btn');
  const newName = input.value.trim();
  FormErrors.clearField(input);
  teamMessageEl.className = 'form-message';
  if (!currentTeamId) return;
  // Chyba u pole (aria-invalid + aria-describedby), ne v boxu nahoře.
  if (!newName) FormErrors.field(input, 'Zadejte nový název týmu.');
  else validateMaxLength(input, FIELD_LIMITS.teamName, 'Název týmu');
  if (input.classList.contains('input-error')) {
    input.focus();
    return;
  }

  FormErrors.busy(btn, true);
  const { error } = await supabaseClient.from('teams').update({ name: newName }).eq('id', currentTeamId);
  FormErrors.busy(btn, false);
  if (error) {
    FormErrors.form(teamMessageEl, translateDbError(error));
    return;
  }
  await loadAndRender({ keepForm: true });
  FormErrors.success(teamMessageEl, 'Tým byl přejmenován.');
});

document.getElementById('delete-account-btn').addEventListener('click', async () => {
  if (!confirm('Opravdu chcete smazat svůj účet a všechny údaje v něm? Tento krok nejde vrátit.')) return;

  const btn = document.getElementById('delete-account-btn');
  const msg = document.getElementById('delete-message');
  msg.className = 'form-message';
  FormErrors.busy(btn, true);

  // Kapitána týmu s dalšími členy DB odmítne (musí nejdřív předat
  // kapitánství), chybová hláška pak přijde odtud.
  const { error } = await supabaseClient.rpc('delete_my_account', { p_event_year: EVENT_YEAR });
  if (error) {
    FormErrors.form(msg, translateDbError(error));
    FormErrors.busy(btn, false);
    return;
  }
  await signOutAndClear();
  alert('Účet byl smazán.');
  window.location.href = '/';
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  await signOutAndClear();
  window.location.href = '/';
});

const nameForm = document.getElementById('name-form');
const nameMessageEl = document.getElementById('name-message');
nameForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(nameForm, nameMessageEl);
  const firstInput = document.getElementById('profile-firstname');
  const lastInput = document.getElementById('profile-lastname');
  const firstName = firstInput.value.trim();
  const lastName = lastInput.value.trim();
  if (!firstName) FormErrors.field(firstInput, 'Zadejte jméno.');
  else validateMaxLength(firstInput, FIELD_LIMITS.name, 'Jméno');
  if (!lastName) FormErrors.field(lastInput, 'Zadejte příjmení.');
  else validateMaxLength(lastInput, FIELD_LIMITS.name, 'Příjmení');
  if (FormErrors.focusFirst(nameForm)) return;

  const btn = document.getElementById('name-submit-btn');
  FormErrors.busy(btn, true);
  const { error } = await supabaseClient
    .from('profiles')
    .update({ first_name: firstName, last_name: lastName })
    .eq('id', currentUser.id);
  FormErrors.busy(btn, false);

  if (error) {
    FormErrors.form(nameMessageEl, translateDbError(error));
    return;
  }
  firstInput.value = firstName;
  lastInput.value = lastName;
  headingEl.textContent = 'Ahoj, ' + firstName + '!';
  FormErrors.success(nameMessageEl, 'Jméno bylo změněno.');
});

const phoneForm = document.getElementById('phone-form');
const phoneMessageEl = document.getElementById('phone-message');
phoneForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(phoneForm, phoneMessageEl);
  const prefix = document.getElementById('profile-phone-prefix').value;
  const numberInput = document.getElementById('profile-phone-number');
  const number = numberInput.value.trim();
  if (!isValidPhoneNumber(number)) {
    FormErrors.field(numberInput, 'Zadejte telefonní číslo bez mezer – přesně 9 číslic.');
    FormErrors.focusFirst(phoneForm);
    return;
  }

  const btn = document.getElementById('phone-submit-btn');
  FormErrors.busy(btn, true);
  const { error } = await supabaseClient
    .from('profiles')
    .update({ phone: prefix + number })
    .eq('id', currentUser.id);
  FormErrors.busy(btn, false);

  if (error) {
    FormErrors.form(phoneMessageEl, translateDbError(error));
  } else {
    FormErrors.success(phoneMessageEl, 'Telefon byl změněn.');
  }
});

const emailForm = document.getElementById('email-form');
const emailMessageEl = document.getElementById('email-message');
emailForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(emailForm, emailMessageEl);
  const emailInput = document.getElementById('new-email');
  const newEmail = emailInput.value.trim();
  if (validateEmailField(emailInput) && newEmail.toLowerCase() === (currentUser.email || '').toLowerCase()) {
    FormErrors.field(emailInput, 'Tohle je vaše současná e-mailová adresa.');
  }
  if (FormErrors.focusFirst(emailForm)) return;

  const btn = document.getElementById('email-submit-btn');
  FormErrors.busy(btn, true);
  // Supabase ve výchozím nastavení vyžaduje potvrzení odkazem poslaným
  // na starý i nový e-mail, než se změna skutečně projeví — session
  // uživatele zatím zůstává na staré adrese.
  let error;
  try {
    // Odkazy z potvrzovacích e-mailů vedou zpět sem, výsledek ukáže
    // showEmailChangeResult() (bez emailRedirectTo by vedly na výchozí
    // adresu ze Supabase, kde se nic nezobrazí).
    ({ error } = await supabaseClient.auth.updateUser(
      { email: newEmail },
      { emailRedirectTo: window.location.origin + '/profil' }
    ));
  } catch (err) {
    error = err;
  }
  FormErrors.busy(btn, false);

  if (error) {
    const code = authErrorCode(error);
    if (['email_exists', 'user_already_exists', 'email_address_invalid'].includes(code)) {
      // Obecně — nepotvrzujeme, jestli adresu už někdo používá.
      FormErrors.field(emailInput, 'Na tuto adresu e-mail změnit nejde. Zkuste prosím jinou.');
      FormErrors.focusFirst(emailForm);
    } else {
      FormErrors.form(emailMessageEl, translateAuthError(error));
    }
  } else {
    FormErrors.success(emailMessageEl, 'Na starou i novou e-mailovou adresu jsme poslali odkaz pro potvrzení změny.');
  }
});

const passwordForm = document.getElementById('password-form');
const passwordMessageEl = document.getElementById('password-message');
passwordForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(passwordForm, passwordMessageEl);
  const passwordInput = document.getElementById('new-password');
  const againInput = document.getElementById('new-password-again');
  const newPassword = passwordInput.value;
  if (!newPassword) {
    FormErrors.field(passwordInput, 'Zadejte nové heslo.');
  } else if (passwordProblem(newPassword)) {
    FormErrors.field(passwordInput, passwordProblem(newPassword));
  } else if (newPassword !== againInput.value) {
    FormErrors.field(againInput, 'Hesla se neshodují.');
  }
  if (FormErrors.focusFirst(passwordForm)) return;

  const btn = document.getElementById('password-submit-btn');
  FormErrors.busy(btn, true);
  let error;
  try {
    ({ error } = await supabaseClient.auth.updateUser({ password: newPassword }));
  } catch (err) {
    error = err;
  }
  FormErrors.busy(btn, false);

  if (error) {
    const code = authErrorCode(error);
    if (code === 'weak_password' || code === 'same_password') {
      FormErrors.field(passwordInput, translateAuthError(error));
      FormErrors.focusFirst(passwordForm);
    } else {
      FormErrors.form(passwordMessageEl, translateAuthError(error));
    }
  } else {
    passwordForm.reset();
    FormErrors.success(passwordMessageEl, 'Heslo bylo změněno.');
  }
});
