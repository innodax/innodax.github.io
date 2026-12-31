// /prihlaseni
const form = document.getElementById('login-form');
const messageEl = document.getElementById('form-message');
const subtitleEl = document.getElementById('subtitle');
const submitBtn = document.getElementById('submit-btn');
const loginBox = document.querySelector('.login-box');
// Captcha pro přihlášení i opakované odeslání potvrzovacího e-mailu.
const captcha = setupCaptcha(document.getElementById('captcha'));

function forgotUrl() {
  const email = form.email.value.trim();
  return '/zapomenute-heslo' + (email ? '?email=' + encodeURIComponent(email) : '');
}

// Vyplněný e-mail se předá na stránku zapomenutého hesla, ať ho uživatel
// nemusí psát znovu.
const forgotLink = document.getElementById('forgot-link');
forgotLink.addEventListener('click', () => { forgotLink.href = forgotUrl(); });

function validate() {
  validateEmailField(form.email);
  if (!form.password.value) FormErrors.field(form.password, 'Zadejte heslo.');
  return !FormErrors.focusFirst(form);
}

async function resendConfirmation(btn) {
  FormErrors.clearField(form.email);
  if (!validateEmailField(form.email)) {
    FormErrors.focusFirst(form);
    return;
  }
  if (captcha.missing()) {
    FormErrors.form(messageEl, CAPTCHA_MISSING_MESSAGE, { label: btn.textContent, onClick: resendConfirmation });
    return;
  }
  btn.disabled = true;
  let error;
  try {
    ({ error } = await supabaseClient.auth.resend({
      type: 'signup',
      email: form.email.value.trim(),
      options: {
        emailRedirectTo: window.location.origin + '/prihlaseni',
        captchaToken: captcha.token(),
      },
    }));
  } catch (err) {
    error = err;
  }
  captcha.reset();
  btn.disabled = false;
  if (error) {
    FormErrors.form(messageEl, translateAuthError(error));
  } else {
    FormErrors.success(messageEl, 'Potvrzovací e-mail jsme poslali znovu. Zkontrolujte schránku, případně i spam.');
  }
}

function showLoginError(error) {
  const code = authErrorCode(error);

  if (code === 'invalid_credentials') {
    // Záměrně obecně — neříkáme, jestli je špatně e-mail, nebo heslo.
    // Hláška je u hesla, protože to se opravuje nejčastěji; heslo vymažeme
    // a vrátíme do něj kurzor. Odkaz na zapomenuté heslo je hned pod
    // formulářem, do hlášky ho nedáváme.
    form.password.value = '';
    FormErrors.field(form.password, translateAuthError(error));
    form.password.focus();
    FormErrors.shake(loginBox);
    return;
  }

  if (code === 'email_not_confirmed') {
    FormErrors.form(messageEl, translateAuthError(error), {
      label: 'Poslat potvrzovací e-mail znovu',
      onClick: resendConfirmation,
    });
    return;
  }

  FormErrors.form(messageEl, translateAuthError(error));
}

async function afterLogin(user) {
  await refreshOrganizerFlag();
  const pending = getPendingRegistration(user);
  if (pending) {
    subtitleEl.textContent = 'Dokončuji přihlášku na turnaj…';
    try {
      const exists = await hasTournamentRegistration(user.id);
      // null = nepodařilo se ověřit → nic neodesílat, profil to zkusí znovu.
      if (exists === false) await completeTournamentRegistration(pending);
      if (exists !== null) await clearPendingRegistration();
    } catch (err) {
      // Necháváme v metadatech účtu — profil se o dokončení pokusí znovu
      // a případnou chybu tam uživateli ukáže, ať o rozpracovanou přihlášku
      // nepřijde bez varování.
      console.error(err);
    }
  }
  window.location.replace('/profil'); // bez záznamu v historii — Zpět nevede zpět na formulář
}

// Potvrzovací odkaz z e-mailu vede sem. Když je prošlý nebo už použitý,
// Supabase přidá do adresy #error=…&error_code=otp_expired. Adresu si
// bereme z doby načtení (INITIAL_URL_HASH), klient ji po zpracování smaže.
function showLinkError() {
  const params = new URLSearchParams(INITIAL_URL_HASH.slice(1));
  if (!params.get('error')) return;
  history.replaceState(null, '', window.location.pathname + window.location.search);
  FormErrors.form(messageEl, 'Odkaz z e-mailu je neplatný nebo vypršel. Pokud jste účet ještě nepotvrdili, zadejte e-mail a pošleme vám nový odkaz. Jinak se rovnou přihlaste.', {
    label: 'Poslat nový potvrzovací e-mail',
    onClick: resendConfirmation,
  });
}

(async () => {
  showLinkError();
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session) {
    subtitleEl.textContent = 'Už jste přihlášeni, přesměrovávám…';
    await afterLogin(session.user);
  }
})();

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(form, messageEl);
  if (!validate()) return;
  if (captcha.missing()) {
    FormErrors.form(messageEl, CAPTCHA_MISSING_MESSAGE);
    return;
  }

  FormErrors.busy(submitBtn, true);
  let result;
  try {
    result = await supabaseClient.auth.signInWithPassword({
      email: form.email.value.trim(),
      password: form.password.value,
      options: { captchaToken: captcha.token() },
    });
  } catch (err) {
    result = { error: err };
  }
  captcha.reset();

  if (result.error) {
    showLoginError(result.error);
    FormErrors.busy(submitBtn, false);
    return;
  }

  await afterLogin(result.data.user);
});
