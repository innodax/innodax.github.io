// /nove-heslo — cíl odkazu „obnovit heslo“ z e-mailu.
const subtitleEl = document.getElementById('subtitle');
const messageEl = document.getElementById('form-message');
const resetForm = document.getElementById('reset-form');
const invalidLinkHint = document.getElementById('invalid-link-hint');
const loggedInHint = document.getElementById('logged-in-hint');
const submitBtn = document.getElementById('submit-btn');

(async () => {
  // Odkaz z e-mailu nese v adrese za # obnovovací token (type=recovery),
  // nebo chybu (error=…, např. když odkaz vypršel). supabase-js token sám
  // zpracuje (detectSessionInUrl) a založí dočasnou session, se kterou jde
  // zavolat updateUser({ password }). Adresu si bereme z doby načtení
  // (INITIAL_URL_HASH), klient ji po zpracování smaže.
  const params = new URLSearchParams(INITIAL_URL_HASH.slice(1));
  const fromRecoveryLink = params.get('type') === 'recovery' && !params.get('error');
  const { data: { session } } = await supabaseClient.auth.getSession();

  if (session && fromRecoveryLink) {
    subtitleEl.textContent = 'Zadejte nové heslo ke svému účtu.';
    resetForm.hidden = false;
  } else if (session) {
    // Přihlášený uživatel bez odkazu z e-mailu (stránku otevřel ručně nebo
    // odkaz vypršel) — heslo si mění v profilu.
    subtitleEl.textContent = '';
    loggedInHint.hidden = false;
  } else {
    subtitleEl.textContent = '';
    invalidLinkHint.hidden = false;
  }
})();

resetForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  FormErrors.clear(resetForm, messageEl);

  const password = resetForm.password.value;
  const passwordError = passwordProblem(password);
  if (passwordError) {
    FormErrors.field(resetForm.password, passwordError);
  } else if (password !== resetForm.password_again.value) {
    FormErrors.field(resetForm.password_again, 'Hesla se neshodují.');
  }
  if (FormErrors.focusFirst(resetForm)) return;

  FormErrors.busy(submitBtn, true);
  let error;
  try {
    ({ error } = await supabaseClient.auth.updateUser({ password }));
  } catch (err) {
    error = err;
  }

  if (error) {
    FormErrors.busy(submitBtn, false);
    const code = authErrorCode(error);
    if (code === 'weak_password' || code === 'same_password') {
      FormErrors.field(resetForm.password, translateAuthError(error));
      FormErrors.focusFirst(resetForm);
    } else {
      FormErrors.form(messageEl, translateAuthError(error));
    }
    return;
  }

  window.location.replace('/profil'); // bez záznamu v historii — Zpět nevede zpět na formulář
});
