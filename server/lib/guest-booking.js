const db = require('../db');

async function loadOwnedBooking(guestId, bookingId) {
  const { rows } = await db.query(
    `SELECT b.*,
            r.room_number, r.room_id,
            c.name AS category_name, c.category_id,
            pr.code AS promo_code, pr.discount_type, pr.discount_value,
            COALESCE((
              SELECT SUM(CASE WHEN p.type = 'возврат' THEN -p.amount ELSE p.amount END)
              FROM payments p WHERE p.booking_id = b.booking_id
            ), 0)::numeric AS paid
     FROM bookings b
     JOIN rooms r ON r.room_id = b.room_id
     JOIN room_categories c ON c.category_id = r.category_id
     LEFT JOIN promo_codes pr ON pr.promo_id = b.promo_id
     WHERE b.booking_id = $1 AND b.guest_id = $2`,
    [bookingId, guestId]
  );
  if (!rows[0]) return null;
  const booking = rows[0];
  booking.paid = Number(booking.paid || 0);
  booking.price = Number(booking.price || 0);
  booking.debt = Math.max(0, Math.round((booking.price - booking.paid) * 100) / 100);
  booking.can_edit =
    ['ожидает', 'подтверждена', 'заселён'].includes(booking.status);
  booking.can_review = true;
  return booking;
}

async function baseStayPrice(client, roomId, checkIn, checkOut) {
  const q = client || db;
  const { rows } = await q.query(
    `SELECT fn_calc_booking_price($1::int, $2::date, $3::date, NULL) AS price`,
    [roomId, checkIn, checkOut]
  );
  return Number(rows[0].price || 0);
}

async function servicesTotal(client, serviceIds) {
  const ids = [...new Set((serviceIds || []).map(Number).filter(Boolean))];
  if (!ids.length) return { sum: 0, rows: [] };
  const q = client || db;
  const { rows } = await q.query(
    `SELECT service_id, code, name, description, price
     FROM special_services
     WHERE is_active = TRUE AND service_id = ANY($1::int[])`,
    [ids]
  );
  const sum = rows.reduce((acc, row) => acc + Number(row.price || 0), 0);
  return { sum, rows };
}

module.exports = {
  loadOwnedBooking,
  baseStayPrice,
  servicesTotal
};
