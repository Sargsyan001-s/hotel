const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db');
const { requireGuest } = require('../middleware/auth');
const { validateBookingInput } = require('../lib/validate');
const { loadOwnedBooking, baseStayPrice, servicesTotal } = require('../lib/guest-booking');
const { getSettings } = require('../lib/security');
const { withRoomPhoto } = require('../lib/room-media');

const { toIso } = require('../lib/dates');

function isoDate(value) {
  return toIso(value);
}

function stayQuery(checkIn, checkOut) {
  if (!checkIn || !checkOut || checkOut <= checkIn) return '';
  return `?check_in=${encodeURIComponent(checkIn)}&check_out=${encodeURIComponent(checkOut)}`;
}

function localIso(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function bookingIsPast(booking, todayIso) {
  const out = localIso(booking.check_out_date);
  if (out && out < todayIso) return true;
  return ['выселен', 'закрыта', 'отменена', 'гость_не_явился'].includes(booking.status);
}

const router = express.Router();

const PAY_MAP = {
  ONLINE: 'онлайн',
  CARD: 'карта',
  SBP: 'СБП',
  CASH: 'наличные',
  онлайн: 'онлайн',
  карта: 'карта',
  СБП: 'СБП',
  наличные: 'наличные'
};

router.get('/', async (req, res) => {
  try {
    const { rows: categories } = await db.query(
      `SELECT c.*,
              i.code AS image_code,
              (SELECT MIN(t.price_per_day) FROM tariffs t
               WHERE t.category_id = c.category_id AND t.is_active = TRUE
                 AND CURRENT_DATE BETWEEN t.start_date AND t.end_date) AS price
       FROM room_categories c
       LEFT JOIN site_images i ON i.image_id = c.image_id
       ORDER BY c.base_price, c.category_id`
    );
    res.render('pages/home', { title: 'Life on Earth', categories });
  } catch (err) {
    console.error(err);
    res.status(503).render('pages/home', { title: 'Life on Earth', categories: [], dbError: true });
  }
});

router.get('/booking', (req, res) => {
  if (req.session.guest) {
    return res.redirect('/rooms');
  }
  req.session.flash = { type: 'error', message: 'Войдите в систему' };
  return req.session.save(() => res.redirect('/auth/login'));
});

router.get('/rooms', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
    const rawIn = String(req.query.check_in || '').trim();
    const rawOut = String(req.query.check_out || '').trim();
    const checkIn = isoDate(rawIn);
    const checkOut = isoDate(rawOut);
    let filterError = '';
    if ((rawIn && !checkIn) || (rawOut && !checkOut)) {
      filterError = 'Дата указана некорректно';
    } else if ((checkIn && !checkOut) || (!checkIn && checkOut)) {
      filterError = 'Укажите и заезд, и выезд — или оставьте обе даты пустыми';
    } else if (checkIn && checkOut && checkOut <= checkIn) {
      filterError = 'Дата выезда должна быть позже заезда';
    }
    const useDates = Boolean(checkIn && checkOut && !filterError);
    const params = [];
    const where = [`v.status NOT IN ('заблокирован')`];

    if (q) {
      params.push(`%${q}%`);
      where.push(
        `(v.category_name ILIKE $${params.length}
          OR v.room_number::text ILIKE $${params.length}
          OR COALESCE(r.description, '') ILIKE $${params.length}
          OR COALESCE(c.description, '') ILIKE $${params.length})`
      );
    }
    if (categoryId) {
      params.push(categoryId);
      where.push(`c.category_id = $${params.length}`);
    }
    if (useDates) {
      params.push(checkIn, checkOut);
      where.push(
        `fn_is_room_available(v.room_id, $${params.length - 1}::date, $${params.length}::date, NULL)`
      );
    }

    const { rows } = await db.query(
      `SELECT v.*, r.description AS description, c.category_id, c.description AS category_desc
       FROM v_room_availability v
       JOIN rooms r ON r.room_id = v.room_id
       JOIN room_categories c ON c.category_id = r.category_id
       WHERE ${where.join(' AND ')}
       ORDER BY v.category_name, v.room_number`,
      params
    );
    const { rows: categories } = await db.query(
      `SELECT category_id, name FROM room_categories ORDER BY base_price, name`
    );
    res.render('pages/rooms', {
      title: 'Номера',
      rooms: rows.map(withRoomPhoto),
      categories,
      filterError,
      stayQuery: stayQuery(useDates ? checkIn : '', useDates ? checkOut : ''),
      filters: {
        q,
        category_id: categoryId || '',
        check_in: checkIn || rawIn,
        check_out: checkOut || rawOut
      }
    });
  } catch (err) {
    console.error(err);
    res.status(503).render('pages/rooms', {
      title: 'Номера',
      rooms: [],
      categories: [],
      filterError: '',
      stayQuery: '',
      filters: { q: '', category_id: '', check_in: '', check_out: '' },
      dbError: true
    });
  }
});

router.get('/rooms/:id', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT r.*, c.name AS category_name, c.description AS category_desc,
              i.code AS image_code,
              t.price_per_day
       FROM rooms r
       JOIN room_categories c ON c.category_id = r.category_id
       LEFT JOIN site_images i ON i.image_id = c.image_id
       LEFT JOIN LATERAL (
         SELECT price_per_day FROM tariffs
         WHERE category_id = c.category_id AND is_active = TRUE
           AND CURRENT_DATE BETWEEN start_date AND end_date
         ORDER BY tariff_id DESC LIMIT 1
       ) t ON TRUE
       WHERE r.room_id = $1`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).render('pages/error', { title: 'Не найдено', message: 'Номер не найден' });
    }
    const checkIn = isoDate(req.query.check_in);
    const checkOut = isoDate(req.query.check_out);
    rows[0] = withRoomPhoto(rows[0]);
    res.render('pages/room-detail', {
      title: rows[0].category_name,
      room: rows[0],
      stayQuery: stayQuery(checkIn, checkOut)
    });
  } catch (err) {
    console.error(err);
    res.status(500).render('pages/error', { title: 'Ошибка', message: 'Не удалось загрузить номер' });
  }
});

router.get('/cabinet', requireGuest, async (req, res) => {
  try {
    const guestId = req.session.guest.id;
    const q = String(req.query.q || '').trim();
    const month = String(req.query.month || '').trim();
    const dateFrom = isoDate(req.query.from);
    const dateTo = isoDate(req.query.to);
    const sort = String(req.query.sort || 'check_in_desc').trim();
    const todayIso = localIso();
    const params = [guestId];
    const where = ['b.guest_id = $1'];

    if (q) {
      params.push(`%${q}%`);
      where.push(`(
        b.booking_number ILIKE $${params.length}
        OR b.status ILIKE $${params.length}
        OR r.room_number::text ILIKE $${params.length}
        OR c.name ILIKE $${params.length}
        OR COALESCE(pr.code, '') ILIKE $${params.length}
      )`);
    }
    if (/^\d{4}-\d{2}$/.test(month)) {
      params.push(month);
      where.push(`to_char(b.check_in_date, 'YYYY-MM') = $${params.length}`);
    }
    if (dateFrom) {
      params.push(dateFrom);
      where.push(`b.check_in_date >= $${params.length}::date`);
    }
    if (dateTo) {
      params.push(dateTo);
      where.push(`b.check_in_date <= $${params.length}::date`);
    }

    const orderMap = {
      check_in_asc: 'b.check_in_date ASC, b.booking_id ASC',
      check_in_desc: 'b.check_in_date DESC, b.booking_id DESC',
      check_out_asc: 'b.check_out_date ASC, b.booking_id ASC',
      check_out_desc: 'b.check_out_date DESC, b.booking_id DESC',
      created_asc: 'b.created_at ASC, b.booking_id ASC',
      created_desc: 'b.created_at DESC, b.booking_id DESC'
    };
    const orderBy = orderMap[sort] || orderMap.check_in_desc;

    const { rows: monthRows } = await db.query(
      `SELECT DISTINCT to_char(check_in_date, 'YYYY-MM') AS month
       FROM bookings
       WHERE guest_id = $1
       ORDER BY month DESC`,
      [guestId]
    );

    const { rows: bookings } = await db.query(
      `SELECT b.*,
              r.room_number, c.name AS category_name,
              pr.code AS promo_code, pr.discount_type, pr.discount_value,
              COALESCE((
                SELECT SUM(CASE WHEN p.type = 'возврат' THEN -p.amount ELSE p.amount END)
                FROM payments p WHERE p.booking_id = b.booking_id
              ), 0)::numeric AS paid,
              COALESCE((
                SELECT COUNT(*)::int FROM payments p
                WHERE p.booking_id = b.booking_id AND COALESCE(p.type, '') <> 'возврат'
              ), 0) AS purchase_count
       FROM bookings b
       JOIN rooms r ON r.room_id = b.room_id
       JOIN room_categories c ON c.category_id = r.category_id
       LEFT JOIN promo_codes pr ON pr.promo_id = b.promo_id
       WHERE ${where.join(' AND ')}
       ORDER BY ${orderBy}`,
      params
    );
    const list = [];
    for (const b of bookings) {
      const price = Number(b.price || 0);
      const paid = Number(b.paid || 0);
      let discountPercent = null;
      let discountAmount = 0;
      let priceBefore = price;
      let priceAfter = price;

      if (b.promo_code) {
        try {
          const [{ rows: baseRows }, { rows: promoRows }] = await Promise.all([
            db.query(
              `SELECT fn_calc_booking_price($1::int, $2::date, $3::date, NULL) AS price`,
              [b.room_id, b.check_in_date, b.check_out_date]
            ),
            db.query(
              `SELECT fn_calc_booking_price($1::int, $2::date, $3::date, $4) AS price`,
              [b.room_id, b.check_in_date, b.check_out_date, b.promo_code]
            )
          ]);
          priceBefore = Number(baseRows[0].price || price);
          const calcAfter = Number(promoRows[0].price || price);
          const pct = Number(b.discount_value) || 0;

          // защита от битого тарифа в БД
          if (price > 0 && priceBefore > price * 4 && b.discount_type === 'процент' && pct > 0 && pct < 100) {
            priceBefore = Math.round((price / (1 - pct / 100)) * 100) / 100;
            priceAfter = price;
          } else {
            priceAfter = calcAfter;
          }
          discountAmount = Math.max(0, Math.round((priceBefore - priceAfter) * 100) / 100);
        } catch {
          priceBefore = price;
          priceAfter = price;
        }

        if (b.discount_type === 'процент') {
          discountPercent = Number(b.discount_value) || 0;
        } else if (priceBefore > 0 && discountAmount > 0) {
          discountPercent = Math.round((discountAmount / priceBefore) * 1000) / 10;
        }
      }

      list.push({
        ...b,
        price,
        priceBefore,
        priceAfter,
        paid,
        debt: Math.max(0, Math.round((price - paid) * 100) / 100),
        discountPercent,
        discountAmount,
        canRepeat: bookingIsPast(b, todayIso)
      });
    }

    const { rows: payments } = await db.query(
      `SELECT p.payment_id, p.amount, p.method, p.type, p.payment_date,
              b.booking_id, b.booking_number, b.created_at AS booking_at,
              pr.code AS promo_code, pr.discount_type, pr.discount_value
       FROM payments p
       JOIN bookings b ON b.booking_id = p.booking_id
       LEFT JOIN promo_codes pr ON pr.promo_id = b.promo_id
       WHERE b.guest_id = $1
         AND COALESCE(p.type, '') <> 'возврат'
       ORDER BY p.payment_date DESC`,
      [guestId]
    );

    const purchases = payments.map((p) => ({
      ...p,
      amount: Number(p.amount || 0),
      when: p.payment_date
    }));

    const discounts = list
      .filter((b) => b.promo_code && Number(b.discountAmount) > 0)
      .map((b) => ({
        when: b.created_at || b.check_in_date,
        booking_number: b.booking_number,
        promo_code: b.promo_code,
        percent: b.discountPercent,
        amount: b.discountAmount,
        before: b.priceBefore,
        after: b.priceAfter,
        type: b.discount_type
      }));

    const stats = {
      bookings: list.length,
      purchases: purchases.length,
      paidTotal: Math.round(purchases.reduce((s, p) => s + p.amount, 0) * 100) / 100,
      discountsUsed: discounts.length,
      avgDiscountPercent: discounts.length
        ? Math.round(
            (discounts.reduce((s, d) => s + Number(d.percent || 0), 0) / discounts.length) * 10
          ) / 10
        : 0
    };

    const fmtDay = (d) => {
      if (!d) return '';
      const dt = d instanceof Date ? d : new Date(d);
      if (Number.isNaN(dt.getTime())) return String(d).slice(0, 10);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const day = String(dt.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };
    const fmtLabel = (iso) => {
      const [y, m, d] = String(iso).split('-');
      return d && m ? `${d}.${m}` : iso;
    };

    const byDay = new Map();
    [...purchases].reverse().forEach((p) => {
      const key = fmtDay(p.payment_date || p.when);
      if (!key) return;
      const row = byDay.get(key) || { amount: 0, count: 0 };
      row.amount += Number(p.amount || 0);
      row.count += 1;
      byDay.set(key, row);
    });
    const purchaseLabels = [...byDay.keys()];
    const purchaseAmounts = purchaseLabels.map((k) => Math.round(byDay.get(k).amount * 100) / 100);
    const purchaseCounts = purchaseLabels.map((k) => byDay.get(k).count);

    const discChrono = [...discounts].reverse();
    const chartData = {
      purchases: {
        labels: purchaseLabels.map(fmtLabel),
        amounts: purchaseAmounts,
        counts: purchaseCounts
      },
      discounts: {
        labels: discChrono.map((d) => fmtLabel(fmtDay(d.when))),
        percents: discChrono.map((d) => Number(d.percent || 0)),
        amounts: discChrono.map((d) => Number(d.amount || 0)),
        befores: discChrono.map((d) => Number(d.before || 0)),
        afters: discChrono.map((d) => Number(d.after || 0)),
        codes: discChrono.map((d) => d.promo_code || '')
      }
    };

    res.render('pages/cabinet', {
      title: 'Личный кабинет',
      bookings: list,
      stats,
      purchases,
      discounts,
      chartData,
      searchQ: q,
      filters: {
        q,
        month: /^\d{4}-\d{2}$/.test(month) ? month : '',
        from: dateFrom,
        to: dateTo,
        sort: orderMap[sort] ? sort : 'check_in_desc'
      },
      monthOptions: monthRows.map((r) => r.month),
      todayIso
    });
  } catch (err) {
    console.error(err);
    res.render('pages/cabinet', {
      title: 'Личный кабинет',
      bookings: [],
      searchQ: '',
      filters: { q: '', month: '', from: '', to: '', sort: 'check_in_desc' },
      monthOptions: [],
      todayIso: localIso(),
      stats: { bookings: 0, purchases: 0, paidTotal: 0, discountsUsed: 0, avgDiscountPercent: 0 },
      purchases: [],
      discounts: [],
      chartData: { purchases: { labels: [], amounts: [], counts: [] }, discounts: { labels: [], percents: [], codes: [] } }
    });
  }
});

router.post('/cabinet/password', requireGuest, async (req, res) => {
  try {
    const current = String(req.body.current_password || '');
    const next = String(req.body.new_password || '');
    const confirm = String(req.body.confirm_password || '');
    if (!current || !next || !confirm) {
      throw new Error('Заполните текущий пароль, новый пароль и подтверждение');
    }
    if (next.length < 6) throw new Error('Новый пароль не короче 6 символов');
    if (next !== confirm) throw new Error('Новый пароль и подтверждение не совпадают');
    if (next === current) throw new Error('Новый пароль должен отличаться от текущего');

    const { rows } = await db.query(
      `SELECT password_hash FROM guests WHERE guest_id = $1`,
      [req.session.guest.id]
    );
    if (!rows[0]) throw new Error('Аккаунт не найден');
    const matches = await bcrypt.compare(current, rows[0].password_hash);
    if (!matches) throw new Error('Текущий пароль указан неверно');

    const { bcryptRounds } = await getSettings();
    const hash = await bcrypt.hash(next, bcryptRounds);
    await db.query(
      `UPDATE guests SET password_hash = $1 WHERE guest_id = $2`,
      [hash, req.session.guest.id]
    );
    req.session.flash = {
      type: 'success',
      message: 'Пароль изменён. При следующем входе используйте новый'
    };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message || 'Не удалось сменить пароль' };
  }
  res.redirect('/cabinet#password');
});

router.get('/cabinet/bookings/:id', requireGuest, async (req, res) => {
  try {
    const booking = await loadOwnedBooking(req.session.guest.id, req.params.id);
    if (!booking) {
      return res.status(404).render('pages/error', { title: 'Не найдено', message: 'Бронь не найдена' });
    }

    const base = await baseStayPrice(null, booking.room_id, booking.check_in_date, booking.check_out_date);

    const { ensureAmenityCatalog } = require('../lib/amenities');
    await ensureAmenityCatalog(db);

    const [{ rows: residents }, { rows: services }, { rows: payments }, { rows: catalog }] =
      await Promise.all([
        db.query(
          `SELECT * FROM booking_residents WHERE booking_id = $1 ORDER BY is_primary DESC, resident_id DESC`,
          [booking.booking_id]
        ),
        db.query(
          `SELECT s.service_id, s.code, s.name, s.description, s.price
           FROM booking_services bs
           JOIN special_services s ON s.service_id = bs.service_id
           WHERE bs.booking_id = $1
           ORDER BY s.price DESC, s.name`,
          [booking.booking_id]
        ).catch(() => ({ rows: [] })),
        db.query(
          `SELECT * FROM payments WHERE booking_id = $1 ORDER BY payment_date DESC`,
          [booking.booking_id]
        ),
        db.query(
          `SELECT s.service_id, s.code, s.name, s.description, s.price
           FROM special_services s
           WHERE s.is_active = TRUE
             AND s.price > 0
             AND NOT EXISTS (
               SELECT 1 FROM booking_services bs
               WHERE bs.booking_id = $1 AND bs.service_id = s.service_id
             )
           ORDER BY s.price, s.name`,
          [booking.booking_id]
        ).catch(() => ({ rows: [] }))
      ]);

    const servicesSum = services.reduce((acc, row) => acc + Number(row.price || 0), 0);
    const welcomeServices = services.filter((s) => Number(s.price) <= 0);
    const paidServices = services.filter((s) => Number(s.price) > 0);
    const stayPart = Math.max(0, Number(booking.price) - servicesSum);
    const discountAmount = Math.max(0, Math.round((base - stayPart) * 100) / 100);
    const { cancelFeePercent, cancelFeeLabel, RULES_TEXT } = require('../lib/cancel-policy');
    const feePercent = cancelFeePercent(booking.check_in_date);
    const feeAmount = Math.round((Number(booking.paid || 0) * feePercent) / 100 * 100) / 100;

    res.render('pages/cabinet-booking', {
      title: `Бронь ${booking.booking_number}`,
      booking,
      residents,
      services,
      welcomeServices,
      paidServices,
      catalog,
      payments,
      cancelPolicy: {
        label: cancelFeeLabel(booking.check_in_date),
        percent: feePercent,
        amount: feeAmount,
        rules: RULES_TEXT
      },
      budget: {
        base,
        discountAmount,
        stayPart,
        servicesSum,
        total: Number(booking.price),
        paid: booking.paid,
        debt: booking.debt
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).render('pages/error', { title: 'Ошибка', message: 'Не удалось открыть бронь' });
  }
});

router.post('/cabinet/bookings/:id/cancel', requireGuest, async (req, res) => {
  const back = `/cabinet/bookings/${req.params.id}`;
  try {
    const booking = await loadOwnedBooking(req.session.guest.id, req.params.id);
    if (!booking) throw new Error('Бронь не найдена');
    if (!['ожидает', 'подтверждена'].includes(booking.status)) {
      throw new Error('Эту бронь уже нельзя отменить самостоятельно');
    }
    const paid = Math.round(Number(booking.paid || 0) * 100) / 100;
    await db.query('CALL sp_cancel_booking($1, NULL)', [booking.booking_id]);
    const feeNote = paid > 0
      ? ` Предоплата ${paid.toLocaleString('ru-RU')} ₽ не возвращается.`
      : ' Предоплата при отмене не возвращается.';
    req.session.flash = {
      type: 'success',
      message: `Бронь ${booking.booking_number} отменена.${feeNote}`
    };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message || 'Не удалось отменить бронь' };
  }
  res.redirect(back);
});

router.post('/cabinet/bookings/:id/residents', requireGuest, async (req, res) => {
  const booking = await loadOwnedBooking(req.session.guest.id, req.params.id);
  if (!booking || !booking.can_edit) {
    req.session.flash = { type: 'error', message: 'Нельзя добавить жильца к этой брони' };
    return res.redirect('/cabinet');
  }
  try {
    const lastName = String(req.body.last_name || '').trim();
    const firstName = String(req.body.first_name || '').trim();
    const passport = String(req.body.passport || '').trim();
    if (!lastName || !firstName || !passport) throw new Error('Заполните ФИО и паспорт');
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS n FROM booking_residents WHERE booking_id = $1`,
      [booking.booking_id]
    );
    if (countRows[0].n >= 4) throw new Error('В номере максимум 4 проживающих');
    await db.query(
      `INSERT INTO booking_residents
         (booking_id, last_name, first_name, middle_name, passport, phone, is_primary)
       VALUES ($1,$2,$3,$4,$5,$6,FALSE)`,
      [
        booking.booking_id,
        lastName,
        firstName,
        String(req.body.middle_name || '').trim() || null,
        passport,
        String(req.body.phone || '').trim() || null
      ]
    );
    await db.query(
      `UPDATE bookings SET guest_count = (
         SELECT COUNT(*) FROM booking_residents WHERE booking_id = $1
       ) WHERE booking_id = $1`,
      [booking.booking_id]
    );
    req.session.flash = {
      type: 'success',
      message: 'Жилец добавлен. Доплата за человека — на месте у ресепшена.'
    };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message };
  }
  res.redirect(`/cabinet/bookings/${booking.booking_id}`);
});

router.post('/cabinet/bookings/:id/residents/:residentId/delete', requireGuest, async (req, res) => {
  const booking = await loadOwnedBooking(req.session.guest.id, req.params.id);
  if (!booking || !booking.can_edit) {
    req.session.flash = { type: 'error', message: 'Нельзя изменить эту бронь' };
    return res.redirect('/cabinet');
  }
  try {
    const { rows } = await db.query(
      `DELETE FROM booking_residents
       WHERE resident_id = $1 AND booking_id = $2 AND is_primary = FALSE
       RETURNING resident_id`,
      [req.params.residentId, booking.booking_id]
    );
    if (!rows[0]) throw new Error('Основного гостя удалить нельзя');
    await db.query(
      `UPDATE bookings SET guest_count = (
         SELECT COUNT(*) FROM booking_residents WHERE booking_id = $1
       ) WHERE booking_id = $1`,
      [booking.booking_id]
    );
    req.session.flash = { type: 'success', message: 'Жилец удалён' };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message };
  }
  res.redirect(`/cabinet/bookings/${booking.booking_id}`);
});

router.post('/cabinet/bookings/:id/services', requireGuest, async (req, res) => {
  const booking = await loadOwnedBooking(req.session.guest.id, req.params.id);
  if (!booking || !booking.can_edit) {
    req.session.flash = { type: 'error', message: 'Нельзя добавить услуги к этой брони' };
    return res.redirect('/cabinet');
  }
  const client = await db.pool.connect();
  try {
    const serviceIds = [].concat(req.body.services || []).map(Number).filter(Boolean);
    if (!serviceIds.length) throw new Error('Выберите хотя бы одну услугу');
    const { sum, rows } = await servicesTotal(client, serviceIds);
    const paidOnly = rows.filter((r) => Number(r.price) > 0);
    if (!paidOnly.length) throw new Error('Можно заказать только платные доп. услуги');
    const paidSum = paidOnly.reduce((acc, row) => acc + Number(row.price || 0), 0);
    await client.query('BEGIN'); // услуги + увеличение цены брони
    for (const row of paidOnly) {
      await client.query(
        `INSERT INTO booking_services (booking_id, service_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [booking.booking_id, row.service_id]
      );
    }
    await client.query(`UPDATE bookings SET price = price + $1 WHERE booking_id = $2`, [
      paidSum,
      booking.booking_id
    ]);
    await client.query('COMMIT'); // успех
    req.session.flash = {
      type: 'success',
      message: `Услуги добавлены на ${paidSum.toLocaleString('ru-RU')} ₽ · оплата на месте у ресепшена`
    };
  } catch (e) {
    await client.query('ROLLBACK'); // откат услуг и цены
    req.session.flash = { type: 'error', message: e.message };
  } finally {
    client.release();
  }
  res.redirect(`/cabinet/bookings/${booking.booking_id}`);
});

const SAMPLE_REVIEWS = [
  {
    review_id: 'sample-1',
    first_name: 'Анна',
    last_name: 'Волкова',
    rating: 5,
    comment: 'Тихий двор, мягкий свет в номере и завтрак, к которому хочется вернуться. Делюкс оправдал ожидания полностью.',
    likes: 12,
    liked: false,
    sample: true,
    created_at: '2026-10-18'
  },
  {
    review_id: 'sample-2',
    first_name: 'Дмитрий',
    last_name: 'Орлов',
    rating: 5,
    comment: 'Ресепшен встретил без спешки, номер был готов раньше. Вид из окна и спокойный этаж — то, что искали для короткого отпуска.',
    likes: 9,
    liked: false,
    sample: true,
    created_at: '2026-10-12'
  },
  {
    review_id: 'sample-3',
    first_name: 'Елена',
    last_name: 'Крылова',
    rating: 4,
    comment: 'Семейный номер просторный, детям удобно. Всё чисто, персонал внимательный. Чуть громковат коридор утром, но это мелочь.',
    likes: 7,
    liked: false,
    sample: true,
    created_at: '2026-10-05'
  },
  {
    review_id: 'sample-4',
    first_name: 'Игорь',
    last_name: 'Савельев',
    rating: 5,
    comment: 'Люкс с видом на сад — лучшее решение за поездку. Постель идеальная, ванная просторная, уборка незаметная и аккуратная.',
    likes: 15,
    liked: false,
    sample: true,
    created_at: '2026-09-28'
  },
  {
    review_id: 'sample-5',
    first_name: 'Марина',
    last_name: 'Белова',
    rating: 5,
    comment: 'Бронировала онлайн за пять минут. В кабинете всё понятно: даты, оплата, услуги. В отеле атмосфера тёплая, без лишнего шума.',
    likes: 11,
    liked: false,
    sample: true,
    created_at: '2026-09-20'
  },
  {
    review_id: 'sample-6',
    first_name: 'Никита',
    last_name: 'Громов',
    rating: 4,
    comment: 'Стандарт аккуратный и уютный. Цена честная, завтрак вкусный. Обязательно вернёмся в более просторный номер на выходные.',
    likes: 6,
    liked: false,
    sample: true,
    created_at: '2026-09-14'
  }
];

async function loadShowcaseLikes(guestId) {
  const { rows } = await db.query(
    `SELECT review_key,
            COUNT(*)::int AS likes,
            BOOL_OR(guest_id = $1) AS liked
     FROM showcase_review_likes
     GROUP BY review_key`,
    [guestId]
  );
  const map = new Map();
  for (const row of rows) {
    map.set(row.review_key, { likes: row.likes, liked: row.liked });
  }
  return map;
}

router.get('/reviews', requireGuest, async (req, res) => {
  const guestId = req.session.guest.id;
  let reviews = [];
  try {
    const listed = await db.query(
      `SELECT rv.*, g.last_name, g.first_name,
              COALESCE((
                SELECT COUNT(*)::int FROM review_likes rl WHERE rl.review_id = rv.review_id
              ), 0) AS likes,
              EXISTS (
                SELECT 1 FROM review_likes rl
                WHERE rl.review_id = rv.review_id AND rl.guest_id = $1
              ) AS liked
       FROM reviews rv
       JOIN guests g ON g.guest_id = rv.guest_id
       ORDER BY rv.created_at DESC`,
      [guestId]
    );
    reviews = listed.rows.map((r) => ({ ...r, sample: false }));
  } catch (err) {
    console.error('reviews list', err);
    try {
      const listed = await db.query(
        `SELECT rv.*, g.last_name, g.first_name, 0 AS likes, FALSE AS liked
         FROM reviews rv
         JOIN guests g ON g.guest_id = rv.guest_id
         ORDER BY rv.created_at DESC`
      );
      reviews = listed.rows.map((r) => ({ ...r, sample: false }));
    } catch (e2) {
      console.error('reviews fallback', e2);
    }
  }

  let samples = SAMPLE_REVIEWS.map((r) => ({ ...r }));
  try {
    const showcase = await loadShowcaseLikes(guestId);
    samples = samples.map((r) => {
      const extra = showcase.get(String(r.review_id));
      const base = Number(r.likes || 0);
      return {
        ...r,
        likes: base + (extra ? extra.likes : 0),
        liked: Boolean(extra && extra.liked)
      };
    });
  } catch (err) {
    console.error('showcase likes', err);
  }

  const myReviews = reviews.filter((r) => Number(r.guest_id) === Number(guestId));

  return res.render('pages/reviews', {
    title: 'Отзывы',
    reviews: [...reviews, ...samples],
    myReviews: myReviews || [],
    guestId
  });
});

router.post('/reviews/:id/like', requireGuest, async (req, res) => {
  try {
    const id = String(req.params.id || '');
    const guestId = req.session.guest.id;

    if (id.startsWith('sample-')) {
      const base = SAMPLE_REVIEWS.find((r) => String(r.review_id) === id);
      if (!base) return res.status(404).json({ error: 'Отзыв не найден' });

      const existing = await db.query(
        `SELECT 1 FROM showcase_review_likes WHERE review_key = $1 AND guest_id = $2`,
        [id, guestId]
      );
      if (existing.rows[0]) {
        await db.query(
          `DELETE FROM showcase_review_likes WHERE review_key = $1 AND guest_id = $2`,
          [id, guestId]
        );
      } else {
        await db.query(
          `INSERT INTO showcase_review_likes (review_key, guest_id) VALUES ($1, $2)`,
          [id, guestId]
        );
      }
      const { rows: countRows } = await db.query(
        `SELECT COUNT(*)::int AS likes FROM showcase_review_likes WHERE review_key = $1`,
        [id]
      );
      const likes = Number(base.likes || 0) + Number(countRows[0].likes || 0);
      if (req.headers.accept && req.headers.accept.includes('application/json')) {
        return res.json({ liked: !existing.rows[0], likes });
      }
      return res.redirect('/reviews');
    }

    const { rows } = await db.query(
      `SELECT guest_id FROM reviews WHERE review_id = $1`,
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Отзыв не найден' });
    if (Number(rows[0].guest_id) === Number(guestId)) {
      return res.status(400).json({ error: 'Свой отзыв лайкать нельзя' });
    }

    const existing = await db.query(
      `SELECT 1 FROM review_likes WHERE review_id = $1 AND guest_id = $2`,
      [id, guestId]
    );
    if (existing.rows[0]) {
      await db.query(
        `DELETE FROM review_likes WHERE review_id = $1 AND guest_id = $2`,
        [id, guestId]
      );
    } else {
      await db.query(
        `INSERT INTO review_likes (review_id, guest_id) VALUES ($1, $2)`,
        [id, guestId]
      );
    }
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS likes FROM review_likes WHERE review_id = $1`,
      [id]
    );
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.json({ liked: !existing.rows[0], likes: countRows[0].likes });
    }
    res.redirect('/reviews');
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.post('/reviews', requireGuest, async (req, res) => {
  try {
    const rating = Number(req.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new Error('Оценка от 1 до 5');
    }
    const comment = String(req.body.comment || '').trim();
    if (!comment) throw new Error('Напишите пару слов о пребывании');
    await db.query(
      `INSERT INTO reviews (booking_id, guest_id, rating, comment)
       VALUES (NULL, $1, $2, $3)`,
      [req.session.guest.id, rating, comment]
    );
    req.session.flash = { type: 'success', message: 'Отзыв сохранён' };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message };
  }
  res.redirect('/reviews');
});

router.post('/cabinet/bookings/:id/reviews', requireGuest, async (req, res) => {
  const booking = await loadOwnedBooking(req.session.guest.id, req.params.id);
  if (!booking) {
    req.session.flash = { type: 'error', message: 'Бронь не найдена' };
    return res.redirect('/reviews');
  }
  try {
    const rating = Number(req.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new Error('Оценка от 1 до 5');
    }
    const { rows: existing } = await db.query(
      `SELECT review_id FROM reviews WHERE booking_id = $1 AND guest_id = $2`,
      [booking.booking_id, req.session.guest.id]
    );
    if (existing[0]) throw new Error('Отзыв по этой брони уже есть');
    await db.query(
      `INSERT INTO reviews (booking_id, guest_id, rating, comment)
       VALUES ($1, $2, $3, $4)`,
      [booking.booking_id, req.session.guest.id, rating, String(req.body.comment || '').trim() || null]
    );
    req.session.flash = { type: 'success', message: 'Отзыв сохранён' };
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message };
  }
  res.redirect(`/cabinet/bookings/${booking.booking_id}`);
});

router.post('/cabinet/reviews/:id/delete', requireGuest, async (req, res) => {
  try {
    const { rows } = await db.query(
      `DELETE FROM reviews WHERE review_id = $1 AND guest_id = $2 RETURNING booking_id`,
      [req.params.id, req.session.guest.id]
    );
    if (!rows[0]) throw new Error('Отзыв не найден');
    req.session.flash = { type: 'success', message: 'Отзыв удалён' };
    if (req.body.return_to === 'reviews' || !rows[0].booking_id) {
      return res.redirect('/reviews');
    }
    return res.redirect(`/cabinet/bookings/${rows[0].booking_id}`);
  } catch (e) {
    req.session.flash = { type: 'error', message: e.message };
    return res.redirect('/cabinet');
  }
});

router.get('/book/:roomId', requireGuest, async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT * FROM v_room_availability WHERE room_id = $1`,
      [req.params.roomId]
    );
    const room = rows[0];
    if (!room) return res.redirect('/rooms');
    if (['заблокирован', 'на_ремонте'].includes(room.status)) {
      req.session.flash = { type: 'error', message: 'Номер временно недоступен' };
      return res.redirect('/rooms');
    }
    const { revealPassport, revealPhone } = require('../lib/sensitive');
    const { rows: guestRows } = await db.query(
      `SELECT last_name, first_name, middle_name, passport, passport_enc, phone, phone_enc
       FROM guests WHERE guest_id = $1`,
      [req.session.guest.id]
    );
    if (guestRows[0]) {
      guestRows[0].passport = revealPassport(guestRows[0].passport_enc || guestRows[0].passport);
      guestRows[0].phone = revealPhone(guestRows[0].phone_enc || guestRows[0].phone);
    }
    const checkIn = isoDate(req.query.check_in);
    const checkOut = isoDate(req.query.check_out);
    const { guestUsedPromo } = require('../lib/promo');
    const { previewForCategory, ensureAmenityCatalog } = require('../lib/amenities');
    await ensureAmenityCatalog(db);
    const earthUsed = await guestUsedPromo(req.session.guest.id, 'EARTH30');
    const tariffAmenities = previewForCategory(room.category_name);
    const { rows: paidExtras } = await db.query(
      `SELECT service_id, code, name, description, price
       FROM special_services
       WHERE is_active = TRUE AND price > 0
       ORDER BY price, name`
    );
    res.render('pages/book', {
      title: 'Бронирование',
      room: {
        ...room,
        category_name: room.category_name,
        price_per_day: room.current_tariff || room.base_price
      },
      guestProfile: guestRows[0] || {},
      tariffAmenities,
      paidExtras,
      promoLocked: earthUsed,
      dates: {
        check_in: checkOut > checkIn ? checkIn : '',
        check_out: checkOut > checkIn ? checkOut : ''
      }
    });
  } catch (err) {
    console.error(err);
    res.redirect('/rooms');
  }
});

router.post('/book/:roomId', requireGuest, async (req, res) => {
  const client = await db.pool.connect();
  try {
    const body = {
      check_in: req.body.check_in_date || req.body.check_in,
      check_out: req.body.check_out_date || req.body.check_out,
      guest_count: req.body.guest_count,
      room_id: req.params.roomId,
      promo: req.body.promo_code,
      payment_method: req.body.payment_method
    };
    const err = validateBookingInput(body);
    if (err) throw new Error(err);
    if (!req.body.accept_rules) {
      throw new Error('Нужно согласие с правилами проживания');
    }
    if (!req.body.accept_cancel_policy) {
      throw new Error('Нужно согласие: предоплата при отмене не возвращается');
    }
    const { assertPromoForGuest, normalizePromo } = require('../lib/promo');
    body.promo = normalizePromo(body.promo) || null;
    if (body.promo) {
      await assertPromoForGuest(req.session.guest.id, body.promo, client);
    }

    const residents = Object.values(req.body.residents || {}).filter(
      (r) => r && r.last_name && r.first_name && r.passport
    );
    if (!residents.length) throw new Error('Укажите данные проживающих');

    const method = PAY_MAP[body.payment_method] || 'онлайн';
    const prepayRate = method === 'онлайн' ? 0.3 : 0.7;
    const serviceIds = [].concat(req.body.services || []).map(Number).filter(Boolean);

    await client.query('BEGIN'); // бронь гостя: цена, fn_create_booking, жильцы, услуги
    const { ensureAmenityCatalog } = require('../lib/amenities');
    await ensureAmenityCatalog(client);

    const priceRes = await client.query(
      `SELECT fn_calc_booking_price($1::int, $2::date, $3::date, $4) AS price`,
      [req.params.roomId, body.check_in, body.check_out, body.promo || null]
    );
    const stayPrice = Number(priceRes.rows[0].price);
    const { sum: extras, rows: serviceRows } = await servicesTotal(client, serviceIds);
    const paidExtrasRows = serviceRows.filter((r) => Number(r.price) > 0);
    const extrasSum = paidExtrasRows.reduce((acc, row) => acc + Number(row.price || 0), 0);
    // Предоплата только за проживание; доп. услуги — к оплате при заселении
    const prepay = Math.round(stayPrice * prepayRate * 100) / 100;

    const { rows: online } = await client.query(
      `SELECT user_id FROM system_users WHERE login = 'online' LIMIT 1`
    );

    const { rows: created } = await client.query(
      `SELECT * FROM fn_create_booking($1,$2,$3::date,$4::date,$5,$6,$7,$8,$9)`,
      [
        req.session.guest.id,
        req.params.roomId,
        body.check_in,
        body.check_out,
        Math.max(Number(body.guest_count) || residents.length, residents.length),
        online[0]?.user_id || null,
        body.promo || null,
        prepay,
        method
      ]
    );

    const bookingId = created[0].out_booking_id;
    const bookingNumber = created[0].out_booking_number;

    if (extrasSum > 0) {
      await client.query(`UPDATE bookings SET price = price + $1 WHERE booking_id = $2`, [
        extrasSum,
        bookingId
      ]);
      for (const row of paidExtrasRows) {
        await client.query(
          `INSERT INTO booking_services (booking_id, service_id) VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [bookingId, row.service_id]
        );
      }
    }

    const primary = residents[0];
    await client.query(
      `UPDATE guests
       SET last_name = $1, first_name = $2, middle_name = $3,
           passport = $4, phone = COALESCE($5, phone)
       WHERE guest_id = $6`,
      [
        primary.last_name,
        primary.first_name,
        primary.middle_name || null,
        primary.passport,
        primary.phone || null,
        req.session.guest.id
      ]
    );

    for (let i = 0; i < residents.length; i += 1) {
      const r = residents[i];
      await client.query(
        `INSERT INTO booking_residents
           (booking_id, last_name, first_name, middle_name, passport, phone, is_primary)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          bookingId,
          r.last_name.trim(),
          r.first_name.trim(),
          r.middle_name || null,
          r.passport.trim(),
          r.phone || null,
          i === 0
        ]
      );
    }

    const { RULES_TEXT } = require('../lib/cancel-policy');
    await client.query(
      `INSERT INTO consents (rules_text, booking_id, guest_id) VALUES ($1, $2, $3)`,
      [RULES_TEXT, bookingId, req.session.guest.id]
    );

    await client.query('COMMIT'); // успех — бронь и платеж зафиксированы
    req.session.flash = {
      type: 'success',
      message: extrasSum > 0
        ? `Бронь ${bookingNumber} подтверждена · предоплата ${Math.round(prepayRate * 100)}% за проживание (${method}). Доп. услуги ${extrasSum.toLocaleString('ru-RU')} ₽ — оплата при заселении.`
        : `Бронь ${bookingNumber} подтверждена · предоплата ${Math.round(prepayRate * 100)}% (${method}). Welcome-набор — автоматически при заезде.`
    };
    res.redirect(`/cabinet/bookings/${bookingId}`);
  } catch (e) {
    await client.query('ROLLBACK'); // ошибка — откат брони/платежа/жильцов
    console.error(e);
    req.session.flash = { type: 'error', message: e.message || 'Ошибка бронирования' };
    res.redirect(`/book/${req.params.roomId}`);
  } finally {
    client.release();
  }
});

module.exports = router;
