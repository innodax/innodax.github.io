// Supabase projekt „fokusroll“ (region Central EU – Frankfurt).
// SUPABASE_ANON_KEY je publishable key: veřejný klíč určený do frontendu,
// není to tajemství (přístup k datům hlídají RLS politiky v databázi).
// Nikdy sem nevkládej "secret" ani "service_role" klíč.
const SUPABASE_URL = 'https://pdwcchlnuagbgauunnqr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_8iro3YpExtHqbZ1zwvij6g_sehTmIcx';

const EVENT_YEAR = 2027;

// Ochrana registrace proti botům/spamu (Cloudflare Turnstile — zdarma).
// TODO: až založíš Turnstile widget (dash.cloudflare.com → Turnstile →
// Add site, typ "Managed"), vlož sem jeho Site key (veřejný, do frontendu
// patří). Secret key se pak zadává v Supabase Dashboardu → Authentication →
// Attack Protection → CAPTCHA, tam se drží v tajnosti.
// Dokud tu zůstane "TODO...", registrace funguje i bez captcha ověření.
const TURNSTILE_SITE_KEY = 'TODO_TURNSTILE_SITE_KEY';

// Maximální počet hráčů v týmu (včetně kapitána). Jen pro zobrazení
// „Členů: X / 5“ — skutečný limit hlídá databáze (max_team_size() ve
// supabase/schema.sql), při změně upravit na obou místech.
const MAX_TEAM_SIZE = 5;
