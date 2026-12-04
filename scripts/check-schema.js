const { Client } = require('pg');
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  const t = await c.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1`
  );
  console.log('TABLES:', t.rows.map((x) => x.table_name).join(', '));
  const r = await c.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name='bookings' ORDER BY ordinal_position`
  );
  console.log('bookings:', r.rows.map((x) => x.column_name).join(', '));
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
