const db = require('../db');

const DEFAULTS = {
  bcrypt_rounds: 10,
  session_hours: 8
};

async function ensureSecuritySettings() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS security_settings (
      key   VARCHAR(64) PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  for (const [key, value] of Object.entries(DEFAULTS)) {
    await db.query(
      `INSERT INTO security_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO NOTHING`,
      [key, String(value)]
    );
  }
}

async function getSettings() {
  await ensureSecuritySettings();
  const { rows } = await db.query(`SELECT key, value FROM security_settings`);
  const map = { ...DEFAULTS };
  for (const row of rows) {
    const n = Number(row.value);
    map[row.key] = Number.isFinite(n) ? n : row.value;
  }
  return {
    bcryptRounds: Math.min(15, Math.max(4, Number(map.bcrypt_rounds) || 10)),
    sessionHours: Math.min(72, Math.max(1, Number(map.session_hours) || 8))
  };
}

async function setSettings({ bcryptRounds, sessionHours }) {
  await ensureSecuritySettings();
  const rounds = Math.min(15, Math.max(4, Number(bcryptRounds) || 10));
  const hours = Math.min(72, Math.max(1, Number(sessionHours) || 8));
  await db.query(
    `INSERT INTO security_settings (key, value) VALUES ('bcrypt_rounds', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [String(rounds)]
  );
  await db.query(
    `INSERT INTO security_settings (key, value) VALUES ('session_hours', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [String(hours)]
  );
  return { bcryptRounds: rounds, sessionHours: hours };
}

module.exports = { ensureSecuritySettings, getSettings, setSettings };
