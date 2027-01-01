// /nove-heslo — cíl odkazu „obnovit heslo“ z e-mailu.
const subtitleEl = document.getElementById('subtitle');
const messageEl = document.getElementById('form-message');
const resetForm = document.getElementById('reset-form');
const invalidLinkHint = document.getElementById('invalid-link-hint');
const loggedInHint = document.getElementById('logged-in-hint');
const submitBtn = document.getElementById('submit-btn');

// Formulář jen po skutečném přihlášení obnovovacím odkazem: supabase-js
// ověří token z adresy (detectSessionInUrl) a vyšle PASSWORD_RECOVERY
// (zachytává js/supabase-client.js → passwordRecoverySession).
// Samotné #type=recovery v adrese nestačí — kdokoli u přihlášeného
// počítače by si ji napsal a změnil heslo bez znalosti současného.
// (Skutečnou ochranu proti přímému volání Auth API dá až nastavení
// „Secure password change“ v Supabase.)
function showRecoveryForm() {
  subtitleEl.textContent = 'Zadejte nové heslo ke svému účtu.';
  loggedInHint.hidden = true;
  invalidLinkHint.hidden = true;
  resetForm.hidden = false;
}

document.addEventListener('fr:password-recovery', showRecoveryForm);

(async () => {
  const { data: { session } } = await supabaseClient.auth.getSession();
  // PASSWORD_RECOVERY klient vysílá přes setTimeout až po dokončení
  // inicializace — počkat na něj, než se rozhodne o náhradním textu.
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (passwordRecoverySession) {
    showRecoveryForm();
    return;
  }

  subtitleEl.textContent = '';
  if (session) {
    // Přihlášený uživatel bez odkazu z e-mailu (stránku otevřel ručně nebo
    // odkaz vypršel) — heslo si mění v profilu.
    loggedInHint.hidden = false;
  } else {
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
