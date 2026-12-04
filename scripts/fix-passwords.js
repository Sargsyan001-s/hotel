const bcrypt = require('bcrypt');
const { Client } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const guestHash = await bcrypt.hash('guest123', 10);
  await client.query('UPDATE guests SET password_hash = $1', [guestHash]);
  console.log('Все гости: пароль guest123');

  const staff = [
    ['sysadmin', 'sysadmin123'],
    ['hoteladmin', 'hoteladmin123'],
    ['reception', 'reception123'],
    ['reception2', 'reception2_123'],
    ['maid', 'maid123'],
    ['maid2', 'maid2_123'],
    ['online', 'online123']
  ];
  for (const [login, pass] of staff) {
    const hash = await bcrypt.hash(pass, 10);
    await client.query('UPDATE system_users SET password_hash = $1 WHERE login = $2', [hash, login]);
    console.log(login, '→', pass);
  }
  await client.end();
  console.log('Готово');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
