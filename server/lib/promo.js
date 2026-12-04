const db = require('../db');

function normalizePromo(code) {
  return String(code || '').trim().toLocaleUpperCase('ru-RU');
}

/** Гость уже применял этот промокод к любой брони (включая отменённые). */
async function guestUsedPromo(guestId, code, client) {
  const promo = normalizePromo(code);
  if (!guestId || !promo) return false;
  const q = client || db;
  const { rows } = await q.query(
    `SELECT 1
     FROM bookings b
     JOIN promo_codes p ON p.promo_id = b.promo_id
     WHERE b.guest_id = $1
       AND UPPER(p.code) = $2
     LIMIT 1`,
    [guestId, promo]
  );
  return Boolean(rows[0]);
}

async function assertPromoForGuest(guestId, code, client) {
  const promo = normalizePromo(code);
  if (!promo) return null;
  if (await guestUsedPromo(guestId, promo, client)) {
    throw new Error(`Промокод ${promo} уже использован — повторно недоступен`);
  }
  return promo;
}

module.exports = {
  normalizePromo,
  guestUsedPromo,
  assertPromoForGuest
};
