const db = require('../db');

const BOOKING_CHILDREN = ['payments', 'stays', 'booking_residents', 'consents', 'reviews'];

function withoutSecrets(row) {
  const copy = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === 'login' || key === 'password' || key === 'password_hash') continue;
    copy[key] = value instanceof Date ? value.toISOString() : value;
  }
  return copy;
}

async function saveArchive(client, table, id, row, userId, reason) {
  await client.query(
    `INSERT INTO archived_records (source_table, source_id, reason, payload, archived_by)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [table, id, reason, JSON.stringify(withoutSecrets(row)), userId]
  );
}

async function previewArchive() {
  const [bookings, audit, maintenance, guests] = await Promise.all([
    db.query(
      `SELECT COUNT(*)::int AS n FROM bookings
       WHERE status IN ('закрыта', 'отменена', 'гость_не_явился')
         AND check_out_date < CURRENT_DATE - INTERVAL '1 year'`
    ),
    db.query(
      `SELECT COUNT(*)::int AS n FROM audit_log
       WHERE action_date < NOW() - INTERVAL '1 year'`
    ),
    db.query(
      `SELECT COUNT(*)::int AS n FROM maintenance_logs
       WHERE status IN ('выполнена', 'отменена')
         AND entry_date < NOW() - INTERVAL '1 year'`
    ),
    db.query(
      `SELECT COUNT(*)::int AS n FROM guests g
       WHERE NOT EXISTS (SELECT 1 FROM bookings b WHERE b.guest_id = g.guest_id)
         AND (
           (g.last_login_date IS NULL AND g.registration_date < CURRENT_DATE - INTERVAL '1 year')
           OR g.last_login_date < NOW() - INTERVAL '1 year'
         )`
    )
  ]);
  return {
    bookings: bookings.rows[0].n,
    audit: audit.rows[0].n,
    maintenance: maintenance.rows[0].n,
    guests: guests.rows[0].n
  };
}

async function archiveOldRecords(userId) {
  const client = await db.pool.connect();
  const counts = { bookings: 0, related: 0, audit: 0, maintenance: 0, guests: 0 };
  try {
    await client.query('BEGIN');

    const { rows: bookings } = await client.query(
      `SELECT * FROM bookings
       WHERE status IN ('закрыта', 'отменена', 'гость_не_явился')
         AND check_out_date < CURRENT_DATE - INTERVAL '1 year'
       FOR UPDATE`
    );

    for (const booking of bookings) {
      for (const table of BOOKING_CHILDREN) {
        const { rows } = await client.query(`SELECT * FROM ${table} WHERE booking_id = $1`, [booking.booking_id]);
        for (const row of rows) {
          const id = row.payment_id || row.stay_id || row.resident_id || row.consent_id || row.review_id;
          await saveArchive(client, table, id, row, userId, 'Связано с бронью старше 1 года');
          counts.related += 1;
        }
        await client.query(`DELETE FROM ${table} WHERE booking_id = $1`, [booking.booking_id]);
      }
      await saveArchive(client, 'bookings', booking.booking_id, booking, userId, 'Закрытая бронь старше 1 года');
      await client.query('DELETE FROM bookings WHERE booking_id = $1', [booking.booking_id]);
      counts.bookings += 1;
    }

    const { rows: auditRows } = await client.query(
      `SELECT * FROM audit_log WHERE action_date < NOW() - INTERVAL '1 year' FOR UPDATE`
    );
    for (const row of auditRows) {
      await saveArchive(client, 'audit_log', row.audit_id, row, userId, 'Журнал старше 1 года');
      counts.audit += 1;
    }
    if (auditRows.length) {
      await client.query(`DELETE FROM audit_log WHERE action_date < NOW() - INTERVAL '1 year'`);
    }

    const { rows: logs } = await client.query(
      `SELECT * FROM maintenance_logs
       WHERE status IN ('выполнена', 'отменена')
         AND entry_date < NOW() - INTERVAL '1 year'
       FOR UPDATE`
    );
    for (const row of logs) {
      await saveArchive(client, 'maintenance_logs', row.log_id, row, userId, 'Обслуживание старше 1 года');
      counts.maintenance += 1;
    }
    if (logs.length) {
      await client.query(
        `DELETE FROM maintenance_logs
         WHERE status IN ('выполнена', 'отменена')
           AND entry_date < NOW() - INTERVAL '1 year'`
      );
    }

    const { rows: guests } = await client.query(
      `SELECT * FROM guests g
       WHERE NOT EXISTS (SELECT 1 FROM bookings b WHERE b.guest_id = g.guest_id)
         AND (
           (g.last_login_date IS NULL AND g.registration_date < CURRENT_DATE - INTERVAL '1 year')
           OR g.last_login_date < NOW() - INTERVAL '1 year'
         )
       FOR UPDATE`
    );
    for (const guest of guests) {
      await saveArchive(
        client,
        'guests',
        guest.guest_id,
        guest,
        userId,
        'Год без входа и без броней. Логин и пароль в архив не записаны'
      );
      await client.query(
        `UPDATE guests
         SET is_active = FALSE,
             login = $1,
             password_hash = $2,
             block_reason = $3,
             blocked_at = NOW(),
             blocked_by = $4
         WHERE guest_id = $5`,
        [
          `archived-${guest.guest_id}`,
          'archived-no-password',
          'Учётная запись не использовалась больше года. Логин и пароль сняты, карточка в архиве.',
          userId,
          guest.guest_id
        ]
      );
      counts.guests += 1;
    }

    await client.query('COMMIT');
    return counts;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { previewArchive, archiveOldRecords, withoutSecrets };
