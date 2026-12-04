require('dotenv').config();
const { Client } = require('pg');

const DESCRIPTION =
  'Настройка базы данных на сервере, настройка ролей пользователей, назначение ролей пользователям, создание резервных копий (бэкапов) и настройка правил резервного копирования, восстановление данных из резервных копий, создание архивных копий, очистка базы данных от устаревших данных, предоставление доступа к историческим и обновлённым данным, просмотр и анализ журнала действий пользователей, настройка алгоритмов защиты данных и правил безопасности, получение данных о скорости чтения/записи/запросов к БД.';

(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query('UPDATE roles SET description = $1 WHERE name = $2', [
    DESCRIPTION,
    'Администратор системы'
  ]);
  console.log('Описание роли обновлено');
  await client.end();
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
