const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db');
const { writeAudit, clientIp } = require('../lib/audit');
const { validateLogin, validateRegister } = require('../lib/validate');
const { ROLES } = require('../lib/roles');
const { blockNotice, sendBlocked, SUPPORT } = require('../middleware/auth');

const router = express.Router();

function saveRedirect(req, res, url) {
  req.session.save((err) => {
    if (err) console.error('session.save', err);
    res.redirect(url);
  });
}

async function unifiedLogin(req, res) {
  try {
    const err = validateLogin(req.body);
    if (err) {
      req.session.flash = { type: 'error', message: err };
      return saveRedirect(req, res, '/auth/login');
    }
    const login = String(req.body.login || '').trim();
    const password = String(req.body.password || '');

    const { rows: guests } = await db.query(
      `SELECT * FROM guests WHERE lower(login) = lower($1)`,
      [login]
    );
    const guest = guests[0];
    if (guest && !guest.is_active) {
      return sendBlocked(req, res, blockNotice(guest, 'guest'));
    }
    if (guest && (await bcrypt.compare(password, guest.password_hash))) {
      await db.query('UPDATE guests SET last_login_date = NOW() WHERE guest_id = $1', [guest.guest_id]);
      req.session.guest = {
        id: guest.guest_id,
        login: guest.login,
        name: `${guest.first_name} ${guest.last_name}`,
        role: ROLES.GUEST
      };
      delete req.session.user;
      req.session.flash = { type: 'success', message: 'Добро пожаловать' };
      return saveRedirect(req, res, '/cabinet');
    }

    const { rows: users } = await db.query(
      `SELECT u.*, r.name AS role_name
       FROM system_users u
       JOIN roles r ON r.role_id = u.role_id
       WHERE lower(u.login) = lower($1)`,
      [login]
    );
    const user = users[0];
    if (user && !user.is_active) {
      return sendBlocked(req, res, blockNotice(user, 'staff'));
    }
    if (user && user.role_name !== ROLES.GUEST && (await bcrypt.compare(password, user.password_hash))) {
      req.session.user = {
        id: user.user_id,
        login: user.login,
        name: `${user.first_name} ${user.last_name}`,
        role: user.role_name
      };
      delete req.session.guest;
      await writeAudit({
        userId: user.user_id,
        operationType: 'ВХОД',
        objectName: 'пользователи_системы',
        newValue: user.login,
        ip: clientIp(req)
      });
      req.session.flash = { type: 'success', message: 'Добро пожаловать' };
      return saveRedirect(req, res, '/panel');
    }

    req.session.flash = { type: 'error', message: 'Неверный логин или пароль' };
    return saveRedirect(req, res, '/auth/login');
  } catch (e) {
    console.error('login error', e);
    req.session.flash = { type: 'error', message: 'Ошибка входа: ' + e.message };
    return saveRedirect(req, res, '/auth/login');
  }
}

router.get('/login', (req, res) => {
  res.render('auth/login', { title: 'Вход' });
});

router.get('/blocked', (req, res) => {
  const notice = req.session.blockNotice;
  if (!notice) return res.redirect('/auth/login');
  delete req.session.blockNotice;
  res.render('auth/blocked', { title: 'Доступ закрыт', notice, support: SUPPORT });
});

router.post('/login', unifiedLogin);

router.get('/register', (req, res) => {
  res.render('auth/register', { title: 'Регистрация' });
});

router.post('/register', async (req, res) => {
  try {
    const err = validateRegister(req.body);
    if (err) {
      req.session.flash = { type: 'error', message: err };
      return saveRedirect(req, res, '/auth/register');
    }
    const login = String(req.body.login || '').trim();
    const email = String(req.body.email || '').trim() || null;
    const last_name = String(req.body.last_name || '').trim();
    const first_name = String(req.body.first_name || '').trim();
    const middle_name = String(req.body.middle_name || '').trim() || null;
    const password = String(req.body.password || '');
    const { preparePassport, preparePhone } = require('../lib/sensitive');
    const passportData = preparePassport(req.body.passport);
    if (passportData.error) {
      req.session.flash = { type: 'error', message: passportData.error };
      return saveRedirect(req, res, '/auth/register');
    }
    const phoneData = preparePhone(req.body.phone);
    if (phoneData.error) {
      req.session.flash = { type: 'error', message: phoneData.error };
      return saveRedirect(req, res, '/auth/register');
    }

    const { getSettings } = require('../lib/security');
    const { bcryptRounds, sessionHours } = await getSettings();
    const hash = await bcrypt.hash(password, bcryptRounds);
    if (req.session.cookie) {
      req.session.cookie.maxAge = sessionHours * 60 * 60 * 1000;
    }
    const passportMask = `${passportData.plain.slice(0, 2)}** ****${passportData.plain.slice(-2)}`;
    const { rows } = await db.query(
      `INSERT INTO guests
         (login, email, last_name, first_name, middle_name,
          passport, passport_hash, passport_enc, phone, phone_enc, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING guest_id, login, first_name, last_name`,
      [
        login,
        email,
        last_name,
        first_name,
        middle_name,
        passportMask,
        passportData.hash,
        passportData.encrypted,
        'скрыт',
        phoneData.encrypted,
        hash
      ]
    );
    const g = rows[0];
    req.session.guest = {
      id: g.guest_id,
      login: g.login,
      name: `${g.first_name} ${g.last_name}`,
      role: ROLES.GUEST
    };
    delete req.session.user;
    req.session.flash = { type: 'success', message: 'Аккаунт создан' };
    return saveRedirect(req, res, '/cabinet');
  } catch (e) {
    console.error('register error', e);
    let message = 'Не удалось зарегистрироваться';
    if (e.code === '23505') {
      message = 'Такой логин, email или паспорт уже заняты — выберите другие';
    } else if (e.message) {
      message += ': ' + e.message;
    }
    req.session.flash = { type: 'error', message };
    return saveRedirect(req, res, '/auth/register');
  }
});

router.get('/staff-login', (req, res) => res.redirect('/auth/login'));
router.get('/staff', (req, res) => res.redirect('/auth/login'));
router.get('/admin-login', (req, res) => res.redirect('/auth/login'));
router.post('/staff-login', unifiedLogin);
router.post('/admin-login', unifiedLogin);

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

module.exports = router;
