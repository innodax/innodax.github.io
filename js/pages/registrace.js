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

// ─── Captcha (Cloudflare Turnstile) ───
// Dokud je TURNSTILE_SITE_KEY jen TODO placeholder, captcha se nenačte vůbec
// (ani skript od Cloudflare) a signUp proběhne bez ní (viz supabase-config.js).
const turnstileEnabled = typeof TURNSTILE_SITE_KEY === 'string' && !TURNSTILE_SITE_KEY.startsWith('TODO');
let turnstileToken = null;

function resetTurnstile() {
  // Token je jednorázový, po každém pokusu je potřeba nový.
  if (turnstileEnabled && window.turnstile) window.turnstile.reset();
  turnstileToken = null;
}

if (turnstileEnabled) {
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.async = true;
  script.addEventListener('load', () => {
    window.turnstile.render('#turnstile-widget', {
      sitekey: TURNSTILE_SITE_KEY,
      callback: (token) => { turnstileToken = token; },
      'expired-callback': () => { turnstileToken = null; },
    });
  });
  document.head.appendChild(script);
}

// ─── Odeslání ───

// Všechny chyby najednou, každá u svého pole. Vrací true, když je vše v pořádku.
function validate() {
  if (!form.firstname.value.trim()) FormErrors.field(form.firstname, 'Zadejte jméno.');
  if (!form.lastname.value.trim()) FormErrors.field(form.lastname, 'Zadejte příjmení.');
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
  if (!teamSection.hidden && teamMode === 'zalozit' && !form.team_name.value.trim()) {
    FormErrors.field(form.team_name, 'Zadejte název týmu.');
  }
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
function showRegistrationDone(email) {
  document.getElementById('reg-done-email').textContent = email;
  form.hidden = true;
  document.getElementById('reg-done').hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(form, messageEl);
  if (!validate()) return;

  if (turnstileEnabled && !turnstileToken) {
    FormErrors.form(messageEl, 'Potvrďte prosím, že nejste robot.');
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
        captchaToken: turnstileToken || undefined,
      },
    }));
  } catch (err) {
    error = err;
  }

  if (error) {
    resetTurnstile();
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
    window.location.href = '/profil';
    return;
  }

  showRegistrationDone(email);
});
