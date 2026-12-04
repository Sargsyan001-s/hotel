/**
 * Общие хелперы для тестов Life on Earth
 */
const BASE = process.env.API_BASE || 'http://127.0.0.1:3000';
const BACKUP = process.env.BACKUP_SERVICE_URL || 'http://127.0.0.1:3001';

async function request(path, options = {}) {
  const url = path.startsWith('http') ? path : `${BASE}${path}`;
  const started = Date.now();
  let res;
  try {
    res = await fetch(url, {
      redirect: options.redirect || 'manual',
      headers: options.headers || {},
      method: options.method || 'GET',
      body: options.body,
      signal: options.signal || AbortSignal.timeout(15000)
    });
  } catch (err) {
    return {
      ok: false,
      error: err,
      status: 0,
      ms: Date.now() - started,
      text: '',
      json: null,
      headers: new Headers()
    };
  }
  let text;
  try { text = await res.text(); } catch (error) {
    return { ok: false, error, status: 0, ms: Date.now() - started, text: '', json: null, headers: new Headers() };
  }
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* html / plain */
  }
  return {
    ok: res.ok,
    status: res.status,
    ms: Date.now() - started,
    text,
    json,
    headers: res.headers,
    location: res.headers.get('location') || ''
  };
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed');
}

async function test(name, fn, results) {
  try {
    await fn();
    console.log('  PASS:', name);
    results.passed += 1;
  } catch (e) {
    console.error('  FAIL:', name, '—', e.message);
    results.failed += 1;
  }
}

module.exports = { BASE, BACKUP, request, assert, test };
