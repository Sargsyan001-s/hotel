const { Client } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(
    `UPDATE roles SET description = $1 WHERE name = $2`,
    [
      'Работа на ресепшене: приём гостей, заселение и выселение, оформление бронирований, заполнение данных гостей (ФИО, паспорт, телефон), оплаты на месте',
      'Администратор ресепшена'
    ]
  );
  console.log('Описание роли ресепшена обновлено');
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
