// Sdílení pomocníci pro formuláře: zobrazování chyb (FormErrors), kontrola
// e-mailu a zvýraznění vyplněných polí. Používají všechny formuláře
// (přihlášení, registrace, zapomenuté/nové heslo, profil, administrace).
// Potřebuje: js/auth.js (isValidEmail).
//
//   FormErrors.field(input, obsah)    – chyba přímo pod polem
//   FormErrors.form(el, obsah, akce)  – chyba celého formuláře (box),
//                                       volitelně s tlačítkem akce
//   FormErrors.success(el, obsah)     – potvrzení úspěchu v témže boxu
//   FormErrors.clear(form, el)        – smaže všechny chyby
//   FormErrors.focusFirst(form)       – posune stránku na první chybné pole
//   FormErrors.shake(el)              – krátké zatřesení (ne při reduced motion)
//   FormErrors.busy(btn, true/false)  – spinner + zablokování tlačítka
//                                       (tlačítko musí mít text v .btn-label)
//
// „obsah“ je text, uzel (např. odkaz), nebo pole textů a uzlů. Text se vždy
// vkládá jako textový uzel, nikdy přes innerHTML.
const FormErrors = (() => {
  function toNodes(content) {
    return [].concat(content).map((c) => (typeof c === 'string' ? document.createTextNode(c) : c));
  }

  function clearField(input) {
    input.classList.remove('input-error');
    input.removeAttribute('aria-invalid');
    const msg = document.getElementById(input.id + '-error');
    if (msg) msg.remove();
    // Vrátit původní popis (např. nápovědu s pravidly hesla), pokud byl.
    if (input.dataset.describedbyBefore !== undefined) {
      if (input.dataset.describedbyBefore) input.setAttribute('aria-describedby', input.dataset.describedbyBefore);
      else input.removeAttribute('aria-describedby');
      delete input.dataset.describedbyBefore;
    }
  }

  function field(input, content) {
    clearField(input);
    input.classList.add('input-error');
    input.setAttribute('aria-invalid', 'true');

    const msg = document.createElement('p');
    msg.className = 'field-error';
    msg.id = input.id + '-error';
    msg.setAttribute('role', 'alert');
    msg.append(...toNodes(content));
    // Hláška patří pod celý „řádek“ pole: u telefonu pod předvolbu + číslo,
    // u přejmenování týmu pod pole + tlačítko, u zaškrtávacího pole pod jeho
    // popisek, jinak hned pod pole.
    const anchor = input.closest('.phone-input-row, .team-rename-wrap') || input.closest('label') || input;
    anchor.insertAdjacentElement('afterend', msg);
    input.dataset.describedbyBefore = input.getAttribute('aria-describedby') || '';
    input.setAttribute('aria-describedby', msg.id);

    // Jakmile uživatel začne pole opravovat (nebo zaškrtne/vybere), chyba zmizí.
    const onFix = () => {
      clearField(input);
      input.removeEventListener('input', onFix);
      input.removeEventListener('change', onFix);
    };
    input.addEventListener('input', onFix);
    input.addEventListener('change', onFix);
  }

  function form(el, content, action) {
    el.textContent = '';
    el.append(...toNodes(content));
    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'form-message-action';
      btn.textContent = action.label;
      btn.addEventListener('click', () => action.onClick(btn));
      el.append(btn);
    }
    el.setAttribute('role', 'alert');
    el.className = 'form-message visible error';
  }

  function success(el, content) {
    el.textContent = '';
    el.append(...toNodes(content));
    el.setAttribute('role', 'status');
    el.className = 'form-message visible success';
  }

  function clear(formEl, messageEl) {
    formEl.querySelectorAll('.input-error').forEach((input) => clearField(input));
    if (messageEl) {
      messageEl.className = 'form-message';
      messageEl.textContent = '';
    }
  }

  // Posun na první chybné pole a focus. Ne prostý focus(): prohlížeč by
  // pole posunul k hornímu okraji, kde ho překryje fixní menu.
  function focusFirst(formEl) {
    const first = formEl.querySelector('.input-error');
    if (!first) return false;
    first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    first.focus({ preventScroll: true });
    return true;
  }

  function shake(el) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.classList.remove('shake');
    void el.offsetWidth; // restart animace, i když se třese podruhé za sebou
    el.classList.add('shake');
    el.addEventListener('animationend', () => el.classList.remove('shake'), { once: true });
  }

  function busy(btn, isBusy) {
    btn.disabled = isBusy;
    btn.classList.toggle('is-busy', isBusy);
    btn.setAttribute('aria-busy', isBusy ? 'true' : 'false');
  }

  return { field, clearField, form, success, clear, focusFirst, shake, busy };
})();

// Předvyplnění e-mailu na stránce zapomenutého hesla. E-mail se předává
// přes sessionStorage, ne v adrese (?email=…) — z adresy by zůstal
// v historii prohlížeče a v přístupovém logu hostingu.
const PREFILL_EMAIL_KEY = 'prefill-email';

function rememberEmailForNextPage(email) {
  try {
    if (email) sessionStorage.setItem(PREFILL_EMAIL_KEY, email);
    else sessionStorage.removeItem(PREFILL_EMAIL_KEY);
  } catch {
    // sessionStorage nedostupné — e-mail se jen nepředvyplní
  }
}

// Vrátí předaný e-mail a hned ho smaže (předvyplní se jen jednou).
function takeRememberedEmail() {
  try {
    const email = sessionStorage.getItem(PREFILL_EMAIL_KEY);
    sessionStorage.removeItem(PREFILL_EMAIL_KEY);
    return email;
  } catch {
    return null;
  }
}

// Kontrola pole s e-mailem; při chybě ukáže hlášku u pole a vrátí false.
function validateEmailField(input) {
  const email = input.value.trim();
  if (!email) {
    FormErrors.field(input, 'Zadejte e-mail.');
    return false;
  }
  if (!isValidEmail(email)) {
    FormErrors.field(input, 'Zadejte e-mail ve tvaru jmeno@domena.cz.');
    return false;
  }
  return true;
}

// Vyplněné pole (i po ztrátě focusu) dostane oranžový rámeček, ať je na
// první pohled vidět, co už má hodnotu. Vrací funkci, která stav přepočítá
// po programovém nastavení hodnot (to nevyvolá událost input/change).
function setupFilledState(root) {
  const fields = root.querySelectorAll(
    '.form-group input:not([type="checkbox"]):not([type="radio"]), .form-group select, .form-group textarea'
  );
  const sync = (el) => el.classList.toggle('filled', el.value.trim().length > 0);
  fields.forEach((el) => {
    sync(el);
    el.addEventListener('input', () => sync(el));
    el.addEventListener('change', () => sync(el));
  });
  return () => fields.forEach(sync);
}

// Délka pole (bez mezer na krajích) nad limit → chyba u pole. Pole mají
// i maxlength, tohle je pojistka (např. vyplnění prohlížečem nebo skriptem).
function validateMaxLength(input, max, what) {
  if (input.value.trim().length > max) {
    FormErrors.field(input, what + ' může mít nejvýš ' + max + ' znaků.');
  }
}

// Telefon: 9 číslic bez předvolby. Při psaní i vložení (často zkopírované
// z kontaktů jako „+420 601 234 567“) odstraníme mezery a ostatní znaky
// a uříznutou předvolbu přepneme ve výběru vedle. Pole proto NESMÍ mít
// maxlength — prohlížeč by vložený text usekl dřív, než ho tady vyčistíme
// („601 234 567“ → „6012345“). Délku hlídá až tahle funkce.
function setupPhoneInput(input, prefixSelect) {
  input.addEventListener('input', () => {
    let value = input.value.replace(/[^\d+]/g, '');
    // +420…, 00420… nebo 420… s 9 číslicemi za předvolbou
    const match = value.match(/^(?:\+|00)?(42[01])(?=\d{9}$)/) || value.match(/^(?:\+|00)(42[01])/);
    if (match) {
      value = value.slice(match[0].length);
      prefixSelect.value = '+' + match[1];
    }
    value = value.replace(/\D/g, '').slice(0, 9);
    if (value !== input.value) input.value = value;
  });
}
