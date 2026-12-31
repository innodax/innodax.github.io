// /registrace — založení účtu + přihláška na turnaj v jednom formuláři.
const form = document.getElementById('reg-form');
// Chyby, které se netýkají jednoho pole (server, síť, captcha), se ukazují
// u tlačítka Odeslat — tam, kde uživatel zrovna je.
const messageEl = document.getElementById('submit-message');
const submitBtn = document.getElementById('submit-btn');
const teamSection = document.getElementById('team-section');

// Přihlášený uživatel už účet má — místo formuláře pro nový účet ho pošleme
// do profilu, kde přihlášku vidí a upraví. replace(), ať ho tlačítko Zpět
// nevrací znovu sem do smyčky přesměrování.
supabaseClient.auth.getSession().then(({ data: { session } }) => {
  if (session) window.location.replace('/profil');
});

setupPhoneInput(form.phone_number, form.phone_prefix);
setupFilledState(form);
setupTeamSection(form, teamSection, 'pozdeji');

// Captcha (Cloudflare Turnstile), viz js/captcha.js.
const captcha = setupCaptcha(document.getElementById('turnstile-widget'));

// ─── Odeslání ───

// Všechny chyby najednou, každá u svého pole. Vrací true, když je vše v pořádku.
function validate() {
  if (!form.firstname.value.trim()) FormErrors.field(form.firstname, 'Zadejte jméno.');
  else validateMaxLength(form.firstname, FIELD_LIMITS.name, 'Jméno');
  if (!form.lastname.value.trim()) FormErrors.field(form.lastname, 'Zadejte příjmení.');
  else validateMaxLength(form.lastname, FIELD_LIMITS.name, 'Příjmení');
  validateEmailField(form.email);
  if (!isValidPhoneNumber(form.phone_number.value.trim())) {
    FormErrors.field(form.phone_number, 'Zadejte telefonní číslo bez mezer – přesně 9 číslic.');
  }

  const passwordError = passwordProblem(form.password.value);
  if (passwordError) {
    FormErrors.field(form.password, passwordError);
  } else if (form.password.value !== form.password_again.value) {
    FormErrors.field(form.password_again, 'Hesla se neshodují.');
  }

  if (!form.category.value) FormErrors.field(form.category, 'Vyberte kategorii účasti.');
  const teamMode = form.team_mode.value;
  if (!teamSection.hidden && teamMode === 'zalozit') {
    if (!form.team_name.value.trim()) FormErrors.field(form.team_name, 'Zadejte název týmu.');
    else validateMaxLength(form.team_name, FIELD_LIMITS.teamName, 'Název týmu');
  }
  validateMaxLength(form.note, FIELD_LIMITS.note, 'Poznámka');
  if (!teamSection.hidden && teamMode === 'pripojit' && !form.invite_code.value.trim()) {
    FormErrors.field(form.invite_code, 'Zadejte kód týmu.');
  }

  if (!form.gdpr_consent.checked) {
    FormErrors.field(form.gdpr_consent, 'Bez souhlasu se zpracováním osobních údajů se registrovat nelze.');
  }

  return !FormErrors.focusFirst(form);
}

function pendingRegistrationFromForm() {
  // Bez zobrazené sekce Tým (mimo turnajový víkend) se registruje bez týmu;
  // „Doplním později“ je pro databázi totéž co bez týmu.
  const teamMode = teamSection.hidden || form.team_mode.value === 'pozdeji' ? 'sam' : form.team_mode.value;
  return {
    category: form.category.value,
    experience: form.experience.value,
    interestedInFood: form.interested_in_food.checked,
    interestedInSleepover: form.interested_in_sleepover.checked,
    note: form.note.value.trim(),
    teamMode,
    teamName: form.team_name.value.trim(),
    inviteCode: form.invite_code.value.trim(),
  };
}

function showSignUpError(error) {
  const code = authErrorCode(error);
  if (['user_already_exists', 'email_exists', 'email_address_invalid'].includes(code)) {
    FormErrors.field(form.email, translateAuthError(error));
    FormErrors.focusFirst(form);
  } else if (code === 'weak_password') {
    FormErrors.field(form.password, translateAuthError(error));
    FormErrors.focusFirst(form);
  } else {
    FormErrors.form(messageEl, translateAuthError(error));
  }
}

// Po úspěšné registraci (čeká se na potvrzení e-mailu) formulář nahradí
// potvrzení s dalším krokem — místo zelené hlášky nad vyprázdněným
// formulářem, kterou by uživatel snadno přehlédl.
//
// Supabase u e-mailu, který už má účet, vrací stejnou odpověď jako u nového
// (nesmí prozradit, že účet existuje) a e-mail nepošle — proto je v textu
// i rada pro ty, kdo se registrovali už dřív, a tlačítko pro nové odeslání.
function showRegistrationDone(email) {
  document.getElementById('reg-done-email').textContent = email;
  document.getElementById('reg-done-forgot').addEventListener('click', () => rememberEmailForNextPage(email));
  const resendBtn = document.getElementById('reg-done-resend');
  const resendMessageEl = document.getElementById('reg-done-message');
  // Supabase se zapnutou captchou ji chce i u opakovaného odeslání.
  const resendCaptcha = setupCaptcha(document.getElementById('reg-done-captcha'));
  resendBtn.addEventListener('click', async () => {
    if (resendCaptcha.missing()) {
      FormErrors.form(resendMessageEl, CAPTCHA_MISSING_MESSAGE);
      return;
    }
    FormErrors.busy(resendBtn, true);
    let error;
    try {
      ({ error } = await supabaseClient.auth.resend({
        type: 'signup',
        email,
        options: {
          emailRedirectTo: window.location.origin + '/prihlaseni',
          captchaToken: resendCaptcha.token(),
        },
      }));
    } catch (err) {
      error = err;
    }
    resendCaptcha.reset();
    FormErrors.busy(resendBtn, false);
    if (error) FormErrors.form(resendMessageEl, translateAuthError(error));
    else FormErrors.success(resendMessageEl, 'E-mail jsme poslali znovu. Zkontrolujte schránku, případně i spam.');
  });
  form.hidden = true;
  document.getElementById('reg-done').hidden = false;
  // Focus na nadpis potvrzení: odeslané tlačítko zmizelo s formulářem
  // (klávesnice by začínala od začátku stránky) a čtečka potvrzení oznámí.
  document.getElementById('reg-done-heading').focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(form, messageEl);
  if (!validate()) return;

  if (captcha.missing()) {
    FormErrors.form(messageEl, CAPTCHA_MISSING_MESSAGE);
    return;
  }

  const email = form.email.value.trim();
  const pending = pendingRegistrationFromForm();

  FormErrors.busy(submitBtn, true);
  let data, error;
  try {
    ({ data, error } = await supabaseClient.auth.signUp({
      email,
      password: form.password.value,
      options: {
        data: {
          first_name: form.firstname.value.trim(),
          last_name: form.lastname.value.trim(),
          phone: form.phone_prefix.value + form.phone_number.value.trim(),
          consent: form.gdpr_consent.checked ? 'true' : 'false',
          [PENDING_REGISTRATION_META_KEY]: pending,
        },
        emailRedirectTo: window.location.origin + '/prihlaseni',
        captchaToken: captcha.token(),
      },
    }));
  } catch (err) {
    error = err;
  }

  if (error) {
    captcha.reset();
    FormErrors.busy(submitBtn, false);
    showSignUpError(error);
    return;
  }

  if (data.session) {
    // Potvrzování e-mailu je vypnuté — přihláška jde uložit rovnou. Když se
    // to nepovede (např. plný tým), účet už existuje a rozpracované údaje
    // zůstávají v metadatech: profil je načte a ukáže chybu k opravě.
    try {
      await completeTournamentRegistration(pending);
      await clearPendingRegistration();
    } catch (err) {
      console.error(err);
    }
    window.location.replace('/profil'); // bez záznamu v historii — Zpět nevede zpět na formulář
    return;
  }

  showRegistrationDone(email);
});
