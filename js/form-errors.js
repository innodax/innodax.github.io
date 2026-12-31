// Jednotné zobrazování chyb ve všech formulářích (přihlášení, registrace,
// zapomenuté/nové heslo, profil).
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
    // u zaškrtávacího pole pod jeho popisek, jinak hned pod pole.
    const anchor = input.closest('.phone-input-row') || input.closest('label') || input;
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
