const express = require('express');
const db = require('../db');
const { requireApiStaff, requireApiGuest } = require('../middleware/auth');
const { canAccess } = require('../lib/roles');
const { validateBookingInput } = require('../lib/validate');
const { guestUsedPromo, normalizePromo } = require('../lib/promo');

const router = express.Router();

router.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true, service: 'life-on-earth-core', time: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ ok: false, service: 'life-on-earth-core' });
  }
});

router.get('/rooms', async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM v_room_availability ORDER BY room_number`);
    res.json({ data: rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/rooms/:id', async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM v_room_availability WHERE room_id = $1`, [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json({ data: rows[0] });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/price', async (req, res) => {
  try {
    const { room_id, check_in, check_out, promo } = req.query;
    if (!room_id || !check_in || !check_out) {
      return res.status(400).json({ error: 'room_id, check_in, check_out обязательны' });
    }
    let effectivePromo = normalizePromo(promo) || null;
    if (effectivePromo && req.session?.guest?.id) {
      if (await guestUsedPromo(req.session.guest.id, effectivePromo)) {
        effectivePromo = null;
      }
    }
    const { rows } = await db.query(
      `SELECT fn_calc_booking_price($1::int, $2::date, $3::date, $4) AS price,
              fn_is_room_available($1::int, $2::date, $3::date, NULL) AS available`,
      [room_id, check_in, check_out, effectivePromo]
    );
    res.json({ data: rows[0] });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.get('/quote', async (req, res) => {
  try {
    const { room_id, check_in, check_out, promo, payment_method } = req.query;
    if (!room_id || !check_in || !check_out) {
      return res.status(400).json({ error: 'room_id, check_in, check_out обязательны' });
    }
    const serviceIds = [].concat(req.query.services || []).map(Number).filter(Boolean);
    const code = normalizePromo(promo);
    let promoBlocked = false;
    let effectivePromo = code || null;
    if (code && req.session?.guest?.id) {
      promoBlocked = await guestUsedPromo(req.session.guest.id, code);
      if (promoBlocked) effectivePromo = null;
    }
    const [{ rows: baseRows }, { rows: promoRows }, avail] = await Promise.all([
      db.query(`SELECT fn_calc_booking_price($1::int, $2::date, $3::date, NULL) AS price`, [
        room_id,
        check_in,
        check_out
      ]),
      db.query(`SELECT fn_calc_booking_price($1::int, $2::date, $3::date, $4) AS price`, [
        room_id,
        check_in,
        check_out,
        effectivePromo
      ]),
      db.query(`SELECT fn_is_room_available($1::int, $2::date, $3::date, NULL) AS available`, [
        room_id,
        check_in,
        check_out
      ])
    ]);
    let servicesSum = 0;
    if (serviceIds.length) {
      const { rows } = await db.query(
        `SELECT COALESCE(SUM(price),0)::numeric AS sum
         FROM special_services
         WHERE is_active = TRUE AND service_id = ANY($1::int[])`,
        [serviceIds]
      );
      servicesSum = Number(rows[0].sum || 0);
    }
    const base = Number(baseRows[0].price || 0);
    const stay = Number(promoRows[0].price || 0);
    const discount = Math.max(0, Math.round((base - stay) * 100) / 100);
    const total = stay + servicesSum;
    const method = String(payment_method || 'ONLINE').toUpperCase();
    const prepayRate = method === 'ONLINE' || method === 'ОНЛАЙН' ? 0.3 : 0.7;
    const prepay = Math.round(stay * prepayRate * 100) / 100;
    const nights = Math.max(
      0,
      Math.round((new Date(check_out) - new Date(check_in)) / 86400000)
    );
    res.json({
      data: {
        nights,
        available: avail.rows[0].available,
        base,
        stay,
        discount,
        services: servicesSum,
        total,
        prepay_rate: prepayRate,
        prepay,
        balance: Math.round((total - prepay) * 100) / 100,
        promo_blocked: promoBlocked,
        promo_code: code || null
      }
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.get('/bookings/active', requireApiStaff, async (req, res) => {
  if (!canAccess(req.session.user.role, 'bookings')) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { rows } = await db.query(
    `SELECT * FROM v_active_bookings ORDER BY check_in_date DESC, booking_id DESC`
  );
  res.json({ data: rows });
});

router.post('/bookings', requireApiGuest, async (req, res) => {
  const err = validateBookingInput(req.body);
  if (err) return res.status(400).json({ error: err });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN'); // старт: бронь + промо + предоплата
    const { rows: online } = await client.query(
      `SELECT user_id FROM system_users WHERE login = 'online' LIMIT 1`
    );
    const userId = online[0]?.user_id || null;
    const { rows } = await client.query(
      `SELECT * FROM fn_create_booking($1,$2,$3::date,$4::date,$5,$6,$7,$8,$9)`,
      [
        req.session.guest.id,
        req.body.room_id,
        req.body.check_in,
        req.body.check_out,
        Number(req.body.guest_count),
        userId,
        req.body.promo || null,
        req.body.prepay_amount ? Number(req.body.prepay_amount) : 0,
        req.body.payment_method || 'онлайн'
      ]
    );
    await client.query('COMMIT'); // успех — зафиксировать
    res.status(201).json({ data: rows[0] });
  } catch (e) {
    await client.query('ROLLBACK'); // ошибка процедуры → откат всего
    res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
});

router.get('/me/bookings', requireApiGuest, async (req, res) => {
  const { rows } = await db.query(
    `SELECT b.*, r.room_number, c.name AS category_name
     FROM bookings b
     JOIN rooms r ON r.room_id = b.room_id
     JOIN room_categories c ON c.category_id = r.category_id
     WHERE b.guest_id = $1
     ORDER BY b.created_at DESC`,
    [req.session.guest.id]
  );
  res.json({ data: rows });
});

router.get('/maintenance/open', requireApiStaff, async (req, res) => {
  if (!canAccess(req.session.user.role, 'maintenance')) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { rows } = await db.query(
    `SELECT * FROM v_open_maintenance ORDER BY entry_date DESC, log_id DESC`
  );
  res.json({ data: rows });
});

router.get('/revenue/today', requireApiStaff, async (req, res) => {
  if (!canAccess(req.session.user.role, 'payments')) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { rows } = await db.query(`SELECT * FROM v_revenue_today`);
  res.json({ data: rows[0] });
});

module.exports = router;
