/**
 * Опциональный сценарий для k6 (если установлен: https://k6.io)
 * Запуск: k6 run tests/load.k6.js
 *         k6 run -e BASE=http://127.0.0.1:3000 tests/load.k6.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 20,
  duration: '15s',
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<2000']
  }
};

const BASE = __ENV.BASE || 'http://127.0.0.1:3000';

export default function () {
  const health = http.get(`${BASE}/api/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  const rooms = http.get(`${BASE}/api/rooms`);
  check(rooms, { 'rooms 200': (r) => r.status === 200 });

  const home = http.get(`${BASE}/`);
  check(home, { 'home 200': (r) => r.status === 200 });

  sleep(0.3);
}
