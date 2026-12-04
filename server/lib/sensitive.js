const crypto = require('crypto');

const ENC_PREFIX = 'enc:v1:';

function fieldKey() {
  const raw = process.env.FIELD_SECRET || process.env.SESSION_SECRET || 'life_on_earth_field_secret';
  return crypto.createHash('sha256').update(String(raw)).digest();
}

function onlyDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function normalizePassport(value) {
  const digits = onlyDigits(value);
  return digits;
}

function formatPassport(digits) {
  const d = normalizePassport(digits);
  if (d.length !== 10) return d;
  return `${d.slice(0, 4)} ${d.slice(4)}`;
}

function normalizePhone(value) {
  let digits = onlyDigits(value);
  if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  if (digits.length === 10) digits = `7${digits}`;
  return digits;
}

function formatPhone(digits) {
  const d = normalizePhone(digits);
  if (d.length !== 11 || !d.startsWith('7')) return String(digits || '');
  return `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`;
}

function validatePassport(value) {
  const digits = normalizePassport(value);
  if (!digits) return 'Укажите паспорт';
  if (digits.length !== 10) return 'Паспорт: 10 цифр (серия и номер), например 4510 123456';
  return null;
}

function validatePhone(value) {
  const digits = normalizePhone(value);
  if (!digits) return 'Укажите телефон';
  if (digits.length !== 11 || !digits.startsWith('7')) {
    return 'Телефон: 11 цифр в формате +7 XXX XXX-XX-XX';
  }
  return null;
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function encryptField(plain) {
  if (plain == null || plain === '') return null;
  const text = String(plain);
  if (text.startsWith(ENC_PREFIX)) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', fieldKey(), iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptField(value) {
  if (value == null || value === '') return value;
  const text = String(value);
  if (!text.startsWith(ENC_PREFIX)) return text;
  try {
    const body = text.slice(ENC_PREFIX.length);
    const [ivB64, tagB64, dataB64] = body.split(':');
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', fieldKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function preparePassport(value) {
  const err = validatePassport(value);
  if (err) return { error: err };
  const digits = normalizePassport(value);
  const formatted = formatPassport(digits);
  return {
    plain: formatted,
    encrypted: encryptField(formatted),
    hash: fingerprint(digits)
  };
}

function preparePhone(value) {
  const err = validatePhone(value);
  if (err) return { error: err };
  const digits = normalizePhone(value);
  const formatted = formatPhone(digits);
  return {
    plain: formatted,
    encrypted: encryptField(formatted),
    hash: fingerprint(digits)
  };
}

function revealPassport(stored) {
  const plain = decryptField(stored);
  if (!plain) return '';
  return formatPassport(plain) || plain;
}

function revealPhone(stored) {
  const plain = decryptField(stored);
  if (!plain) return '';
  return formatPhone(plain) || plain;
}

module.exports = {
  normalizePassport,
  normalizePhone,
  formatPassport,
  formatPhone,
  validatePassport,
  validatePhone,
  fingerprint,
  encryptField,
  decryptField,
  preparePassport,
  preparePhone,
  revealPassport,
  revealPhone
};
