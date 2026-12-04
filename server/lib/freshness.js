const TZ = 'Europe/Moscow';

function moscowYmd(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Возраст в календарных днях по Москве: 0 сегодня … 2 позавчера */
function freshAgeDays(value) {
  if (!value) return null;
  const day = moscowYmd(value);
  const today = moscowYmd(new Date());
  if (!day || !today) return null;
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86400000
  );
  if (days < 0) return 0;
  if (days > 2) return null;
  return days;
}

function freshRowClass(value) {
  const age = freshAgeDays(value);
  if (age === null) return '';
  return `row-fresh row-fresh-${age}`;
}

module.exports = { freshAgeDays, freshRowClass, moscowYmd };
