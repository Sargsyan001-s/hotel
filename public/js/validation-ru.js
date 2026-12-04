/** Русские сообщения HTML5-валидации (вместо Please fill out this field.) */
(function () {
  function messageFor(el) {
    const v = el.validity;
    if (!v || v.valid) return '';

    if (v.valueMissing) {
      const tag = (el.tagName || '').toLowerCase();
      const type = (el.type || '').toLowerCase();
      if (tag === 'select') return 'Выберите значение из списка.';
      if (type === 'checkbox' || type === 'radio') return 'Отметьте это поле.';
      return 'Заполните это поле.';
    }

    if (v.typeMismatch) {
      if ((el.type || '').toLowerCase() === 'email') {
        return 'Введите корректный адрес электронной почты.';
      }
      if ((el.type || '').toLowerCase() === 'url') {
        return 'Введите корректный URL.';
      }
      return 'Введите значение в правильном формате.';
    }

    if (v.tooShort) return `Введите не менее ${el.minLength} символов.`;
    if (v.tooLong) return `Введите не более ${el.maxLength} символов.`;

    if (v.patternMismatch) {
      const name = `${el.name || ''} ${el.id || ''}`.toLowerCase();
      if (name.includes('passport')) {
        return 'Укажите паспорт: 10 цифр (серия и номер).';
      }
      if (name.includes('phone')) {
        return 'Укажите телефон в формате +7 XXX XXX-XX-XX.';
      }
      return 'Значение не соответствует формату.';
    }

    if (v.rangeUnderflow) return `Минимальное значение — ${el.min}.`;
    if (v.rangeOverflow) return `Максимальное значение — ${el.max}.`;
    if (v.stepMismatch) return 'Введите допустимое значение.';
    if (v.badInput) return 'Введите корректное значение.';
    return 'Проверьте правильность заполнения поля.';
  }

  function clearCustom(e) {
    const el = e.target;
    if (!el || typeof el.setCustomValidity !== 'function') return;
    if (el.classList?.contains('date-ru') || el.dataset?.dateRu != null) return;
    el.setCustomValidity('');
  }

  function onInvalid(e) {
    const el = e.target;
    if (!el || typeof el.setCustomValidity !== 'function' || !el.validity) return;
    if (el.classList?.contains('date-ru') || el.dataset?.dateRu != null) {
      if (typeof window.applyDateRuValidity === 'function') {
        window.applyDateRuValidity(el);
      }
      return;
    }
    if (
      el.validity.customError &&
      el.validationMessage &&
      !/please|fill out|this field|enter a|select (an|a) |match the requested/i.test(
        el.validationMessage
      )
    ) {
      return;
    }
    el.setCustomValidity(messageFor(el));
  }

  document.addEventListener('invalid', onInvalid, true);
  document.addEventListener('input', clearCustom, true);
  document.addEventListener('change', clearCustom, true);
})();
