/**
 * Нагрузочное тестирование ядра Life on Earth (без внешних утилит).
 * Запуск: npm run test:load   (сервер должен работать на :3000)
 *
 * Параметры окружения:
 *   LOAD_VUS=20        параллельных «пользователей»
 *   LOAD_DURATION=8    секунд длительности
 *   API_BASE=http://127.0.0.1:3000
 */
const { BASE, request } = require('./helpers');

const VUS = Math.max(1, Number(process.env.LOAD_VUS || 20));
const DURATION_SEC = Math.max(2, Number(process.env.LOAD_DURATION || 8));
const PATHS = ['/api/health', '/api/rooms', '/', '/rooms', '/rooms?q=101'];

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function oneRequest() {
  const path = PATHS[Math.floor(Math.random() * PATHS.length)];
  const r = await request(path, { signal: AbortSignal.timeout(15000) });
  return {
    path,
    status: r.status,
    ms: r.ms,
    ok: r.status >= 200 && r.status < 300
  };
}

async function vuWorker(stopAt, samples) {
  while (Date.now() < stopAt) {
    samples.push(await oneRequest());
  }
}

async function run() {
  console.log('\n=== НАГРУЗОЧНОЕ ТЕСТИРОВАНИЕ ===');
  console.log(`Цель: ${BASE}`);
  console.log(`VUs: ${VUS}, длительность: ${DURATION_SEC} с`);
  console.log(`Эндпоинты: ${PATHS.join(', ')}`);

  const probe = await request('/api/health');
  if (probe.status !== 200) {
    console.error('Сервер недоступен. Сначала: npm start');
    process.exit(1);
  }

  const samples = [];
  const stopAt = Date.now() + DURATION_SEC * 1000;
  const workers = Array.from({ length: VUS }, () => vuWorker(stopAt, samples));
  await Promise.all(workers);

  const ok = samples.filter((s) => s.ok);
  const err = samples.filter((s) => !s.ok);
  const times = ok.map((s) => s.ms).sort((a, b) => a - b);
  const rps = samples.length / DURATION_SEC;
  const errRate = samples.length ? (err.length / samples.length) * 100 : 100;
  const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;

  console.log('\n--- Результаты ---');
  console.log(`Запросов всего:     ${samples.length}`);
  console.log(`Успешных (2xx):    ${ok.length}`);
  console.log(`Ошибок:             ${err.length} (${errRate.toFixed(2)}%)`);
  console.log(`RPS (средн.):       ${rps.toFixed(1)}`);
  console.log(`Latency avg:        ${avg.toFixed(1)} мс`);
  console.log(`Latency p50:        ${percentile(times, 50)} мс`);
  console.log(`Latency p95:        ${percentile(times, 95)} мс`);
  console.log(`Latency p99:        ${percentile(times, 99)} мс`);
  console.log(`Latency max:        ${times[times.length - 1] || 0} мс`);

  // Критерии «сдачи» для курсовой: система отвечает под нагрузкой
  const pass = samples.length >= VUS && errRate <= 5 && percentile(times, 95) < 5000;
  if (!pass) {
    console.error('\nИтог: нагрузочный тест НЕ пройден (ошибки >5% или p95 ≥ 5с)');
    process.exit(1);
  }
  console.log('\nИтог: нагрузочный тест ПРОЙДЕН');
  console.log('Критерии: ≥1 запрос на VU, ошибок ≤5%, p95 < 5 с');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
