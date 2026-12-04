/**
 * Микросервис резервного копирования (неделя 7)
 * Ядро сайта (порт 3000) → этот сервис (порт 3001)
 */
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const express = require('express');
const { Pool } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const app = express();
const PORT = process.env.BACKUP_PORT || 3001;
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(__dirname, '..', '..', 'backups');
const SCHEDULE_FILE = path.join(BACKUP_DIR, 'schedule.json');
const EVERY_DAYS = 4;
const DAY_MS = 24 * 60 * 60 * 1000;

const TABLE_ORDER = [
  'roles',
  'system_users',
  'guests',
  'room_categories',
  'rooms',
  'tariffs',
  'promo_codes',
  'bookings',
  'booking_residents',
  'stays',
  'payments',
  'consents',
  'reviews',
  'warehouse',
  'maintenance_logs',
  'backups',
  'audit_log'
];

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let backupRunning = false;

app.use(express.json());

if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function parseDbUrl(url) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: u.port || '5432',
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, '')
  };
}

function qi(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function readSchedule() {
  try {
    const data = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
    return {
      enabled: Boolean(data.enabled),
      everyDays: EVERY_DAYS,
      nextAt: data.nextAt || null,
      userId: Number(data.userId) || 1,
      type: data.type || 'полная'
    };
  } catch {
    return { enabled: false, everyDays: EVERY_DAYS, nextAt: null, userId: 1, type: 'полная' };
  }
}

function writeSchedule(schedule) {
  fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(schedule, null, 2));
}

function schedulePayload() {
  const schedule = readSchedule();
  return {
    ...schedule,
    nextAtLabel: schedule.nextAt
      ? new Intl.DateTimeFormat('sv-SE', {
          timeZone: 'Europe/Moscow',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        }).format(new Date(schedule.nextAt))
      : null
  };
}

async function listBaseTables() {
  const { rows } = await pool.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`
  );
  const names = rows.map((r) => r.table_name);
  const ordered = TABLE_ORDER.filter((name) => names.includes(name));
  const rest = names.filter((name) => !ordered.includes(name));
  return ordered.concat(rest);
}

async function dumpTableSql(table) {
  const cols = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table]
  );
  const names = cols.rows.map((r) => r.column_name);
  if (!names.length) return { sql: '', rows: 0 };
  const selectList = names.map((name) => `quote_nullable(${qi(name)}::text)`).join(` || ', ' || `);
  const data = await pool.query(`SELECT ${selectList} AS line FROM ${qi(table)}`);
  const colSql = names.map(qi).join(', ');
  const lines = data.rows.map((row) => `INSERT INTO ${qi(table)} (${colSql}) VALUES (${row.line});`);
  return { sql: lines.join('\n'), rows: lines.length };
}

async function writeSqlDump(filePath) {
  const tables = await listBaseTables();
  const parts = [
    '-- Life on Earth: логическая копия данных',
    `-- at: ${new Date().toISOString()}`,
    'BEGIN;'
  ];
  let rows = 0;
  const perTable = [];
  for (const table of tables) {
    const dumped = await dumpTableSql(table);
    rows += dumped.rows;
    perTable.push({ table, rows: dumped.rows });
    if (dumped.sql) {
      parts.push(`-- ${table}: ${dumped.rows}`);
      parts.push(dumped.sql);
    }
  }
  parts.push('COMMIT;');
  parts.push('');
  fs.writeFileSync(filePath, parts.join('\n'), 'utf8');
  const size = fs.statSync(filePath).size;
  if (rows < 1 || size < 200) {
    throw new Error(`Копия пустая: ${rows} строк, ${size} байт`);
  }
  return { size, rows, tables: perTable };
}

function runPgDump(filePath) {
  const db = parseDbUrl(process.env.DATABASE_URL);
  return new Promise((resolve, reject) => {
    execFile(
      'pg_dump',
      ['-h', db.host, '-p', db.port, '-U', db.user, '-d', db.database, '-f', filePath, '--no-owner', '--data-only', '--inserts'],
      { env: { ...process.env, PGPASSWORD: db.password } },
      (err) => (err ? reject(err) : resolve())
    );
  });
}

async function createBackup(userId, type) {
  if (backupRunning) {
    const error = new Error('Копия уже создаётся');
    error.status = 409;
    throw error;
  }
  backupRunning = true;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `life_on_earth_${stamp}.sql`;
  const filePath = path.join(BACKUP_DIR, fileName);
  let backupId;
  try {
    const ins = await pool.query(
      `INSERT INTO backups (backup_type, status, file_path, user_id)
       VALUES ($1, 'в_процессе', $2, $3) RETURNING backup_id`,
      [type || 'полная', filePath, userId]
    );
    backupId = ins.rows[0].backup_id;

    let dump;
    try {
      await runPgDump(filePath);
      const size = fs.statSync(filePath).size;
      const text = fs.readFileSync(filePath, 'utf8');
      const rows = (text.match(/^INSERT /gm) || []).length;
      if (rows < 1 || size < 200) {
        throw new Error(`Копия пустая: ${rows} строк, ${size} байт`);
      }
      dump = { size, rows };
    } catch (pgErr) {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      dump = await writeSqlDump(filePath);
      dump.warning = pgErr.code === 'ENOENT'
        ? 'pg_dump не установлен, данные записаны запросами SQL'
        : `pg_dump: ${pgErr.message}`;
    }

    await pool.query(
      `UPDATE backups SET status = 'успех', file_size = $1, file_path = $2 WHERE backup_id = $3`,
      [dump.size, filePath, backupId]
    );
    await pool.query(
      `INSERT INTO audit_log (user_id, backup_id, operation_type, object_name, new_value)
       VALUES ($1, $2, 'СОЗДАНИЕ', 'резервные_копии', $3)`,
      [userId, backupId, `${fileName}; строк ${dump.rows}`]
    );
    return { ok: true, backupId, file: fileName, size: dump.size, rows: dump.rows, warning: dump.warning || null };
  } catch (e) {
    if (backupId) {
      await pool.query(`UPDATE backups SET status = 'ошибка' WHERE backup_id = $1`, [backupId]).catch(() => {});
    }
    throw e;
  } finally {
    backupRunning = false;
  }
}

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'backup-service', dir: BACKUP_DIR });
});

app.get('/schedule', (req, res) => {
  res.json(schedulePayload());
});

app.post('/schedule', (req, res) => {
  const enabled = Boolean(req.body.enabled);
  const userId = Number(req.body.userId) || 1;
  const type = req.body.type || 'полная';
  const nextAt = enabled ? new Date(Date.now() + EVERY_DAYS * DAY_MS).toISOString() : null;
  writeSchedule({ enabled, everyDays: EVERY_DAYS, nextAt, userId, type });
  res.json(schedulePayload());
});

app.post('/backup', async (req, res) => {
  try {
    const result = await createBackup(Number(req.body.userId) || 1, req.body.type || 'полная');
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

app.post('/restore', async (req, res) => {
  const { backupId, userId } = req.body;
  try {
    const { rows } = await pool.query(`SELECT * FROM backups WHERE backup_id = $1`, [backupId]);
    const b = rows[0];
    if (!b || b.status !== 'успех') return res.status(404).json({ error: 'Копия не найдена' });
    if (!b.file_path.endsWith('.sql')) {
      return res.status(400).json({ error: 'Восстановление только из .sql с данными' });
    }
    const db = parseDbUrl(process.env.DATABASE_URL);
    await new Promise((resolve, reject) => {
      execFile(
        'psql',
        ['-h', db.host, '-p', db.port, '-U', db.user, '-d', db.database, '-f', b.file_path],
        { env: { ...process.env, PGPASSWORD: db.password } },
        (err) => (err ? reject(err) : resolve())
      );
    });
    await pool.query(
      `INSERT INTO audit_log (user_id, backup_id, operation_type, object_name, new_value)
       VALUES ($1, $2, 'ВОССТАНОВЛЕНИЕ', 'резервные_копии', $3)`,
      [userId || 1, backupId, b.file_path]
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

async function tickSchedule() {
  const schedule = readSchedule();
  if (!schedule.enabled || !schedule.nextAt || backupRunning) return;
  if (Date.now() < new Date(schedule.nextAt).getTime()) return;
  try {
    await createBackup(schedule.userId, schedule.type);
    const next = readSchedule();
    if (next.enabled) {
      next.nextAt = new Date(Date.now() + EVERY_DAYS * DAY_MS).toISOString();
      writeSchedule(next);
    }
  } catch (e) {
    console.error('Автокопия не создана:', e.message);
  }
}

async function markEmptyMetaCopies() {
  await pool.query(
    `UPDATE backups
     SET status = 'ошибка'
     WHERE status = 'успех' AND file_path LIKE '%.meta.json'`
  );
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Backup service → http://localhost:${PORT}`);
  markEmptyMetaCopies().catch((e) => console.error(e.message));
  setInterval(() => {
    tickSchedule().catch((e) => console.error(e.message));
  }, 30 * 1000);
});
