/**
 * Загружает JPEG из database/images в PostgreSQL (BYTEA).
 * Запуск: npm run db:images
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const DIR = path.join(__dirname, '..', 'database', 'images');

const IMAGES = [
  { code: 'hero', title: 'Главный баннер', file: 'hero.jpg' },
  { code: 'welcome-1', title: 'Интерьер 1', file: 'welcome-1.jpg' },
  { code: 'welcome-2', title: 'Интерьер 2', file: 'welcome-2.jpg' },
  { code: 'room-rail', title: 'Подборка номеров', file: 'room-rail.jpg' },
  { code: 'explore', title: 'Explore', file: 'explore.jpg' },
  { code: 'category-standard', title: 'Стандарт', file: 'category-standard.jpg', category: 'Стандарт' },
  { code: 'category-lux', title: 'Люкс', file: 'category-lux.jpg', category: 'Люкс' },
  { code: 'category-family', title: 'Семейный', file: 'category-family.jpg', category: 'Семейный' },
  { code: 'category-deluxe', title: 'Делюкс', file: 'category-deluxe.jpg', category: 'Делюкс' },
  { code: 'room-alt-1', title: 'Номер 401', file: 'room-alt-1.jpg' },
  { code: 'room-alt-2', title: 'Номер 201', file: 'room-alt-2.jpg' },
  { code: 'room-alt-3', title: 'Номер 202', file: 'room-alt-3.jpg' },
  { code: 'room-alt-4', title: 'Номер 101', file: 'room-alt-4.jpg' },
  { code: 'room-alt-5', title: 'Номер 103', file: 'room-alt-5.jpg' },
  { code: 'room-u1', title: 'Номер 102', file: 'room-u1.jpg' },
  { code: 'room-u2', title: 'Номер 301', file: 'room-u2.jpg' },
  { code: 'room-u4', title: 'Номер 302', file: 'room-u4.jpg' },
  { code: 'room-u5', title: 'Номер 203', file: 'room-u5.jpg' },
  { code: 'room-u6', title: 'Номер 402', file: 'room-u6.jpg' },
  { code: 'room-u7', title: 'Номер 103', file: 'room-u7.jpg' }
];

async function run() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  await client.query(`
    CREATE TABLE IF NOT EXISTS site_images (
      image_id   SERIAL PRIMARY KEY,
      code       VARCHAR(64)  NOT NULL UNIQUE,
      title      VARCHAR(255),
      mime_type  VARCHAR(64)  NOT NULL DEFAULT 'image/jpeg',
      data       BYTEA        NOT NULL,
      created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(
    'ALTER TABLE room_categories ADD COLUMN IF NOT EXISTS image_id INT REFERENCES site_images(image_id)'
  );

  for (const item of IMAGES) {
    const filePath = path.join(DIR, item.file);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Нет файла ${filePath}. Положите JPEG в database/images/`);
    }
    const buf = fs.readFileSync(filePath);
    const { rows } = await client.query(
      `INSERT INTO site_images (code, title, mime_type, data)
       VALUES ($1, $2, 'image/jpeg', $3)
       ON CONFLICT (code) DO UPDATE
         SET title = EXCLUDED.title,
             mime_type = EXCLUDED.mime_type,
             data = EXCLUDED.data
       RETURNING image_id`,
      [item.code, item.title, buf]
    );
    const imageId = rows[0].image_id;
    if (item.category) {
      await client.query(`UPDATE room_categories SET image_id = $1 WHERE name = $2`, [
        imageId,
        item.category
      ]);
    }
    console.log(`${item.code}: ${buf.length} байт → image_id=${imageId}`);
  }

  const count = await client.query('SELECT COUNT(*)::int AS n, pg_size_pretty(SUM(octet_length(data))) AS size FROM site_images');
  console.log(`Готово: ${count.rows[0].n} изображений, ${count.rows[0].size}`);
  await client.end();
}

run().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
