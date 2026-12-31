// /prihlaseni
const form = document.getElementById('login-form');
const messageEl = document.getElementById('form-message');
const subtitleEl = document.getElementById('subtitle');
const submitBtn = document.getElementById('submit-btn');
const loginBox = document.querySelector('.login-box');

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
  btn.disabled = true;
  const { error } = await supabaseClient.auth.resend({
    type: 'signup',
    email: form.email.value.trim(),
    options: { emailRedirectTo: window.location.origin + '/prihlaseni' },
  });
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
      await completeTournamentRegistration(pending);
      await clearPendingRegistration();
    } catch (err) {
      // Necháváme v metadatech účtu — profil se o dokončení pokusí znovu
      // a případnou chybu tam uživateli ukáže, ať o rozpracovanou přihlášku
      // nepřijde bez varování.
      console.error(err);
    }
  }
  window.location.href = '/profil';
}

(async () => {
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

  FormErrors.busy(submitBtn, true);
  let result;
  try {
    result = await supabaseClient.auth.signInWithPassword({
      email: form.email.value.trim(),
      password: form.password.value,
    });
  } catch (err) {
    result = { error: err };
  }

  if (result.error) {
    showLoginError(result.error);
    FormErrors.busy(submitBtn, false);
    return;
  }

  await afterLogin(result.data.user);
});
