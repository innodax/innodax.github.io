// /zapomenute-heslo
const form = document.getElementById('forgot-form');
const messageEl = document.getElementById('form-message');
const subtitleEl = document.getElementById('subtitle');
const submitBtn = document.getElementById('submit-btn');
const captcha = setupCaptcha(document.getElementById('captcha'));

// E-mail předvyplněný z přihlášení nebo registrace (sessionStorage).
// Starší odkazy s ?email=… v adrese se ještě přečtou a adresa se hned
// vyčistí, ať e-mail nezůstane v historii.
const urlEmail = new URLSearchParams(window.location.search).get('email');
if (urlEmail) history.replaceState(null, '', window.location.pathname);
const prefill = takeRememberedEmail() || urlEmail;
if (prefill) form.email.value = prefill;

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(form, messageEl);
  if (!validateEmailField(form.email)) {
    FormErrors.focusFirst(form);
    return;
  }
  if (captcha.missing()) {
    FormErrors.form(messageEl, CAPTCHA_MISSING_MESSAGE);
    return;
  }

  FormErrors.busy(submitBtn, true);
  let error;
  try {
    ({ error } = await supabaseClient.auth.resetPasswordForEmail(form.email.value.trim(), {
      redirectTo: window.location.origin + '/nove-heslo',
      captchaToken: captcha.token(),
    }));
  } catch (err) {
    error = err;
  }
  captcha.reset();
  FormErrors.busy(submitBtn, false);

  if (error) {
    FormErrors.form(messageEl, translateAuthError(error));
    return;
  }

  // Schválně stejná odpověď, ať e-mail existuje nebo ne — přes tenhle
  // formulář nejde zjistit, které e-maily jsou zaregistrované.
  form.hidden = true;
  subtitleEl.textContent = '';
  FormErrors.success(messageEl, 'Pokud je e-mail zaregistrovaný, poslali jsme na něj odkaz pro obnovení hesla. Zkontrolujte i složku se spamem.');
  // Odeslané tlačítko zmizelo s formulářem — focus na potvrzení, ať
  // klávesnice nezačíná od začátku stránky a čtečka zprávu oznámí.
  messageEl.tabIndex = -1;
  messageEl.focus();
});
