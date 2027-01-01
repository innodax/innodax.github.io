// Adresa stránky při načtení, ještě než ji supabase-js upraví: odkazy
// z e-mailů (obnova hesla, potvrzení) nesou token v části za # a klient ji
// po zpracování smaže (čte ji např. prihlaseni.js a profil.js).
const INITIAL_URL_HASH = window.location.hash;

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Přihlášení obnovovacím odkazem z e-mailu (nove-heslo.js). Listener musí
// vzniknout hned s klientem: supabase-js ověří token z adresy a vyšle
// PASSWORD_RECOVERY klidně dřív, než se načtou další skripty stránky.
let passwordRecoverySession = false;
supabaseClient.auth.onAuthStateChange((event) => {
  if (event !== 'PASSWORD_RECOVERY') return;
  passwordRecoverySession = true;
  document.dispatchEvent(new Event('fr:password-recovery'));
});
