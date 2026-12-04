/**
 * Тестирование безопасности Life on Earth
 * Запуск: npm run test:security  (нужен сервер на :3000 и БД)
 */
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { BASE, request, assert, test } = require('./helpers');

async function run() {
  console.log('\n=== ТЕСТИРОВАНИЕ БЕЗОПАСНОСТИ ===');
  console.log(`Цель: ${BASE}`);

  const results = { passed: 0, failed: 0 };

  await test('Персональный API без сессии → 401', async () => {
    const r = await request('/api/bookings/active');
    assert(r.status === 401, `status=${r.status}`);
  }, results);

  await test('Гостевой API /api/me/bookings без сессии → 401', async () => {
    const r = await request('/api/me/bookings');
    assert(r.status === 401, `status=${r.status}`);
  }, results);

  await test('Панель /panel без входа → редирект на login', async () => {
    const r = await request('/panel');
    assert([302, 303, 307].includes(r.status), `status=${r.status}`);
    assert(/login|auth/i.test(r.location), `location=${r.location}`);
  }, results);

  await test('Раздел /panel/users без сессии закрыт', async () => {
    const r = await request('/panel/users');
    assert([302, 303, 307].includes(r.status), `status=${r.status}`);
  }, results);

  await test('Раздел /panel/security без сессии закрыт', async () => {
    const r = await request('/panel/security');
    assert([302, 303, 307].includes(r.status), `status=${r.status}`);
  }, results);

  await test('Неверный пароль не пускает и не отдаёт hash', async () => {
    const body = new URLSearchParams({
      login: 'hoteladmin',
      password: 'definitely-wrong-password-xyz'
    });
    const r = await request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    // редирект обратно / ошибка, но не 200 панели
    assert(r.status !== 200 || !/Панель персонала/i.test(r.text), 'неверный пароль пустил внутрь');
    assert(!/\$2b\$/.test(r.text), 'в ответе утекает bcrypt hash');
    assert(!/password_hash/i.test(r.text), 'в ответе есть password_hash');
  }, results);

  await test('SQL-инъекция в /api/rooms/:id не выполняется', async () => {
    const payload = encodeURIComponent("1; DROP TABLE rooms;--");
    const r = await request(`/api/rooms/${payload}`);
    assert(r.status === 400 || r.status === 404 || r.status === 500, `status=${r.status}`);
    const still = await request('/api/rooms');
    assert(still.status === 200 && still.json?.data?.length > 0, 'таблица rooms повреждена');
  }, results);

  await test('SQL-инъекция в query /api/price не ломает БД', async () => {
    const evil = encodeURIComponent("1 OR 1=1;--");
    const r = await request(`/api/price?room_id=${evil}&check_in=2026-12-01&check_out=2026-12-03`);
    assert(r.status >= 400, `ожидали ошибку, получили ${r.status}`);
    const health = await request('/api/health');
    assert(health.status === 200, 'сервер упал после инъекции');
  }, results);

  await test('XSS-строка в поиске не исполняется как скрипт-тег без экранирования шаблона', async () => {
    const xss = encodeURIComponent('<script>alert(1)</script>');
    const r = await request(`/rooms?q=${xss}`);
    // EJS экранирует по умолчанию — сырой <script> из query не должен появиться как HTML-тег в открытом виде
    // Допускаем текст в value/атрибутах в экранированном виде (&lt;script&gt;)
    if (r.status === 200) {
      const rawScript = r.text.includes('<script>alert(1)</script>');
      assert(!rawScript, 'обнаружен неэкранированный XSS в HTML');
    }
  }, results);

  await test('БД: пароли хранятся как bcrypt ($2b$)', async () => {
    if (!process.env.DATABASE_URL) throw new Error('нет DATABASE_URL');
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const users = await client.query(
        `SELECT login, password_hash FROM system_users WHERE login IN ('hoteladmin','sysadmin')`
      );
      assert(users.rowCount >= 1, 'нет системных пользователей');
      for (const u of users.rows) {
        assert(String(u.password_hash).startsWith('$2b$'), `${u.login}: не bcrypt`);
        assert(!['hoteladmin123', 'sysadmin123', 'password'].includes(u.password_hash), 'пароль в открытом виде');
      }
      const guests = await client.query(
        `SELECT login, password_hash FROM guests WHERE password_hash IS NOT NULL LIMIT 5`
      );
      for (const g of guests.rows) {
        assert(String(g.password_hash).startsWith('$2b$'), `гость ${g.login}: не bcrypt`);
      }
    } finally {
      await client.end();
    }
  }, results);

  await test('БД: есть таблица audit_log (журналирование)', async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS n FROM information_schema.tables
         WHERE table_name = 'audit_log'`
      );
      assert(rows[0].n === 1, 'нет audit_log');
    } finally {
      await client.end();
    }
  }, results);

  await test('БД: security_settings задаёт bcrypt_rounds и session_hours', async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const { rows } = await client.query(`SELECT key, value FROM security_settings`);
      const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
      assert(map.bcrypt_rounds, 'нет bcrypt_rounds');
      assert(map.session_hours, 'нет session_hours');
      assert(Number(map.bcrypt_rounds) >= 10, 'слишком слабый bcrypt');
    } finally {
      await client.end();
    }
  }, results);

  await test('Cookie сессии HttpOnly (если выставлена после логина-страницы)', async () => {
    const r = await request('/auth/login');
    const setCookie = r.headers.get('set-cookie') || '';
    // сессия может создаваться лениво — проверяем, что при наличии cookie есть HttpOnly
    if (setCookie) {
      assert(/httponly/i.test(setCookie), 'cookie без HttpOnly');
    } else {
      console.log('    (info) set-cookie ещё нет до логина — ок для saveUninitialized:false');
    }
  }, results);

  console.log(`\nИтог безопасности: ${results.passed} PASS, ${results.failed} FAIL`);
  if (results.failed) process.exit(1);
  console.log('Закрыты: API без сессии, панель, SQL-инъекции, bcrypt, аудит, XSS-экранирование.');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
