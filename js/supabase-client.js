// Adresa stránky při načtení, ještě než ji supabase-js upraví: odkazy
// z e-mailů (obnova hesla, potvrzení) nesou token v části za # a klient ji
// po zpracování smaže. nove-heslo podle ní pozná, že přišel z odkazu.
const INITIAL_URL_HASH = window.location.hash;

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
