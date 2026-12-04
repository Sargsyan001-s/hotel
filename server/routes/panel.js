const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db');
const { requireSection } = require('../middleware/auth');
const { writeAudit, clientIp } = require('../lib/audit');
const { validateRoomStatus, requireFields } = require('../lib/validate');
const { navForRole, ROLES, roomStatusesFor, canChangeRoomStatus } = require('../lib/roles');
const { loadMaidShift, roomOnMaidFloors, floorFromRoomNumber } = require('../lib/maid-floors');
const { previewArchive, archiveOldRecords } = require('../lib/archive');
const { blockNotice, sendBlocked } = require('../middleware/auth');
const { buildReportPdf } = require('../lib/gost-report');

const router = express.Router();
const BACKUP_URL = process.env.BACKUP_SERVICE_URL || 'http://127.0.0.1:3001';

router.use(async (req, res, next) => {
  try {
    if (!req.session.user) {
      if (req.session.guest) {
        req.session.flash = {
          type: 'error',
          message: 'Панель сотрудников недоступна для гостя. Доступ запрещён.'
        };
        return req.session.save(() => res.redirect('/cabinet'));
      }
      req.session.flash = { type: 'error', message: 'Войдите как сотрудник' };
      return res.redirect('/auth/login');
    }
    const { rows } = await db.query(
      `SELECT user_id, login, first_name, last_name, is_active, block_reason, blocked_at
       FROM system_users WHERE user_id = $1`,
      [req.session.user.id]
    );
    if (!rows[0] || !rows[0].is_active) {
      return sendBlocked(req, res, blockNotice(rows[0] || req.session.user, 'staff'));
    }
    res.locals.panelNav = navForRole(req.session.user.role);
    next();
  } catch (error) {
    next(error);
  }
});

router.get('/', requireSection('dashboard'), async (req, res) => {
  const role = req.session.user.role;
  const isHotel = role === ROLES.HOTEL;
  const isReception = role === ROLES.RECEPTION;
  const isMaid = role === ROLES.MAID;
  try {
    const [rooms, bookings, guests, revenue, openMaint] = await Promise.all([
      db.query(`SELECT COUNT(*)::int AS n FROM rooms`),
      db.query(`SELECT COUNT(*)::int AS n FROM v_active_bookings`),
      db.query(`SELECT COUNT(*)::int AS n FROM guests WHERE is_active = TRUE`),
      db.query(`SELECT * FROM v_revenue_today`),
      db.query(`SELECT COUNT(*)::int AS n FROM v_open_maintenance`)
    ]);
    const { rows: recent } = await db.query(
      `SELECT * FROM v_active_bookings ORDER BY check_in_date DESC, booking_id DESC LIMIT 10`
    );
    const { rows: roomStatuses } = isHotel
      ? await db.query(
          `SELECT status, COUNT(*)::int AS n FROM rooms GROUP BY status ORDER BY n DESC`
        )
      : { rows: [] };

    let occupancy = null;
    let vacantRooms = [];
    if (isHotel) {
      const [occ, vacant] = await Promise.all([
        db.query(
          `SELECT
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE status = 'занят')::int AS occupied,
             COUNT(*) FILTER (WHERE status = 'доступен')::int AS free,
             COUNT(*) FILTER (WHERE status = 'требует_уборки')::int AS cleaning,
             COUNT(*) FILTER (WHERE status IN ('заблокирован', 'на_ремонте'))::int AS offline,
             COALESCE(SUM(
               CASE WHEN status = 'доступен'
                 THEN COALESCE(current_tariff, base_price, 0)
                 ELSE 0 END
             ), 0)::numeric AS lost_free_today,
             COALESCE(SUM(
               CASE WHEN status IN ('заблокирован', 'на_ремонте')
                 THEN COALESCE(current_tariff, base_price, 0)
                 ELSE 0 END
             ), 0)::numeric AS lost_offline_today
           FROM v_room_availability`
        ),
        db.query(
          `SELECT room_number, category_name, status,
                  COALESCE(current_tariff, base_price, 0)::numeric AS day_rate
           FROM v_room_availability
           WHERE status IN ('доступен', 'требует_уборки', 'заблокирован', 'на_ремонте')
           ORDER BY
             CASE status
               WHEN 'доступен' THEN 1
               WHEN 'требует_уборки' THEN 2
               WHEN 'на_ремонте' THEN 3
               ELSE 4
             END,
             room_number`
        )
      ]);
      const o = occ.rows[0] || {};
      const total = Number(o.total || 0);
      const occupied = Number(o.occupied || 0);
      const free = Number(o.free || 0);
      const cleaning = Number(o.cleaning || 0);
      const offline = Number(o.offline || 0);
      const sellable = Math.max(0, total - offline);
      occupancy = {
        total,
        occupied,
        free,
        cleaning,
        offline,
        occupancyPct: sellable ? Math.round((occupied / sellable) * 1000) / 10 : 0,
        lostFreeToday: Number(o.lost_free_today || 0),
        lostOfflineToday: Number(o.lost_offline_today || 0),
        lostTotalToday: Number(o.lost_free_today || 0) + Number(o.lost_offline_today || 0)
      };
      vacantRooms = vacant.rows;
    }

    res.render('panel/dashboard', {
      title: 'Панель персонала',
      stats: {
        rooms: rooms.rows[0].n,
        bookings: bookings.rows[0].n,
        guests: guests.rows[0].n,
        paymentsToday: revenue.rows[0].total_amount,
        openMaint: openMaint.rows[0].n
      },
      recent: isReception || isHotel ? recent : [],
      roomStatuses,
      occupancy,
      vacantRooms,
      isHotel,
      isReception,
      isMaid
    });
  } catch (err) {
    console.error(err);
    res.render('panel/dashboard', {
      title: 'Панель персонала',
      stats: { rooms: 0, bookings: 0, guests: 0, paymentsToday: 0, openMaint: 0 },
      recent: [],
      roomStatuses: [],
      occupancy: null,
      vacantRooms: [],
      isHotel,
      isReception,
      isMaid,
      dbError: err.message
    });
  }
});

router.get('/rooms', requireSection('rooms'), async (req, res) => {
  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || '').trim();
  const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
  const params = [];
  const where = [];
  if (q) {
    params.push(`%${q}%`);
    where.push(`(v.room_number::text ILIKE $${params.length} OR v.category_name ILIKE $${params.length})`);
  }
  if (status) {
    params.push(status);
    where.push(`v.status = $${params.length}`);
  }
  if (categoryId) {
    params.push(categoryId);
    where.push(`v.category_id = $${params.length}`);
  }
  const { rows } = await db.query(
    `SELECT v.* FROM v_room_availability v
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY v.room_number`,
    params
  );
  const { rows: categories } = await db.query(
    `SELECT category_id, name FROM room_categories ORDER BY base_price, name`
  );
  res.render('panel/rooms', {
    title: 'Номера',
    rooms: rows,
    categories,
    allowedStatuses: roomStatusesFor(req.session.user.role),
    isHotelAdmin: req.session.user.role === ROLES.HOTEL,
    filters: { q, status, category_id: categoryId || '' }
  });
});

router.post('/rooms/:id/status', requireSection('rooms'), async (req, res) => {
  if (req.session.user.role !== ROLES.HOTEL) {
    req.session.flash = {
      type: 'error',
      message: 'Ручная смена статуса — только администратор отеля. На ресепшене статус меняется автоматически: заезд → занят, выезд → требует уборки.'
    };
    return res.redirect('/panel/rooms');
  }
  const err = validateRoomStatus(req.body.status);
  if (err) {
    req.session.flash = { type: 'error', message: err };
    return res.redirect('/panel/rooms');
  }
  const { rows: old } = await db.query('SELECT status FROM rooms WHERE room_id = $1', [req.params.id]);
  const current = old[0] ? old[0].status : null;
  if (!canChangeRoomStatus(req.session.user.role, current, req.body.status)) {
    req.session.flash = {
      type: 'error',
      message: 'Недопустимый статус номера'
    };
    return res.redirect('/panel/rooms');
  }
  await db.query('UPDATE rooms SET status = $1 WHERE room_id = $2', [req.body.status, req.params.id]);
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'номера',
    oldValue: current ? `статус=${current}` : null,
    newValue: `статус=${req.body.status}; room_id=${req.params.id}`,
    ip: clientIp(req)
  });
  req.session.flash = { type: 'success', message: 'Статус номера обновлён' };
  res.redirect('/panel/rooms');
});

router.get('/bookings', requireSection('bookings'), async (req, res) => {
  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || '').trim();
  const from = String(req.query.from || '').trim();
  const to = String(req.query.to || '').trim();
  const sort = String(req.query.sort || 'created_desc').trim();
  const params = [];
  const where = [];
  if (q) {
    params.push(`%${q}%`);
    where.push(`(
      b.booking_number ILIKE $${params.length}
      OR g.last_name ILIKE $${params.length}
      OR g.first_name ILIKE $${params.length}
      OR COALESCE(g.phone, '') ILIKE $${params.length}
      OR r.room_number::text ILIKE $${params.length}
    )`);
  }
  if (status) {
    params.push(status);
    where.push(`b.status = $${params.length}`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
    params.push(from);
    where.push(`b.check_in_date >= $${params.length}::date`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    params.push(to);
    where.push(`b.check_in_date <= $${params.length}::date`);
  }
  const orderMap = {
    created_desc: 'b.created_at DESC, b.booking_id DESC',
    check_in_desc: 'b.check_in_date DESC, b.booking_id DESC',
    check_in_asc: 'b.check_in_date ASC, b.booking_id ASC',
    check_out_desc: 'b.check_out_date DESC, b.booking_id DESC'
  };
  const { rows } = await db.query(
    `SELECT b.*, g.last_name, g.first_name, g.phone, r.room_number, c.name AS category_name
     FROM bookings b
     JOIN guests g ON g.guest_id = b.guest_id
     JOIN rooms r ON r.room_id = b.room_id
     JOIN room_categories c ON c.category_id = r.category_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ${orderMap[sort] || orderMap.created_desc}`,
    params
  );
  res.render('panel/bookings', {
    title: 'Бронирования',
    bookings: rows,
    filters: { q, status, from, to, sort: orderMap[sort] ? sort : 'created_desc' }
  });
});

router.post('/bookings/:id/check-in', requireSection('bookings'), async (req, res) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN'); // старт транзакции: заезд + welcome
    const { rows: bookingRows } = await client.query(
      `SELECT b.booking_id, b.room_id, b.price, c.name AS category_name,
              COALESCE((
                SELECT SUM(CASE WHEN p.type = 'возврат' THEN -p.amount ELSE p.amount END)
                FROM payments p WHERE p.booking_id = b.booking_id
              ), 0)::numeric AS paid,
              COALESCE((
                SELECT SUM(s.price) FROM booking_services bs
                JOIN special_services s ON s.service_id = bs.service_id
                WHERE bs.booking_id = b.booking_id AND s.price > 0
              ), 0)::numeric AS extras
       FROM bookings b
       JOIN rooms r ON r.room_id = b.room_id
       JOIN room_categories c ON c.category_id = r.category_id
       WHERE b.booking_id = $1`,
      [req.params.id]
    );
    if (!bookingRows[0]) throw new Error('Бронь не найдена');
    await client.query('CALL sp_check_in($1, $2)', [req.params.id, req.session.user.id]); // бронь+номер
    const { applyWelcomeOnCheckIn } = require('../lib/amenities');
    const welcome = await applyWelcomeOnCheckIn(client, {
      bookingId: bookingRows[0].booking_id,
      roomId: bookingRows[0].room_id,
      categoryName: bookingRows[0].category_name,
      userId: req.session.user.id
    });
    await client.query('COMMIT'); // всё ок — зафиксировать
    const list = welcome.attached.length ? welcome.attached.join(', ') : 'по тарифу';
    const debt = Math.max(
      0,
      Math.round((Number(bookingRows[0].price) - Number(bookingRows[0].paid)) * 100) / 100
    );
    const extras = Math.round(Number(bookingRows[0].extras || 0) * 100) / 100;
    const payNote = debt > 0
      ? ` Принять оплату при заселении: ${debt.toLocaleString('ru-RU')} ₽${extras > 0 ? ` (в т.ч. доп. услуги ${extras.toLocaleString('ru-RU')} ₽)` : ''}.`
      : '';
    req.session.flash = {
      type: 'success',
      message: `Гость заселён · welcome (${welcome.packageLabel}): ${list}. Задача горничной создана.${payNote}`
    };
  } catch (e) {
    await client.query('ROLLBACK'); // ошибка — откатить заезд и welcome
    req.session.flash = { type: 'error', message: e.message };
  } finally {
    client.release();
  }
  res.redirect('/panel/bookings');
});

router.post('/bookings/:id/check-out', requireSection('bookings'), async (req, res) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN'); // старт: выезд + статус номера + задача уборки
    await client.query('CALL sp_check_out($1, $2)', [req.params.id, req.session.user.id]);
    await client.query('COMMIT'); // успех
    req.session.flash = { type: 'success', message: 'Гость выселен, номер требует уборки' };
  } catch (e) {
    await client.query('ROLLBACK'); // откат выезда
    req.session.flash = { type: 'error', message: e.message };
  } finally {
    client.release();
  }
  res.redirect('/panel/bookings');
});

router.post('/bookings/:id/cancel', requireSection('bookings'), async (req, res) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN'); // старт отмены брони
    await client.query('CALL sp_cancel_booking($1, $2)', [req.params.id, req.session.user.id]);
    await client.query('COMMIT'); // успех
    req.session.flash = { type: 'success', message: 'Бронь отменена' };
  } catch (e) {
    await client.query('ROLLBACK'); // откат отмены
    req.session.flash = { type: 'error', message: e.message };
  } finally {
    client.release();
  }
  res.redirect('/panel/bookings');
});

router.get('/guests', requireSection('guests'), async (req, res) => {
  const q = String(req.query.q || '').trim();
  const active = String(req.query.active || '').trim();
  const params = [];
  const where = [`login NOT LIKE 'archived-%'`];
  if (q) {
    params.push(`%${q}%`);
    where.push(`(
      last_name ILIKE $${params.length}
      OR first_name ILIKE $${params.length}
      OR COALESCE(middle_name, '') ILIKE $${params.length}
      OR COALESCE(phone, '') ILIKE $${params.length}
      OR COALESCE(passport, '') ILIKE $${params.length}
      OR login ILIKE $${params.length}
      OR COALESCE(email, '') ILIKE $${params.length}
    )`);
  }
  if (active === '1') where.push('is_active = TRUE');
  if (active === '0') where.push('is_active = FALSE');
  const { rows } = await db.query(
    `SELECT guest_id, login, email, last_name, first_name, middle_name, phone, passport, is_active, registration_date
     FROM guests
     WHERE ${where.join(' AND ')}
     ORDER BY registration_date DESC, guest_id DESC`,
    params
  );
  res.render('panel/guests', {
    title: 'Гости',
    guests: rows,
    filters: { q, active }
  });
});

router.post('/guests', requireSection('guests'), async (req, res) => {
  const miss = requireFields(req.body, ['login', 'last_name', 'first_name', 'password']);
  if (miss) {
    req.session.flash = { type: 'error', message: miss };
    return res.redirect('/panel/guests');
  }
  try {
    const { getSettings } = require('../lib/security');
    const { bcryptRounds } = await getSettings();
    const hash = await bcrypt.hash(String(req.body.password), bcryptRounds);
    await db.query(
      `INSERT INTO guests (login, email, last_name, first_name, middle_name, passport, phone, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        String(req.body.login).trim(),
        String(req.body.email || '').trim() || null,
        String(req.body.last_name).trim(),
        String(req.body.first_name).trim(),
        String(req.body.middle_name || '').trim() || null,
        String(req.body.passport || '').trim() || null,
        String(req.body.phone || '').trim() || null,
        hash
      ]
    );
    await writeAudit({
      userId: req.session.user.id,
      operationType: 'СОЗДАНИЕ',
      objectName: 'гости',
      newValue: req.body.login,
      ip: clientIp(req)
    });
    req.session.flash = { type: 'success', message: 'Гость добавлен' };
  } catch (e) {
    req.session.flash = {
      type: 'error',
      message: e.code === '23505' ? 'Логин, email или паспорт уже заняты' : e.message
    };
  }
  res.redirect('/panel/guests');
});

router.post('/guests/:id/update', requireSection('guests'), async (req, res) => {
  const miss = requireFields(req.body, ['last_name', 'first_name']);
  if (miss) {
    req.session.flash = { type: 'error', message: miss };
    return res.redirect('/panel/guests');
  }
  try {
    await db.query(
      `UPDATE guests SET
         last_name = $1,
         first_name = $2,
         middle_name = $3,
         passport = $4,
         phone = $5,
         email = $6
       WHERE guest_id = $7`,
      [
        String(req.body.last_name).trim(),
        String(req.body.first_name).trim(),
        String(req.body.middle_name || '').trim() || null,
        String(req.body.passport || '').trim() || null,
        String(req.body.phone || '').trim() || null,
        String(req.body.email || '').trim() || null,
        req.params.id
      ]
    );
    await writeAudit({
      userId: req.session.user.id,
      operationType: 'ОБНОВЛЕНИЕ',
      objectName: 'гости',
      newValue: `guest_id=${req.params.id}; ФИО обновлены`,
      ip: clientIp(req)
    });
    req.session.flash = { type: 'success', message: 'Данные гостя сохранены' };
  } catch (e) {
    req.session.flash = {
      type: 'error',
      message: e.code === '23505' ? 'Email или паспорт уже заняты' : e.message
    };
  }
  res.redirect('/panel/guests');
});

router.post('/guests/:id/toggle', requireSection('guests'), async (req, res) => {
  const { rows } = await db.query('SELECT is_active FROM guests WHERE guest_id = $1', [req.params.id]);
  if (!rows[0]) {
    req.session.flash = { type: 'error', message: 'Гость не найден' };
    return res.redirect('/panel/guests');
  }
  const willBlock = rows[0].is_active;
  await db.query(
    `UPDATE guests
     SET is_active = NOT is_active,
         block_reason = CASE WHEN $2 THEN 'Доступ к сайту закрыт на ресепшене. Напишите в поддержку, если это ошибка.' ELSE NULL END,
         blocked_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
         blocked_by = CASE WHEN $2 THEN $3::integer ELSE NULL END
     WHERE guest_id = $1`,
    [req.params.id, willBlock, Number(req.session.user.id)]
  );
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'гости',
    newValue: `${willBlock ? 'блок' : 'разблок'} guest_id=${req.params.id}`,
    ip: clientIp(req)
  });
  res.redirect('/panel/guests');
});

router.get('/tariffs', requireSection('tariffs'), async (req, res) => {
  const { rows: tariffs } = await db.query(
    `SELECT t.*, c.name AS category_name
     FROM tariffs t JOIN room_categories c ON c.category_id = t.category_id
     ORDER BY t.start_date DESC, c.name`
  );
  const { rows: categories } = await db.query('SELECT category_id, name FROM room_categories ORDER BY category_id');
  res.render('panel/tariffs', { title: 'Тарифы', tariffs, categories });
});

router.post('/tariffs', requireSection('tariffs'), async (req, res) => {
  const miss = requireFields(req.body, ['price_per_day', 'start_date', 'end_date', 'category_id']);
  if (miss) {
    req.session.flash = { type: 'error', message: miss };
    return res.redirect('/panel/tariffs');
  }
  try {
    await db.query(
      `INSERT INTO tariffs (price_per_day, start_date, end_date, is_active, category_id)
       VALUES ($1,$2,$3,TRUE,$4)`,
      [req.body.price_per_day, req.body.start_date, req.body.end_date, req.body.category_id]
    );
    await writeAudit({
      userId: req.session.user.id,
      operationType: 'СОЗДАНИЕ',
      objectName: 'тарифы',
      newValue: `price=${req.body.price_per_day}; cat=${req.body.category_id}`,
      ip: clientIp(req)
    });
    req.session.flash = { type: 'success', message: 'Тариф добавлен' };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message };
  }
  res.redirect('/panel/tariffs');
});

router.get('/promos', requireSection('promos'), async (req, res) => {
  const { rows: promos } = await db.query(
    `SELECT p.*, c.name AS category_name
     FROM promo_codes p
     LEFT JOIN room_categories c ON c.category_id = p.category_id
     ORDER BY p.promo_id DESC`
  );
  const { rows: categories } = await db.query('SELECT category_id, name FROM room_categories ORDER BY category_id');
  res.render('panel/promos', { title: 'Промокоды', promos, categories });
});

router.post('/promos', requireSection('promos'), async (req, res) => {
  const miss = requireFields(req.body, ['code', 'discount_type', 'discount_value', 'start_date', 'end_date']);
  if (miss) {
    req.session.flash = { type: 'error', message: miss };
    return res.redirect('/panel/promos');
  }
  try {
    await db.query(
      `INSERT INTO promo_codes
       (code, discount_type, discount_value, start_date, end_date, usage_limit, created_by, category_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        req.body.code.trim().toUpperCase(),
        req.body.discount_type,
        req.body.discount_value,
        req.body.start_date,
        req.body.end_date,
        req.body.usage_limit || 50,
        req.session.user.id,
        req.body.category_id || null
      ]
    );
    req.session.flash = { type: 'success', message: 'Промокод создан' };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message };
  }
  res.redirect('/panel/promos');
});

router.get('/payments', requireSection('payments'), async (req, res) => {
  const q = String(req.query.q || '').trim();
  const method = String(req.query.method || '').trim();
  const params = [];
  const where = [];
  if (q) {
    params.push(`%${q}%`);
    where.push(`b.booking_number ILIKE $${params.length}`);
  }
  if (method) {
    params.push(method);
    where.push(`p.method = $${params.length}`);
  }
  const sql = `
    SELECT p.*, b.booking_number
    FROM payments p JOIN bookings b ON b.booking_id = p.booking_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY p.payment_date DESC LIMIT 100`;
  const { rows } = await db.query(sql, params);
  res.render('panel/payments', { title: 'Платежи', payments: rows, q, method });
});

async function sendReportPdf(req, res, payload) {
  const { rows } = await db.query(
    `SELECT last_name, first_name, middle_name FROM system_users WHERE user_id = $1`,
    [req.session.user.id]
  );
  const authorRow = rows[0] || {};
  const pdf = await buildReportPdf({
    ...payload,
    author: {
      role: req.session.user.role,
      lastName: authorRow.last_name,
      firstName: authorRow.first_name,
      middleName: authorRow.middle_name
    }
  });
  const ascii = `report_${payload.from}_${payload.to}.pdf`;
  const utf = encodeURIComponent(`Отчёт_${payload.from}_${payload.to}.pdf`);
  const preview = String(req.query.preview || '') === '1' || String(req.query.view || '') === 'inline';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `${preview ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${utf}`
  );
  res.send(pdf);
}

router.get('/reports', requireSection('reports'), async (req, res) => {
  const today = new Date();
  const monthAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
  const ymd = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const from = req.query.from || ymd(monthAgo);
  const to = req.query.to || ymd(today);
  const role = req.session.user.role;
  const isHotel = role === ROLES.HOTEL;
  const isReception = role === ROLES.RECEPTION;
  const isMaid = role === ROLES.MAID;

  const cleaningQ = db.query(
    `SELECT m.entry_date, m.record_type, m.status, m.description, m.quantity_used,
            r.room_number, w.name AS item_name,
            u.last_name, u.first_name
     FROM maintenance_logs m
     JOIN rooms r ON r.room_id = m.room_id
     JOIN system_users u ON u.user_id = m.user_id
     LEFT JOIN warehouse w ON w.item_id = m.item_id
     WHERE m.entry_date::date BETWEEN $1::date AND $2::date
     ORDER BY m.entry_date DESC
     LIMIT 100`,
    [from, to]
  );
  const cleaningStatsQ = db.query(
    `SELECT
       COUNT(*) FILTER (WHERE record_type IN ('уборка', 'ежедневная_уборка') AND status = 'выполнена')::int AS cleaned,
       COUNT(*) FILTER (WHERE record_type = 'заявка_на_ремонт')::int AS repairs,
       COUNT(*) FILTER (WHERE status IN ('открыта', 'в_работе'))::int AS open_tasks,
       COALESCE(SUM(quantity_used),0)::int AS materials_used
     FROM maintenance_logs
     WHERE entry_date::date BETWEEN $1::date AND $2::date`,
    [from, to]
  );

  if (isMaid) {
    const [cleaning, cleaningStats] = await Promise.all([cleaningQ, cleaningStatsQ]);
    const maidPayload = {
      from,
      to,
      cash: [],
      finance: null,
      debts: [],
      promos: [],
      arrivals: [],
      cleaning: cleaning.rows,
      cleaningStats: cleaningStats.rows[0],
      isHotel: false,
      isReception: false,
      isMaid: true
    };
    if (req.query.export === 'pdf') return sendReportPdf(req, res, maidPayload);
    return res.render('panel/reports', {
      title: 'Отчёты',
      ...maidPayload
    });
  }

  // Ресепшен — лист заездов/выездов и отчёт по броням (без финансов отеля)
  if (isReception) {
    const { rows: arrivals } = await db.query(
      `SELECT b.booking_number, b.check_in_date, b.check_out_date, b.status, b.price,
              r.room_number, g.last_name, g.first_name, g.phone
       FROM bookings b
       JOIN rooms r ON r.room_id = b.room_id
       JOIN guests g ON g.guest_id = b.guest_id
       WHERE b.check_in_date BETWEEN $1::date AND $2::date
          OR b.check_out_date BETWEEN $1::date AND $2::date
       ORDER BY b.check_in_date DESC, b.booking_id DESC`,
      [from, to]
    );
    const receptionPayload = {
      from,
      to,
      cash: [],
      finance: null,
      debts: [],
      promos: [],
      arrivals,
      cleaning: [],
      cleaningStats: { cleaned: 0, repairs: 0, open_tasks: 0, materials_used: 0 },
      isHotel: false,
      isReception: true,
      isMaid: false
    };
    if (req.query.export === 'pdf') return sendReportPdf(req, res, receptionPayload);
    return res.render('panel/reports', { title: 'Отчёты', ...receptionPayload });
  }

  // Администратор отеля — касса, финансы, долги, промо (уборка/склад — у горничной)
  const [cash, finance, debts, promos] = await Promise.all([
    db.query(
      `SELECT method, COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS sum
       FROM payments
       WHERE payment_date::date BETWEEN $1::date AND $2::date
         AND type <> 'возврат'
       GROUP BY method ORDER BY method`,
      [from, to]
    ),
    db.query(
      `SELECT
         COALESCE(SUM(b.price),0)::numeric AS accrued,
         COALESCE((
           SELECT SUM(p.amount) FROM payments p
           WHERE p.payment_date::date BETWEEN $1::date AND $2::date AND p.type <> 'возврат'
         ),0)::numeric AS paid,
         COALESCE((
           SELECT SUM(p.amount) FROM payments p
           WHERE p.payment_date::date BETWEEN $1::date AND $2::date AND p.type = 'возврат'
         ),0)::numeric AS refunds,
         COALESCE(AVG(b.price / NULLIF((b.check_out_date - b.check_in_date),0)),0)::numeric AS adr,
         (
           SELECT COUNT(*)::int FROM rooms WHERE status <> 'заблокирован'
         ) AS available_rooms
       FROM bookings b
       WHERE b.created_at::date BETWEEN $1::date AND $2::date
         AND b.status NOT IN ('отменена')`,
      [from, to]
    ),
    db.query(
      `SELECT b.booking_number, b.price,
              COALESCE(SUM(CASE WHEN p.type = 'возврат' THEN -p.amount ELSE p.amount END),0)::numeric AS paid,
              (b.price - COALESCE(SUM(CASE WHEN p.type = 'возврат' THEN -p.amount ELSE p.amount END),0))::numeric AS debt,
              g.last_name, g.first_name, g.phone
       FROM bookings b
       JOIN guests g ON g.guest_id = b.guest_id
       LEFT JOIN payments p ON p.booking_id = b.booking_id
       WHERE b.status NOT IN ('отменена', 'гость_не_явился')
       GROUP BY b.booking_id, b.booking_number, b.price, g.last_name, g.first_name, g.phone
       HAVING b.price > COALESCE(SUM(CASE WHEN p.type = 'возврат' THEN -p.amount ELSE p.amount END),0)
       ORDER BY debt DESC
       LIMIT 50`
    ),
    db.query(
      `SELECT pr.code, pr.discount_type, pr.discount_value, pr.times_used, pr.usage_limit, pr.is_active,
              COUNT(b.booking_id)::int AS bookings_in_period,
              COALESCE(SUM(b.price),0)::numeric AS booking_sum
       FROM promo_codes pr
       LEFT JOIN bookings b ON b.promo_id = pr.promo_id
         AND b.created_at::date BETWEEN $1::date AND $2::date
       GROUP BY pr.promo_id
       ORDER BY pr.promo_id DESC`,
      [from, to]
    )
  ]);

  const fin = finance.rows[0] || {};
  const available = Number(fin.available_rooms || 1) || 1;
  const days = Math.max(1, Math.round((new Date(to) - new Date(from)) / 86400000) + 1);
  const revpar = Number(fin.paid || 0) / (available * days);

  const reportPayload = {
    from,
    to,
    cash: cash.rows,
    finance: {
      accrued: fin.accrued,
      paid: fin.paid,
      refunds: fin.refunds,
      adr: fin.adr,
      revpar
    },
    debts: debts.rows,
    promos: promos.rows,
    arrivals: [],
    cleaning: [],
    cleaningStats: { cleaned: 0, repairs: 0, open_tasks: 0, materials_used: 0 },
    isHotel: true,
    isReception: false,
    isMaid: false
  };
  if (req.query.export === 'pdf') return sendReportPdf(req, res, reportPayload);

  res.render('panel/reports', { title: 'Отчёты', ...reportPayload });
});

router.get('/maintenance', requireSection('maintenance'), async (req, res) => {
  const shift = await loadMaidShift(db, req.session.user.id);
  const myFloorSet = new Set(shift.myFloors);
  const { rows: logs } = await db.query(
    `SELECT m.*, r.room_number, w.name AS item_name
     FROM maintenance_logs m
     JOIN rooms r ON r.room_id = m.room_id
     LEFT JOIN warehouse w ON w.item_id = m.item_id
     ORDER BY m.entry_date DESC LIMIT 80`
  );
  const myLogs = logs.filter((l) => myFloorSet.has(floorFromRoomNumber(l.room_number)));
  const { rows: items } = await db.query(`SELECT item_id, name, stock_quantity FROM warehouse ORDER BY name`);
  res.render('panel/maintenance', {
    title: 'Обслуживание',
    logs: myLogs,
    rooms: shift.myRooms,
    items,
    shift
  });
});

async function finishCleaning(client, { roomId, userId, itemId, qty, recordType, description }) {
  const status = recordType === 'заявка_на_ремонт' ? 'открыта' : 'выполнена';
  await client.query(
    `INSERT INTO maintenance_logs (record_type, room_id, user_id, description, status, item_id, quantity_used)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [recordType, roomId, userId, description || null, status, itemId, qty]
  );

  if (itemId && qty > 0) {
    const { rowCount } = await client.query(
      `UPDATE warehouse
       SET stock_quantity = stock_quantity - $1
       WHERE item_id = $2 AND stock_quantity >= $1`,
      [qty, itemId]
    );
    if (!rowCount) throw new Error('Недостаточно расходников на складе');
  }

  if (recordType === 'уборка' || recordType === 'ежедневная_уборка') {
    await client.query(
      `UPDATE rooms SET status = 'доступен', updated_at = NOW()
       WHERE room_id = $1 AND status IN ('требует_уборки', 'занят')`,
      [roomId]
    );
    await client.query(
      `UPDATE maintenance_logs SET status = 'выполнена'
       WHERE room_id = $1 AND record_type = 'уборка' AND status IN ('открыта', 'в_работе')`,
      [roomId]
    );
  }
}

async function assertMaidCanTouchRoom(userId, roomId) {
  const shift = await loadMaidShift(db, userId);
  const { rows } = await db.query(`SELECT room_number FROM rooms WHERE room_id = $1`, [roomId]);
  if (!rows[0]) throw new Error('Номер не найден');
  if (!roomOnMaidFloors(rows[0].room_number, shift.myFloors)) {
    throw new Error(
      `Этот номер не на вашей смене (ваши этажи: ${shift.myFloors.join(', ') || '—'})`
    );
  }
  return shift;
}

router.post('/maintenance/quick-clean', requireSection('maintenance'), async (req, res) => {
  const client = await db.pool.connect();
  try {
    const roomId = Number(req.body.room_id);
    const itemId = req.body.item_id ? Number(req.body.item_id) : null;
    const qty = Math.max(0, Number(req.body.quantity_used) || 0);
    if (!roomId) throw new Error('Выберите номер');
    await assertMaidCanTouchRoom(req.session.user.id, roomId);
    await client.query('BEGIN'); // уборка + статус номера + склад
    await finishCleaning(client, {
      roomId,
      userId: req.session.user.id,
      itemId,
      qty,
      recordType: 'уборка',
      description: 'Уборка выполнена'
    });
    await client.query('COMMIT'); // успех
    req.session.flash = { type: 'success', message: 'Номер убран и снова доступен' };
  } catch (e) {
    await client.query('ROLLBACK'); // откат уборки/списания
    req.session.flash = { type: 'error', message: e.message };
  } finally {
    client.release();
  }
  res.redirect('/panel/maintenance');
});

router.post('/maintenance', requireSection('maintenance'), async (req, res) => {
  const miss = requireFields(req.body, ['record_type', 'room_id']);
  if (miss) {
    req.session.flash = { type: 'error', message: miss };
    return res.redirect('/panel/maintenance');
  }
  const client = await db.pool.connect();
  try {
    const roomId = Number(req.body.room_id);
    const itemId = req.body.item_id ? Number(req.body.item_id) : null;
    const qty = Math.max(0, Number(req.body.quantity_used) || 0);
    await assertMaidCanTouchRoom(req.session.user.id, roomId);
    await client.query('BEGIN'); // запись журнала ± склад ± статус
    await finishCleaning(client, {
      roomId,
      userId: req.session.user.id,
      itemId,
      qty,
      recordType: req.body.record_type,
      description: req.body.description || null
    });
    await client.query('COMMIT'); // успех
    const done = req.body.record_type !== 'заявка_на_ремонт';
    req.session.flash = {
      type: 'success',
      message: done
        ? `Готово${itemId && qty ? `, списано ${qty}` : ''}`
        : 'Заявка на ремонт создана'
    };
  } catch (e) {
    await client.query('ROLLBACK'); // откат при ошибке склада/статуса
    req.session.flash = { type: 'error', message: e.message };
  } finally {
    client.release();
  }
  res.redirect('/panel/maintenance');
});

router.post('/maintenance/:id/complete', requireSection('maintenance'), async (req, res) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN'); // закрытие задачи уборки
    await client.query('CALL sp_complete_cleaning($1, $2)', [req.params.id, req.session.user.id]);
    await client.query('COMMIT'); // успех
    req.session.flash = { type: 'success', message: 'Работа отмечена выполненной' };
  } catch (e) {
    await client.query('ROLLBACK'); // откат
    req.session.flash = { type: 'error', message: e.message };
  } finally {
    client.release();
  }
  res.redirect('/panel/maintenance');
});

router.get('/warehouse', requireSection('warehouse'), async (req, res) => {
  const { rows } = await db.query('SELECT * FROM warehouse ORDER BY name');
  res.render('panel/warehouse', {
    title: 'Склад',
    items: rows,
    canRestock: true
  });
});

router.post('/warehouse/auto-restock', requireSection('warehouse'), async (req, res) => {
  const { rows } = await db.query(
    `UPDATE warehouse
     SET stock_quantity = GREATEST(min_stock * 2, min_stock + 10),
         last_restock_date = CURRENT_DATE
     WHERE stock_quantity <= min_stock
     RETURNING item_id, name, stock_quantity, min_stock`
  );
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'склад',
    newValue: rows.length
      ? `автопополнение: ${rows.map((r) => r.name).join(', ')}`
      : 'автопополнение: дефицита нет',
    ip: clientIp(req)
  });
  req.session.flash = {
    type: rows.length ? 'success' : 'error',
    message: rows.length
      ? `Автопополнение: ${rows.length} поз. доведено до нормы`
      : 'Дефицита нет — все позиции выше минимума'
  };
  res.redirect('/panel/warehouse');
});

router.post('/warehouse/:id/restock', requireSection('warehouse'), async (req, res) => {
  const qty = Number(req.body.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    req.session.flash = { type: 'error', message: 'Укажите положительное количество' };
    return res.redirect('/panel/warehouse');
  }
  await db.query(
    `UPDATE warehouse SET stock_quantity = stock_quantity + $1, last_restock_date = CURRENT_DATE
     WHERE item_id = $2`,
    [qty, req.params.id]
  );
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'склад',
    newValue: `item_id=${req.params.id}; +${qty}`,
    ip: clientIp(req)
  });
  req.session.flash = { type: 'success', message: 'Склад пополнен' };
  res.redirect('/panel/warehouse');
});

router.get('/users', requireSection('users'), async (req, res) => {
  const { rows: users } = await db.query(
    `SELECT u.user_id, u.login, u.last_name, u.first_name, u.is_active, u.block_reason, r.name AS role_name
     FROM system_users u JOIN roles r ON r.role_id = u.role_id
     ORDER BY u.user_id DESC`
  );
  const { rows: roles } = await db.query('SELECT * FROM roles WHERE name <> $1 ORDER BY role_id', ['Гость']);
  const { rows: guests } = await db.query(
    `SELECT guest_id, login, last_name, first_name, email, is_active, block_reason
     FROM guests
     WHERE login NOT LIKE 'archived-%'
     ORDER BY guest_id DESC`
  );
  res.render('panel/users', { title: 'Пользователи', users, roles, guests });
});

router.post('/users/:id/block', requireSection('users'), async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) {
    req.session.flash = { type: 'error', message: 'Напишите, почему закрываете доступ' };
    return res.redirect('/panel/users');
  }
  if (Number(req.params.id) === Number(req.session.user.id)) {
    req.session.flash = { type: 'error', message: 'Нельзя закрыть доступ своей учётной записи' };
    return res.redirect('/panel/users');
  }
  const { rowCount } = await db.query(
    `UPDATE system_users
     SET is_active = FALSE, block_reason = $1, blocked_at = NOW()
     WHERE user_id = $2`,
    [reason, req.params.id]
  );
  if (!rowCount) {
    req.session.flash = { type: 'error', message: 'Пользователь не найден' };
    return res.redirect('/panel/users');
  }
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'пользователи_системы',
    newValue: `блок user_id=${req.params.id}; ${reason}`,
    ip: clientIp(req)
  });
  req.session.flash = { type: 'success', message: 'Доступ сотрудника закрыт' };
  res.redirect('/panel/users');
});

router.post('/users/:id/unblock', requireSection('users'), async (req, res) => {
  await db.query(
    `UPDATE system_users
     SET is_active = TRUE, block_reason = NULL, blocked_at = NULL
     WHERE user_id = $1`,
    [req.params.id]
  );
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'пользователи_системы',
    newValue: `разблок user_id=${req.params.id}`,
    ip: clientIp(req)
  });
  req.session.flash = { type: 'success', message: 'Доступ сотрудника открыт' };
  res.redirect('/panel/users');
});

router.post('/users/:id/role', requireSection('users'), async (req, res) => {
  const roleId = Number(req.body.role_id);
  if (!roleId) {
    req.session.flash = { type: 'error', message: 'Выберите роль' };
    return res.redirect('/panel/users');
  }
  const { rows: roleRows } = await db.query(
    `SELECT role_id, name FROM roles WHERE role_id = $1 AND name <> 'Гость'`,
    [roleId]
  );
  if (!roleRows[0]) {
    req.session.flash = { type: 'error', message: 'Роль не найдена' };
    return res.redirect('/panel/users');
  }
  const { rows: before } = await db.query(
    `SELECT u.login, r.name AS role_name
     FROM system_users u JOIN roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1`,
    [req.params.id]
  );
  await db.query(`UPDATE system_users SET role_id = $1 WHERE user_id = $2`, [roleId, req.params.id]);
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'роли',
    oldValue: before[0] ? `${before[0].login}: ${before[0].role_name}` : null,
    newValue: `${before[0] ? before[0].login : req.params.id}: ${roleRows[0].name}`,
    ip: clientIp(req)
  });
  req.session.flash = { type: 'success', message: `Роль назначена: ${roleRows[0].name}` };
  res.redirect('/panel/users');
});

router.post('/users/guests/:id/block', requireSection('users'), async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) {
    req.session.flash = { type: 'error', message: 'Напишите гостю, почему сайт для него закрыт' };
    return res.redirect('/panel/users');
  }
  const { rowCount } = await db.query(
    `UPDATE guests
     SET is_active = FALSE, block_reason = $1, blocked_at = NOW(), blocked_by = $2
     WHERE guest_id = $3 AND login NOT LIKE 'archived-%'`,
    [reason, req.session.user.id, req.params.id]
  );
  if (!rowCount) {
    req.session.flash = { type: 'error', message: 'Гость не найден' };
    return res.redirect('/panel/users');
  }
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'гости',
    newValue: `блок сайта guest_id=${req.params.id}; ${reason}`,
    ip: clientIp(req)
  });
  req.session.flash = { type: 'success', message: 'Гость увидит эту причину при входе на сайт' };
  res.redirect('/panel/users');
});

router.post('/users/guests/:id/unblock', requireSection('users'), async (req, res) => {
  await db.query(
    `UPDATE guests
     SET is_active = TRUE, block_reason = NULL, blocked_at = NULL, blocked_by = NULL
     WHERE guest_id = $1`,
    [req.params.id]
  );
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'гости',
    newValue: `разблок сайта guest_id=${req.params.id}`,
    ip: clientIp(req)
  });
  req.session.flash = { type: 'success', message: 'Доступ гостя к сайту открыт' };
  res.redirect('/panel/users');
});

function stamp(value) {
  return db.moscowStamp(value);
}

router.get('/archive', requireSection('archive'), async (req, res) => {
  const preview = await previewArchive();
  const { rows } = await db.query(
    `SELECT archive_id, source_table, source_id, archived_at, reason
     FROM archived_records
     ORDER BY archived_at DESC
     LIMIT 50`
  );
  res.render('panel/archive', {
    title: 'Архив',
    preview,
    rows: rows.map((row) => ({ ...row, archived_label: stamp(row.archived_at) }))
  });
});

router.post('/archive/run', requireSection('archive'), async (req, res) => {
  try {
    const counts = await archiveOldRecords(req.session.user.id);
    const total = counts.bookings + counts.related + counts.audit + counts.maintenance + counts.guests;
    await writeAudit({
      userId: req.session.user.id,
      operationType: 'СОЗДАНИЕ',
      objectName: 'архив',
      newValue: `брони ${counts.bookings}, связи ${counts.related}, аудит ${counts.audit}, обслуживание ${counts.maintenance}, гости ${counts.guests}`,
      ip: clientIp(req)
    });
    req.session.flash = {
      type: 'success',
      message: total
        ? `В архив ушло записей: ${total}. Логин и пароль не копировались.`
        : 'Записей старше года нет, архив не изменился'
    };
  } catch (error) {
    req.session.flash = { type: 'error', message: error.message };
  }
  res.redirect('/panel/archive');
});

router.post('/users', requireSection('users'), async (req, res) => {
  const miss = requireFields(req.body, ['login', 'last_name', 'first_name', 'password', 'role_id']);
  if (miss) {
    req.session.flash = { type: 'error', message: miss };
    return res.redirect('/panel/users');
  }
  try {
    const { getSettings } = require('../lib/security');
    const { bcryptRounds } = await getSettings();
    const hash = await bcrypt.hash(req.body.password, bcryptRounds);
    await db.query(
      `INSERT INTO system_users (login, last_name, first_name, middle_name, password_hash, role_id)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        req.body.login.trim(),
        req.body.last_name.trim(),
        req.body.first_name.trim(),
        req.body.middle_name || null,
        hash,
        req.body.role_id
      ]
    );
    await writeAudit({
      userId: req.session.user.id,
      operationType: 'СОЗДАНИЕ',
      objectName: 'пользователи_системы',
      newValue: req.body.login,
      ip: clientIp(req)
    });
    req.session.flash = { type: 'success', message: 'Пользователь создан (пароль захеширован bcrypt)' };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message };
  }
  res.redirect('/panel/users');
});

router.get('/audit', requireSection('audit'), async (req, res) => {
  const { rows } = await db.query(
    `SELECT a.*, u.login
     FROM audit_log a
     JOIN system_users u ON u.user_id = a.user_id
     ORDER BY a.action_date DESC LIMIT 150`
  );
  res.render('panel/audit', { title: 'Журнал аудита', rows });
});

router.get('/backups', requireSection('backups'), async (req, res) => {
  const { rows } = await db.query(
    `SELECT b.*, u.login
     FROM backups b JOIN system_users u ON u.user_id = b.user_id
     ORDER BY b.backup_date DESC LIMIT 50`
  );
  let schedule = { enabled: false, everyDays: 4, nextAt: null, nextAtLabel: null };
  try {
    const r = await fetch(`${BACKUP_URL}/schedule`);
    if (r.ok) schedule = await r.json();
  } catch {
    schedule.offline = true;
  }
  res.render('panel/backups', {
    title: 'Резервные копии',
    backups: rows,
    backupService: BACKUP_URL,
    schedule
  });
});

router.post('/backups/create', requireSection('backups'), async (req, res) => {
  try {
    const r = await fetch(`${BACKUP_URL}/backup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: req.session.user.id, type: req.body.backup_type || 'полная' })
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Ошибка сервиса бэкапов');
    const rows = Number(data.rows || 0);
    req.session.flash = {
      type: rows > 0 ? 'success' : 'error',
      message: rows > 0
        ? `Копия создана: ${data.file}, строк данных: ${rows.toLocaleString('ru-RU')}, размер ${Number(data.size).toLocaleString('ru-RU')} байт`
        : 'Копия пустая, в файл не попали строки таблиц'
    };
  } catch (e) {
    req.session.flash = {
      type: 'error',
      message: `Сервис бэкапов недоступен (${e.message}). Запустите: npm run backup-service`
    };
  }
  res.redirect('/panel/backups');
});

router.post('/backups/:id/restore', requireSection('backups'), async (req, res) => {
  try {
    const r = await fetch(`${BACKUP_URL}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backupId: Number(req.params.id), userId: req.session.user.id })
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Ошибка восстановления');
    await writeAudit({
      userId: req.session.user.id,
      operationType: 'ВОССТАНОВЛЕНИЕ',
      objectName: 'резервные_копии',
      newValue: `backup_id=${req.params.id}`,
      ip: clientIp(req)
    });
    req.session.flash = { type: 'success', message: 'Данные восстановлены из резервной копии' };
  } catch (e) {
    req.session.flash = {
      type: 'error',
      message: `Восстановление не выполнено (${e.message}). Нужен сервис бэкапов и .sql-файл.`
    };
  }
  res.redirect('/panel/backups');
});

router.get('/security', requireSection('security'), async (req, res) => {
  const { getSettings } = require('../lib/security');
  const settings = await getSettings();
  res.render('panel/security', {
    title: 'Безопасность',
    bcryptRounds: settings.bcryptRounds,
    sessionHours: settings.sessionHours
  });
});

router.post('/security', requireSection('security'), async (req, res) => {
  const { setSettings } = require('../lib/security');
  const settings = await setSettings({
    bcryptRounds: req.body.bcrypt_rounds,
    sessionHours: req.body.session_hours
  });
  if (req.session.cookie) {
    req.session.cookie.maxAge = settings.sessionHours * 60 * 60 * 1000;
  }
  await writeAudit({
    userId: req.session.user.id,
    operationType: 'ОБНОВЛЕНИЕ',
    objectName: 'безопасность',
    newValue: `хэш=${settings.bcryptRounds}; сессия=${settings.sessionHours}ч`,
    ip: clientIp(req)
  });
  req.session.flash = { type: 'success', message: 'Параметры безопасности сохранены' };
  res.redirect('/panel/security');
});

router.get('/db-stats', requireSection('dbstats'), async (req, res) => {
  const t0 = process.hrtime.bigint();
  await db.query('SELECT 1');
  const probeMs = Number(process.hrtime.bigint() - t0) / 1e6;

  const { rows: dbRows } = await db.query(`
    SELECT blks_read, blks_hit, tup_fetched, tup_inserted, tup_updated, tup_deleted,
           xact_commit, xact_rollback
    FROM pg_stat_database
    WHERE datname = current_database()
  `);
  const dbStat = dbRows[0] || {};
  const hit = Number(dbStat.blks_hit || 0);
  const read = Number(dbStat.blks_read || 0);
  const cacheHitPct = hit + read > 0 ? Math.round((hit / (hit + read)) * 1000) / 10 : 100;

  const { rows: sizeRows } = await db.query(`SELECT pg_size_pretty(pg_database_size(current_database())) AS size`);
  const { rows: sessRows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`
  );
  const { rows: tables } = await db.query(`
    SELECT c.relname,
           pg_size_pretty(pg_total_relation_size(c.oid)) AS size,
           s.n_live_tup
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY pg_total_relation_size(c.oid) DESC
    LIMIT 12
  `);

  res.render('panel/db-stats', {
    title: 'БД и нагрузка',
    dbStat,
    dbSize: sizeRows[0]?.size || '—',
    activeSessions: sessRows[0]?.n || 0,
    probeMs: Math.round(probeMs * 100) / 100,
    cacheHitPct,
    tables
  });
});

router.post('/backups/schedule', requireSection('backups'), async (req, res) => {
  const enabled = req.body.enabled === '1';
  try {
    const r = await fetch(`${BACKUP_URL}/schedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled,
        userId: req.session.user.id,
        type: req.body.backup_type || 'полная'
      })
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Не удалось сохранить расписание');
    req.session.flash = {
      type: 'success',
      message: enabled
        ? `Автокопия каждые 4 дня включена. Следующая: ${data.nextAtLabel}`
        : 'Автокопия выключена'
    };
  } catch (e) {
    req.session.flash = {
      type: 'error',
      message: `Сервис бэкапов недоступен (${e.message}). Запустите: npm run backup-service`
    };
  }
  res.redirect('/panel/backups');
});

module.exports = router;
