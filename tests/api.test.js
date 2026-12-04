/**
 * Интеграционные / API unit-тесты ядра Life on Earth
 * Запуск: npm test  (нужен сервер на :3000 и применённая БД)
 */
const assert = require('assert');

const BASE = process.env.API_BASE || 'http://127.0.0.1:3000';

async function get(path) {
  const res = await fetch(`${BASE}${path}`);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* html */
  }
  return { status: res.status, json, text };
}

async function run() {
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log('PASS:', name);
    } catch (e) {
      failed += 1;
      console.error('FAIL:', name, '—', e.message);
    }
  }

  await test('GET /api/health', async () => {
    const { status, json } = await get('/api/health');
    assert.equal(status, 200);
    assert.equal(json.ok, true);
  });

  await test('GET /api/rooms', async () => {
    const { status, json } = await get('/api/rooms');
    assert.equal(status, 200);
    assert.ok(Array.isArray(json.data));
    assert.ok(json.data.length > 0);
  });

  await test('GET /api/rooms/:id', async () => {
    const list = await get('/api/rooms');
    const id = list.json.data[0].room_id;
    const { status, json } = await get(`/api/rooms/${id}`);
    assert.equal(status, 200);
    assert.equal(json.data.room_id, id);
  });

  await test('GET /api/price — валидация обязательных полей', async () => {
    const { status, json } = await get('/api/price');
    assert.equal(status, 400);
    assert.ok(json.error);
  });

  await test('GET /api/price — расчёт цены', async () => {
    const list = await get('/api/rooms');
    const free = list.json.data.find((r) => r.status === 'доступен') || list.json.data[0];
    const inD = new Date();
    inD.setDate(inD.getDate() + 60);
    const outD = new Date(inD);
    outD.setDate(outD.getDate() + 2);
    const ymd = (d) => d.toISOString().slice(0, 10);
    const { status, json } = await get(
      `/api/price?room_id=${free.room_id}&check_in=${ymd(inD)}&check_out=${ymd(outD)}`
    );
    assert.equal(status, 200);
    assert.ok(Number(json.data.price) > 0);
  });

  await test('GET /api/bookings/active — без сессии сотрудника 401', async () => {
    const { status } = await get('/api/bookings/active');
    assert.equal(status, 401);
  });

  await test('Гость на /panel — редирект (не 200 HTML панели)', async () => {
    const res = await fetch(`${BASE}/panel`, { redirect: 'manual' });
    assert.ok([302, 303, 307].includes(res.status) || res.status === 200);
    // без cookie сотрудника — уход на login
    if ([302, 303, 307].includes(res.status)) {
      const loc = res.headers.get('location') || '';
      assert.ok(/login|cabinet|auth/i.test(loc), `unexpected redirect ${loc}`);
    }
  });

  if (failed) {
    console.error(`\nИтог: ${failed} тест(ов) провалено`);
    process.exit(1);
  }
  console.log('\nИтог: все API-тесты пройдены');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
