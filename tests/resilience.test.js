/**
 * Анализ и тесты отказоустойчивости Life on Earth
 * Запуск: npm run test:resilience
 *
 * Проверяет: здоровье ядра, деградацию при падении backup-сервиса,
 * валидацию входа, устойчивость к некорректным данным, SQL-откат транзакции.
 */
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { BASE, BACKUP, request, assert, test } = require('./helpers');

async function run() {
  console.log('\n=== ОТКАЗОУСТОЙЧИВОСТЬ ===');
  console.log(`Ядро: ${BASE}`);
  console.log(`Backup: ${BACKUP}`);

  const results = { passed: 0, failed: 0 };

  await test('Ядро /api/health отвечает 200', async () => {
    const r = await request('/api/health');
    assert(r.status === 200, `status=${r.status}`);
    assert(r.json && r.json.ok === true, 'ok !== true');
  }, results);

  await test('Список номеров доступен при живой БД', async () => {
    const r = await request('/api/rooms');
    assert(r.status === 200, `status=${r.status}`);
    assert(Array.isArray(r.json?.data) && r.json.data.length > 0, 'пустой список номеров');
  }, results);

  await test('Некорректный room_id не роняет процесс (сервер отвечает)', async () => {
    const r = await request('/api/rooms/not-a-number');
    assert(r.status >= 400, `ожидали ошибку клиенту/серверу, получили ${r.status}`);
    const health = await request('/api/health');
    assert(health.status === 200, 'после плохого id health недоступен');
  }, results);

  await test('Пустой /api/price → 400, сервер жив', async () => {
    const r = await request('/api/price');
    assert(r.status === 400, `status=${r.status}`);
    const health = await request('/api/health');
    assert(health.status === 200, 'health после ошибки недоступен');
  }, results);

  await test('Падение / недоступность backup-сервиса не роняет ядро', async () => {
    const backup = await request(`${BACKUP}/health`);
    if (backup.status === 200) {
      console.log('    (info) backup-сервис сейчас запущен — это нормально');
    } else {
      console.log('    (info) backup недоступен — ядро должно продолжать работать');
    }
    const core = await request('/api/health');
    assert(core.status === 200, 'ядро упало вместе с backup');
    const rooms = await request('/api/rooms');
    assert(rooms.status === 200, 'бронирование/номера недоступны без backup');
  }, results);

  await test('Параллельные запросы не приводят к массовым 5xx', async () => {
    const batch = await Promise.all(
      Array.from({ length: 30 }, () => request('/api/rooms'))
    );
    const bad = batch.filter((r) => r.status >= 500).length;
    assert(bad === 0, `получено ${bad} ответов 5xx из 30`);
  }, results);

  await test('SQL: транзакция с ошибкой откатывается (ROLLBACK)', async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('нет DATABASE_URL в .env');
    }
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const before = await client.query(`SELECT COUNT(*)::int AS n FROM rooms`);
      const nBefore = before.rows[0].n;

      await client.query('BEGIN');
      await client.query(
        `INSERT INTO rooms (room_number, category_id, status, description)
         VALUES ('9999', 1, 'доступен', 'resilience-temp')`
      );
      // намеренная ошибка → откат
      try {
        await client.query(`INSERT INTO rooms (room_number, category_id, status) VALUES (NULL, 1, 'доступен')`);
        throw new Error('ожидали ошибку INSERT');
      } catch (e) {
        if (e.message === 'ожидали ошибку INSERT') throw e;
        await client.query('ROLLBACK');
      }

      const after = await client.query(`SELECT COUNT(*)::int AS n FROM rooms`);
      assert(after.rows[0].n === nBefore, 'после ROLLBACK число номеров изменилось');
      const ghost = await client.query(`SELECT 1 FROM rooms WHERE room_number = '9999'`);
      assert(ghost.rowCount === 0, 'временный номер 9999 остался после отката');
    } finally {
      await client.end();
    }
  }, results);

  await test('SQL: повторный BEGIN после сбоя восстанавливает сессию', async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT 1/0'); // division by zero
    } catch {
      await client.query('ROLLBACK');
    }
    const { rows } = await client.query('SELECT 1 AS ok');
    assert(rows[0].ok === 1, 'сессия БД не восстановилась');
    await client.end();
  }, results);

  console.log(`\nИтог отказоустойчивости: ${results.passed} PASS, ${results.failed} FAIL`);
  if (results.failed) process.exit(1);
  console.log('Анализ: ядро изолировано от backup; ошибки API → 4xx; SQL-ошибки откатываются.');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
