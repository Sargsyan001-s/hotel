/** Даты: отображение дд.мм.гггг, внутри API/БД — YYYY-MM-DD */

const DATE_FIELDS = new Set([
  'check_in',
  'check_out',
  'check_in_date',
  'check_out_date',
  'from',
  'to',
  'start_date',
  'end_date',
  'publication_date'
]);

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatRu(value) {
  if (value === undefined || value === null || value === '') return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return `${pad2(value.getDate())}.${pad2(value.getMonth() + 1)}.${value.getFullYear()}`;
  }
  const text = String(value).trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
  const ru = text.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (ru) return `${pad2(Number(ru[1]))}.${pad2(Number(ru[2]))}.${ru[3]}`;
  return text;
}

function formatRuDateTime(value) {
  if (value === undefined || value === null || value === '') return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return `${formatRu(value)} ${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
  }
  const text = String(value).trim();
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/);
  if (m) return `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}`;
  return formatRu(text);
}

function todayIsoLocal(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addYearsIso(iso, years) {
  const [y, m, day] = iso.split('-').map(Number);
  const dt = new Date(y + years, m - 1, day);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

function toIso(value) {
  if (value === undefined || value === null || value === '') return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [y, m, d] = text.split('-').map(Number);
    const dt = new Date(`${text}T00:00:00`);
    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== y ||
      dt.getMonth() + 1 !== m ||
      dt.getDate() !== d
    ) {
      return '';
    }
    return text;
  }
  const ru = text.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (!ru) return '';
  const day = Number(ru[1]);
  const month = Number(ru[2]);
  const year = Number(ru[3]);
  const iso = `${year}-${pad2(month)}-${pad2(day)}`;
  const d = new Date(`${iso}T00:00:00`);
  if (
    Number.isNaN(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() + 1 !== month ||
    d.getDate() !== day
  ) {
    return '';
  }
  return iso;
}

/** Сообщение об ошибке даты для бронирования / пусто если ок */
function stayDateError(value, label = 'дата', { allowPast = false, maxYearsAhead = 5 } = {}) {
  const raw = String(value || '').trim();
  if (!raw) return `Укажите ${label}`;

  const ru = raw.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let day;
  let month;
  let year;
  if (ru) {
    day = Number(ru[1]);
    month = Number(ru[2]);
    year = Number(ru[3]);
  } else if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    return `Некорректная ${label}: укажите дд.мм.гггг`;
  }

  if (month < 1 || month > 12) {
    return `Некорректная ${label}: такого месяца не существует (01–12)`;
  }
  if (day < 1 || day > 31) {
    return `Некорректная ${label}: такого числа не существует`;
  }
  if (year < 2000 || year > 2100) {
    return `Некорректная ${label}: год указан неверно`;
  }

  const iso = toIso(raw.includes('-') ? raw : `${pad2(day)}.${pad2(month)}.${year}`);
  if (!iso) {
    return `Некорректная ${label}: такой даты не существует (проверьте число и месяц)`;
  }

  const today = todayIsoLocal();
  if (!allowPast && iso < today) {
    return `Некорректная ${label}: нельзя выбрать прошедшую дату`;
  }
  if (maxYearsAhead != null) {
    const maxIso = addYearsIso(today, maxYearsAhead);
    if (iso > maxIso) {
      return `Некорректная ${label}: бронировать можно не более чем на ${maxYearsAhead} лет вперёд`;
    }
  }
  return null;
}

function normalizeBag(bag) {
  if (!bag || typeof bag !== 'object') return;
  for (const key of Object.keys(bag)) {
    if (!DATE_FIELDS.has(key)) continue;
    const iso = toIso(bag[key]);
    if (iso) bag[key] = iso;
  }
}

function normalizeDateMiddleware(req, _res, next) {
  normalizeBag(req.query);
  normalizeBag(req.body);
  next();
}

module.exports = {
  DATE_FIELDS,
  formatRu,
  formatRuDateTime,
  toIso,
  todayIsoLocal,
  addYearsIso,
  stayDateError,
  normalizeBag,
  normalizeDateMiddleware
};
