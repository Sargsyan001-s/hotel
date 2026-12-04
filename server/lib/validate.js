function requireFields(body, fields) {
  const missing = fields.filter((f) => {
    const v = body[f];
    return v === undefined || v === null || String(v).trim() === '';
  });
  return missing.length ? `Заполните поля: ${missing.join(', ')}` : null;
}

const { toIso, stayDateError } = require('./dates');

function parseDate(value, label) {
  const err = stayDateError(value, label, { allowPast: false, maxYearsAhead: 5 });
  if (err) return { error: err };
  return { date: toIso(value) };
}

function validateBookingInput(body) {
  const miss = requireFields(body, ['check_in', 'check_out', 'guest_count']);
  if (miss) return miss;
  const cin = parseDate(body.check_in, 'дата заезда');
  if (cin.error) return cin.error;
  body.check_in = cin.date;
  const cout = parseDate(body.check_out, 'дата выезда');
  if (cout.error) return cout.error;
  body.check_out = cout.date;
  if (body.check_out <= body.check_in) return 'Дата выезда должна быть позже заезда';
  const gc = Number(body.guest_count);
  if (!Number.isInteger(gc) || gc < 1 || gc > 10) return 'Количество гостей: от 1 до 10';
  return null;
}

function validateLogin(body) {
  return requireFields(body, ['login', 'password']);
}

function validateRegister(body) {
  const { validatePassport, validatePhone } = require('./sensitive');
  const miss = requireFields(body, ['login', 'last_name', 'first_name', 'passport', 'phone', 'password']);
  if (miss) return miss;
  if (String(body.login || '').trim().length < 2) return 'Логин не короче 2 символов';
  if (String(body.password).length < 6) return 'Пароль не короче 6 символов';
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email).trim())) {
    return 'Некорректный email';
  }
  const passportErr = validatePassport(body.passport);
  if (passportErr) return passportErr;
  const phoneErr = validatePhone(body.phone);
  if (phoneErr) return phoneErr;
  return null;
}

function validateRoomStatus(status) {
  const ok = ['доступен', 'занят', 'требует_уборки', 'заблокирован', 'на_ремонте'];
  return ok.includes(status) ? null : 'Недопустимый статус номера';
}

module.exports = {
  requireFields,
  validateBookingInput,
  validateLogin,
  validateRegister,
  validateRoomStatus
};
