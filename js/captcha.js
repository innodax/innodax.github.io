// Captcha (Cloudflare Turnstile) pro všechny formuláře, které posílají
// požadavek do Supabase Auth bez přihlášení: registrace, přihlášení,
// zapomenuté heslo a opakované odeslání potvrzovacího e-mailu.
//
// Proč všude: když se captcha zapne v Supabase (Authentication → Attack
// Protection), Supabase ji vyžaduje u VŠECH těchto požadavků — formulář
// bez tokenu by skončil chybou a nikdo by se nepřihlásil.
//
// Dokud je TURNSTILE_SITE_KEY v js/supabase-config.js jen TODO, captcha se
// nenačte vůbec (ani skript od Cloudflare) a formuláře fungují bez ní.
// Potřebuje: js/supabase-config.js.

const CAPTCHA_ENABLED = typeof TURNSTILE_SITE_KEY === 'string' && !TURNSTILE_SITE_KEY.startsWith('TODO');
const CAPTCHA_MISSING_MESSAGE = 'Potvrďte prosím, že nejste robot.';

let turnstileScriptPromise = null;

function loadTurnstileScript() {
  if (!turnstileScriptPromise) {
    turnstileScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.addEventListener('load', resolve);
      script.addEventListener('error', reject);
      document.head.appendChild(script);
    });
  }
  return turnstileScriptPromise;
}

// Vykreslí captchu do containerEl. Vrací:
//   missing()  – true, když je captcha zapnutá a ještě nevyřešená
//   token()    – token pro Supabase (options.captchaToken), bez captchy undefined
//   reset()    – po každém odeslání: token je jednorázový
function setupCaptcha(containerEl) {
  let token = null;
  let widgetId = null;

  if (CAPTCHA_ENABLED) {
    loadTurnstileScript()
      .then(() => {
        widgetId = window.turnstile.render(containerEl, {
          sitekey: TURNSTILE_SITE_KEY,
          language: 'cs',
          callback: (t) => { token = t; },
          'expired-callback': () => { token = null; },
          'error-callback': () => { token = null; },
        });
      })
      .catch((err) => console.error('Turnstile se nenačetl', err));
  }

  return {
    missing: () => CAPTCHA_ENABLED && !token,
    token: () => (CAPTCHA_ENABLED ? token || undefined : undefined),
    reset: () => {
      if (CAPTCHA_ENABLED && widgetId !== null) window.turnstile.reset(widgetId);
      token = null;
    },
  };
}
