const SUPPORT = {
  email: 'support@lifeonearth.hotel',
  phone: '+7 495 120-45-45',
  phoneHref: 'tel:+74951204545',
  hours: 'ежедневно с 08:00 до 22:00 по Москве'
};

function mailto({ login, name, reason, blockedAt }) {
  const subject = encodeURIComponent('Блокировка доступа — Life on Earth');
  const body = encodeURIComponent(
    [
      'Здравствуйте.',
      '',
      'Прошу проверить блокировку доступа к сайту.',
      `ФИО: ${name || '—'}`,
      `Логин: ${login || '—'}`,
      `Дата блокировки: ${blockedAt || '—'}`,
      `Причина на сайте: ${reason || '—'}`,
      '',
      'Жду ответа.'
    ].join('\n')
  );
  return `mailto:${SUPPORT.email}?subject=${subject}&body=${body}`;
}

module.exports = { SUPPORT, mailto };
