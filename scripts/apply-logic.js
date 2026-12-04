const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function main() {
  const files = ['server_logic.sql', 'server_logic_extra.sql'];
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  for (const name of files) {
    const sqlPath = path.join(__dirname, '..', 'database', name);
    if (!fs.existsSync(sqlPath)) continue;
    console.log(`Применяю ${name} …`);
    await client.query(fs.readFileSync(sqlPath, 'utf8'));
  }
  await client.end();
  console.log('Готово: представления, функции, процедуры, триггеры.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
