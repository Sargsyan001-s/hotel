/** Поля даты в формате дд.мм.гггг + понятные ошибки */
(function () {
  const MAX_YEARS_AHEAD = 5;

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function todayIsoLocal() {
    const t = new Date();
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
  }

  function addYearsIso(iso, years) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y + years, m - 1, d);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  function maskRu(value) {
    const raw = String(value || '').replace(/[^\d.]/g, '');
    let day = '';
    let month = '';
    let year = '';
    let part = 0;

    for (const ch of raw) {
      if (ch === '.') {
        if (part < 2) part += 1;
        continue;
      }
      if (part === 0) {
        if (day.length < 2) day += ch;
        else {
          part = 1;
          month += ch;
        }
      } else if (part === 1) {
        if (month.length < 2) month += ch;
        else {
          part = 2;
          year += ch;
        }
      } else if (year.length < 4) {
        year += ch;
      }
    }

    if (part === 0) return day;
    if (part === 1) return `${day}.${month}`;
    return `${day}.${month}.${year}`;
  }

  function normalizeRu(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const m = text.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
    if (!m) return text;
    return `${pad2(Number(m[1]))}.${pad2(Number(m[2]))}.${m[3]}`;
  }

  window.validateDateRu = function validateDateRu(value, options = {}) {
    const opts = {
      required: false,
      allowPast: false,
      maxYearsAhead: MAX_YEARS_AHEAD,
      ...options
    };
    const raw = String(value || '').trim();
    if (!raw) return opts.required ? 'Заполните это поле.' : '';

    const m = raw.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
    if (!m) return 'Укажите дату в формате дд.мм.гггг.';

    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);

    if (month < 1 || month > 12) {
      return 'Такого месяца не существует (месяц должен быть от 01 до 12).';
    }
    if (day < 1 || day > 31) {
      return 'Такого числа не существует (день должен быть от 01 до 31).';
    }
    if (year < 2000 || year > 2100) {
      return 'Год указан неверно.';
    }

    const iso = `${year}-${pad2(month)}-${pad2(day)}`;
    const dt = new Date(`${iso}T00:00:00`);
    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== year ||
      dt.getMonth() + 1 !== month ||
      dt.getDate() !== day
    ) {
      return 'Такой даты не существует (проверьте число и месяц).';
    }

    const today = todayIsoLocal();
    if (!opts.allowPast && iso < today) {
      return 'Дата не может быть раньше сегодняшнего дня.';
    }

    if (opts.maxYearsAhead != null) {
      const maxIso = addYearsIso(today, Number(opts.maxYearsAhead) || MAX_YEARS_AHEAD);
      if (iso > maxIso) {
        return `Бронировать можно не более чем на ${opts.maxYearsAhead} лет вперёд.`;
      }
    }

    return '';
  };

  window.dateToIso = function dateToIso(value) {
    const raw = String(value || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const [y, m, d] = raw.split('-').map(Number);
      const dt = new Date(`${raw}T00:00:00`);
      if (
        Number.isNaN(dt.getTime()) ||
        dt.getFullYear() !== y ||
        dt.getMonth() + 1 !== m ||
        dt.getDate() !== d
      ) {
        return '';
      }
      return raw;
    }
    const text = normalizeRu(raw);
    const m = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!m) return '';
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    const iso = `${year}-${pad2(month)}-${pad2(day)}`;
    const dt = new Date(`${iso}T00:00:00`);
    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== year ||
      dt.getMonth() + 1 !== month ||
      dt.getDate() !== day
    ) {
      return '';
    }
    return iso;
  };

  window.isoToDateRu = function isoToDateRu(value) {
    const text = String(value || '').trim();
    const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return `${m[3]}.${m[2]}.${m[1]}`;
    return normalizeRu(text);
  };

  function modeOptions(el) {
    const mode = (el.dataset.dateMode || 'stay').toLowerCase();
    if (mode === 'filter' || mode === 'any') {
      return { allowPast: true, maxYearsAhead: 30, required: el.required };
    }
    return {
      allowPast: false,
      maxYearsAhead: MAX_YEARS_AHEAD,
      required: el.required
    };
  }

  function applyValidity(el) {
    const v = String(el.value || '').trim();
    if (!v && !el.required) {
      el.setCustomValidity('');
      return true;
    }
    const err = window.validateDateRu(v, modeOptions(el));
    el.setCustomValidity(err || '');
    return !err;
  }

  function bindInput(el) {
    if (!el || el.dataset.dateRuBound === '1') return;
    el.dataset.dateRuBound = '1';
    el.setAttribute('inputmode', 'numeric');
    el.setAttribute('placeholder', el.getAttribute('placeholder') || 'дд.мм.гггг');
    el.setAttribute('maxlength', '10');
    el.setAttribute('autocomplete', 'off');
    el.removeAttribute('pattern');
    el.removeAttribute('title');

    if (/^\d{4}-\d{2}-\d{2}$/.test(el.value || '')) {
      el.value = window.isoToDateRu(el.value);
    } else if (el.value) {
      el.value = normalizeRu(el.value);
    }

    el.addEventListener('input', () => {
      const before = el.value;
      const start = el.selectionStart;
      el.value = maskRu(el.value);
      if (document.activeElement === el && typeof start === 'number') {
        const delta = el.value.length - before.length;
        const pos = Math.max(0, Math.min(el.value.length, start + delta));
        try {
          el.setSelectionRange(pos, pos);
        } catch {
          /* ignore */
        }
      }
      el.setCustomValidity('');
    });

    el.addEventListener('blur', () => {
      const v = String(el.value || '').trim();
      if (!v) {
        el.setCustomValidity(el.required ? 'Заполните это поле.' : '');
        return;
      }
      el.value = normalizeRu(v);
      applyValidity(el);
      if (el.validationMessage) el.reportValidity();
    });

    const form = el.form;
    if (form && !form.dataset.dateRuSubmitBound) {
      form.dataset.dateRuSubmitBound = '1';
      form.addEventListener('submit', (e) => {
        let firstInvalid = null;
        form.querySelectorAll('input.date-ru, input[data-date-ru]').forEach((input) => {
          const val = String(input.value || '').trim();
          if (val) input.value = normalizeRu(val);
          if (!applyValidity(input) && !firstInvalid) firstInvalid = input;
        });
        if (firstInvalid) {
          e.preventDefault();
          firstInvalid.reportValidity();
        }
      });
    }
  }

  function enhance(root) {
    (root || document).querySelectorAll('input.date-ru, input[data-date-ru]').forEach(bindInput);
  }

  document.addEventListener('DOMContentLoaded', () => enhance(document));
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el && el.matches && el.matches('input.date-ru, input[data-date-ru]')) bindInput(el);
  }, true);

  window.enhanceDateRu = enhance;
  window.normalizeDateRu = normalizeRu;
  window.applyDateRuValidity = applyValidity;
})();
