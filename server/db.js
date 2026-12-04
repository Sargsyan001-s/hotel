const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
  statement_timeout: 10000,
  query_timeout: 12000,
  idleTimeoutMillis: 30000
});

pool.on('error', (err) => {
  console.error('Ошибка пула PostgreSQL:', err.message);
});

async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS archived_records (
      archive_id   SERIAL PRIMARY KEY,
      source_table VARCHAR(80) NOT NULL,
      source_id    INT NOT NULL,
      archived_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reason       TEXT NOT NULL,
      payload      JSONB NOT NULL,
      archived_by  INT REFERENCES system_users(user_id)
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_archived_at ON archived_records(archived_at DESC)');
  await pool.query('ALTER TABLE guests ADD COLUMN IF NOT EXISTS block_reason TEXT');
  await pool.query('ALTER TABLE guests ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMP');
  await pool.query('ALTER TABLE guests ADD COLUMN IF NOT EXISTS blocked_by INT REFERENCES system_users(user_id)');
  await pool.query('ALTER TABLE guests ADD COLUMN IF NOT EXISTS passport_hash VARCHAR(64)');
  await pool.query('ALTER TABLE guests ADD COLUMN IF NOT EXISTS passport_enc TEXT');
  await pool.query('ALTER TABLE guests ADD COLUMN IF NOT EXISTS phone_enc TEXT');
  await pool.query(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_guests_passport_hash ON guests (passport_hash) WHERE passport_hash IS NOT NULL'
  );
  await pool.query('ALTER TABLE system_users ADD COLUMN IF NOT EXISTS block_reason TEXT');
  await pool.query('ALTER TABLE system_users ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMP');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_images (
      image_id   SERIAL PRIMARY KEY,
      code       VARCHAR(64)  NOT NULL UNIQUE,
      title      VARCHAR(255),
      mime_type  VARCHAR(64)  NOT NULL DEFAULT 'image/jpeg',
      data       BYTEA        NOT NULL,
      created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(
    'ALTER TABLE room_categories ADD COLUMN IF NOT EXISTS image_id INT REFERENCES site_images(image_id)'
  );
  await pool.query(`
    CREATE TABLE IF NOT EXISTS security_settings (
      key   VARCHAR(64) PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  await pool.query(
    `INSERT INTO security_settings (key, value) VALUES ('bcrypt_rounds', '10'), ('session_hours', '8')
     ON CONFLICT (key) DO NOTHING`
  );
  await pool.query(`
    CREATE TABLE IF NOT EXISTS booking_residents (
      resident_id SERIAL PRIMARY KEY,
      booking_id INT NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE,
      last_name VARCHAR(100) NOT NULL,
      first_name VARCHAR(100) NOT NULL,
      middle_name VARCHAR(100),
      passport VARCHAR(50) NOT NULL,
      phone VARCHAR(30),
      is_primary BOOLEAN NOT NULL DEFAULT FALSE
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS special_services (
      service_id SERIAL PRIMARY KEY,
      code VARCHAR(40) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      description TEXT,
      price NUMERIC(10,2) NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT TRUE
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS booking_services (
      booking_id INT NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE,
      service_id INT NOT NULL REFERENCES special_services(service_id),
      PRIMARY KEY (booking_id, service_id)
    )
  `);
  await pool.query(`ALTER TABLE reviews ALTER COLUMN booking_id DROP NOT NULL`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS review_likes (
      review_id INT NOT NULL REFERENCES reviews(review_id) ON DELETE CASCADE,
      guest_id  INT NOT NULL REFERENCES guests(guest_id) ON DELETE CASCADE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (review_id, guest_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS showcase_review_likes (
      review_key VARCHAR(64) NOT NULL,
      guest_id INT NOT NULL REFERENCES guests(guest_id) ON DELETE CASCADE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (review_key, guest_id)
    )
  `);
  await pool.query(`
    INSERT INTO special_services (code, name, description, price) VALUES
    ('BREAKFAST', 'Завтрак в номер', 'Завтрак в номер', 2500),
    ('LATE_OUT', 'Поздний выезд', 'Выезд до 16:00', 3500),
    ('TRANSFER', 'Трансфер', 'Встреча и трансфер до отеля', 4500)
    ON CONFLICT (code) DO NOTHING
  `);
  try {
    const { ensureAmenityCatalog } = require('./lib/amenities');
    await ensureAmenityCatalog(pool);
  } catch (e) {
    console.warn('amenities seed:', e.message);
  }
}

function moscowStamp(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);
}

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
  ensureSchema,
  moscowStamp
};
