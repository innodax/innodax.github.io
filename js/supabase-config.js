// Supabase projekt „fokusroll“ (region Central EU – Frankfurt).
// SUPABASE_ANON_KEY je publishable key: veřejný klíč určený do frontendu,
// není to tajemství (přístup k datům hlídají RLS politiky v databázi).
// Nikdy sem nevkládej "secret" ani "service_role" klíč.
const SUPABASE_URL = 'https://pdwcchlnuagbgauunnqr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_8iro3YpExtHqbZ1zwvij6g_sehTmIcx';

const EVENT_YEAR = 2027;

// Ochrana proti botům/spamu (Cloudflare Turnstile — zdarma), viz js/captcha.js.
// Captchu mají registrace, přihlášení, zapomenuté heslo i opakované
// odeslání potvrzovacího e-mailu.
//
// POSTUP — v tomhle pořadí, jinak se nikdo nepřihlásí:
//   1) dash.cloudflare.com → Turnstile → Add widget (typ "Managed", domény
//      fokusroll.wz.cz, innodax.github.io, localhost) → Site key vložit sem
//      (je veřejný, do frontendu patří).
//   2) Nahrát web s novým klíčem na hosting a ověřit, že se captcha ukazuje.
//   3) TEPRVE PAK Supabase Dashboard → Authentication → Attack Protection →
//      Enable Captcha protection → Turnstile → Secret key (tajný, jen tam).
//      Od té chvíle Supabase bez captchy odmítne přihlášení i obnovu hesla.
// Dokud tu zůstane "TODO...", formuláře fungují bez captchy.
const TURNSTILE_SITE_KEY = 'TODO_TURNSTILE_SITE_KEY';

// Maximální počet hráčů v týmu (včetně kapitána). Jen pro zobrazení
// „Členů: X / 5“ — skutečný limit hlídá databáze (max_team_size() ve
// supabase/schema.sql), při změně upravit na obou místech.
const MAX_TEAM_SIZE = 5;
