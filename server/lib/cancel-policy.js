const RULES_TEXT = [
  'Правила проживания Life on Earth: тишина после 23:00, запрет курения в номере, бережное отношение к имуществу.',
  'Отмена бронирования: внесённая предоплата не возвращается.',
  'Промокоды применяются один раз и не суммируются. Доп. услуги и доплата за проживающих — на месте у ресепшена.'
].join(' ');

function daysUntilCheckIn(checkInDate) {
  const raw = checkInDate instanceof Date ? checkInDate : new Date(checkInDate);
  if (Number.isNaN(raw.getTime())) return null;
  const today = new Date();
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const target = Date.UTC(raw.getUTCFullYear(), raw.getUTCMonth(), raw.getUTCDate());
  return Math.round((target - start) / 86400000);
}

/** Предоплата при отмене не возвращается — удержание всегда 100%. */
function cancelFeePercent() {
  return 100;
}

function cancelFeeLabel(checkInDate) {
  const days = daysUntilCheckIn(checkInDate);
  if (days == null) return 'Предоплата при отмене не возвращается';
  if (days < 0) return 'Дата заезда уже прошла · предоплата не возвращается';
  if (days === 0) return 'Заезд сегодня · предоплата не возвращается';
  return `До заезда ${days} дн. · предоплата при отмене не возвращается`;
}

module.exports = {
  RULES_TEXT,
  daysUntilCheckIn,
  cancelFeePercent,
  cancelFeeLabel
};
