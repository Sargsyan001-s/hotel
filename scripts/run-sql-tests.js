const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  const extra = path.join(__dirname, '..', 'database', 'server_logic_extra.sql');
  const tests = path.join(__dirname, '..', 'database', 'tests_sql_unit.sql');

  console.log('Применяю server_logic_extra.sql …');
  await client.query(fs.readFileSync(extra, 'utf8'));

  console.log('Запускаю SQL unit-тесты …');
  client.on('notice', (msg) => console.log(msg.message));
  await client.query(fs.readFileSync(tests, 'utf8'));

  await client.end();
  console.log('SQL-тесты завершены.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
