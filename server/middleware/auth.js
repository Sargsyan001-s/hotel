const db = require('../db');
const { canAccess, navForRole, ROLES } = require('../lib/roles');
const { SUPPORT, mailto } = require('../lib/support');

function blockNotice(row, kind) {
  const name = [row.first_name, row.last_name].filter(Boolean).join(' ');
  const blockedAt = db.moscowStamp(row.blocked_at);
  return {
    kind,
    name,
    login: row.login,
    reason: row.block_reason || 'Администратор системы закрыл доступ и не указал причину.',
    blockedAt,
    mailto: mailto({ login: row.login, name, reason: row.block_reason, blockedAt })
  };
}

function sendBlocked(req, res, notice) {
  req.session.blockNotice = notice;
  delete req.session.guest;
  delete req.session.user;
  req.session.save(() => res.redirect('/auth/blocked'));
}

async function requireGuest(req, res, next) {
  try {
    if (!req.session.guest) {
      req.session.flash = { type: 'error', message: 'Войдите в систему' };
      return req.session.save(() => res.redirect('/auth/login'));
    }
    const { rows } = await db.query(
      `SELECT guest_id, login, first_name, last_name, is_active, block_reason, blocked_at
       FROM guests WHERE guest_id = $1`,
      [req.session.guest.id]
    );
    if (!rows[0] || !rows[0].is_active) {
      return sendBlocked(req, res, blockNotice(rows[0] || req.session.guest, 'guest'));
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireStaff(req, res, next) {
  if (req.session.user) return next();
  if (req.session.guest) {
    req.session.flash = {
      type: 'error',
      message: 'Панель сотрудников недоступна для гостя. Войдите под ролью сотрудника.'
    };
    return req.session.save(() => res.redirect('/cabinet'));
  }
  req.session.flash = { type: 'error', message: 'Войдите под учётной записью сотрудника' };
  return res.redirect('/auth/login');
}

function requireSection(section) {
  return (req, res, next) => {
    if (!req.session.user) {
      if (req.session.guest) {
        req.session.flash = {
          type: 'error',
          message: 'Панель сотрудников недоступна для гостя. Войдите под ролью сотрудника.'
        };
        return req.session.save(() => res.redirect('/cabinet'));
      }
      req.session.flash = { type: 'error', message: 'Требуется вход' };
      return res.redirect('/auth/login');
    }
    if (!canAccess(req.session.user.role, section)) {
      req.session.flash = { type: 'error', message: 'Недостаточно прав для этого раздела' };
      return res.redirect('/panel');
    }
    res.locals.panelNav = navForRole(req.session.user.role);
    res.locals.section = section;
    return next();
  };
}

function requireApiStaff(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

function requireApiGuest(req, res, next) {
  if (!req.session.guest) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

module.exports = {
  requireGuest,
  requireStaff,
  requireSection,
  requireApiStaff,
  requireApiGuest,
  blockNotice,
  sendBlocked,
  SUPPORT,
  ROLES
};
