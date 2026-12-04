const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(requireAdmin);

router.get('/', async (req, res) => {
  try {
    const stats = await Promise.all([
      db.query(`SELECT COUNT(*)::int AS n FROM rooms`),
      db.query(`SELECT COUNT(*)::int AS n FROM bookings WHERE status IN ('PENDING','CONFIRMED','CHECKED_IN')`),
      db.query(`SELECT COUNT(*)::int AS n FROM guests WHERE is_active = TRUE`),
      db.query(`SELECT COALESCE(SUM(amount),0) AS sum FROM payments WHERE payment_date::date = CURRENT_DATE`)
    ]);
    const { rows: recent } = await db.query(
      `SELECT b.booking_number, b.status, b.price, b.check_in_date, g.last_name, g.first_name, r.room_number
       FROM bookings b
       LEFT JOIN guests g ON g.guest_id = b.guest_id
       LEFT JOIN rooms r ON r.room_id = b.room_id
       ORDER BY b.created_at DESC LIMIT 8`
    );
    res.render('admin/dashboard', {
      title: 'Панель администратора',
      stats: {
        rooms: stats[0].rows[0].n,
        bookings: stats[1].rows[0].n,
        guests: stats[2].rows[0].n,
        paymentsToday: stats[3].rows[0].sum
      },
      recent
    });
  } catch (err) {
    console.error(err);
    res.render('admin/dashboard', {
      title: 'Панель администратора',
      stats: { rooms: 0, bookings: 0, guests: 0, paymentsToday: 0 },
      recent: []
    });
  }
});

router.get('/rooms', async (req, res) => {
  const { rows } = await db.query(
    `SELECT r.*, c.name AS category_name
     FROM rooms r
     JOIN room_categories c ON c.category_id = r.category_id
     ORDER BY r.room_number`
  );
  res.render('admin/rooms', { title: 'Номера', rooms: rows });
});

router.post('/rooms/:id/status', async (req, res) => {
  const { status } = req.body;
  await db.query('UPDATE rooms SET status = $1 WHERE room_id = $2', [status, req.params.id]);
  await db.query(
    `INSERT INTO audit_log (user_id, operation_type, object_name, new_value)
     VALUES ($1, 'UPDATE', 'rooms', $2)`,
    [req.session.user.id, `room_id=${req.params.id}; status=${status}`]
  );
  req.session.flash = { type: 'success', message: 'Статус номера обновлён' };
  res.redirect('/admin/rooms');
});

router.get('/bookings', async (req, res) => {
  const { rows } = await db.query(
    `SELECT b.*, g.last_name, g.first_name, g.email, r.room_number, c.name AS category_name
     FROM bookings b
     LEFT JOIN guests g ON g.guest_id = b.guest_id
     LEFT JOIN rooms r ON r.room_id = b.room_id
     LEFT JOIN room_categories c ON c.category_id = r.category_id
     ORDER BY b.created_at DESC`
  );
  res.render('admin/bookings', { title: 'Бронирования', bookings: rows });
});

router.post('/bookings/:id/status', async (req, res) => {
  const { status } = req.body;
  await db.query('UPDATE bookings SET status = $1 WHERE booking_id = $2', [status, req.params.id]);
  await db.query(
    `INSERT INTO audit_log (user_id, operation_type, object_name, new_value)
     VALUES ($1, 'UPDATE', 'bookings', $2)`,
    [req.session.user.id, `booking_id=${req.params.id}; status=${status}`]
  );
  req.session.flash = { type: 'success', message: 'Статус брони обновлён' };
  res.redirect('/admin/bookings');
});

router.get('/guests', async (req, res) => {
  const { rows } = await db.query(
    `SELECT guest_id, login, email, last_name, first_name, middle_name, phone, passport, is_active, registration_date
     FROM guests ORDER BY registration_date DESC`
  );
  res.render('admin/guests', { title: 'Гости', guests: rows });
});

router.post('/guests/:id/toggle', async (req, res) => {
  await db.query('UPDATE guests SET is_active = NOT is_active WHERE guest_id = $1', [req.params.id]);
  await db.query(
    `INSERT INTO audit_log (user_id, operation_type, object_name, new_value)
     VALUES ($1, 'TOGGLE_ACTIVE', 'guests', $2)`,
    [req.session.user.id, `guest_id=${req.params.id}`]
  );
  res.redirect('/admin/guests');
});

router.get('/users', async (req, res) => {
  const { rows: users } = await db.query(
    `SELECT u.user_id, u.login, u.last_name, u.first_name, u.is_active, r.name AS role_name
     FROM users u JOIN roles r ON r.role_id = u.role_id
     ORDER BY u.user_id DESC`
  );
  const { rows: roles } = await db.query('SELECT * FROM roles ORDER BY role_id');
  res.render('admin/users', { title: 'Пользователи', users, roles });
});

router.post('/users', async (req, res) => {
  try {
    const { login, last_name, first_name, middle_name, password, role_id } = req.body;
    const { getSettings } = require('../lib/security');
    const { bcryptRounds } = await getSettings();
    const hash = await bcrypt.hash(password, bcryptRounds);
    await db.query(
      `INSERT INTO users (login, last_name, first_name, middle_name, password_hash, role_id)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [login, last_name, first_name, middle_name || null, hash, role_id]
    );
    await db.query(
      `INSERT INTO audit_log (user_id, operation_type, object_name, new_value)
       VALUES ($1, 'CREATE', 'users', $2)`,
      [req.session.user.id, login]
    );
    req.session.flash = { type: 'success', message: 'Пользователь создан' };
  } catch (err) {
    console.error(err);
    req.session.flash = { type: 'error', message: 'Не удалось создать пользователя' };
  }
  res.redirect('/admin/users');
});

router.post('/users/:id/toggle', async (req, res) => {
  await db.query('UPDATE users SET is_active = NOT is_active WHERE user_id = $1', [req.params.id]);
  await db.query(
    `INSERT INTO audit_log (user_id, operation_type, object_name, new_value)
     VALUES ($1, 'TOGGLE_ACTIVE', 'users', $2)`,
    [req.session.user.id, `user_id=${req.params.id}`]
  );
  res.redirect('/admin/users');
});

router.get('/audit', async (req, res) => {
  const { rows } = await db.query(
    `SELECT a.*, u.login
     FROM audit_log a JOIN users u ON u.user_id = a.user_id
     ORDER BY a.action_date DESC LIMIT 100`
  );
  res.render('admin/audit', { title: 'Аудит', logs: rows });
});

module.exports = router;
