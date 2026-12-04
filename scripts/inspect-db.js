require('dotenv').config();
const { Client } = require('pg');

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  const t = await c.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1`
  );
  console.log(t.rows.map((r) => r.table_name).join(', '));
  const cols = await c.query(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_name='room_categories' ORDER BY ordinal_position`
  );
  console.log('room_categories:', cols.rows);
  await c.end();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
