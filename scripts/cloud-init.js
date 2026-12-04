const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
require('dotenv').config();
const db = require('../server/db');
const {execFileSync} = require('child_process');
async function run() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(741902)');
    const {rows} = await client.query("SELECT to_regclass('public.roles') AS existing");
    if (!rows[0].existing) {
      const password = process.env.ADMIN_PASSWORD;
      if (!password || password.length < 16 || Buffer.byteLength(password)>72) throw new Error('ADMIN_PASSWORD: 16–72 bytes required');
      await client.query(fs.readFileSync(path.join(__dirname,'../database/cloud-init.sql'),'utf8'));
      for (const [login, role, active] of [['sysadmin',1,true],['hoteladmin',2,false],['reception',3,false],['maid',4,false],['online',3,false]]) {
        const hash = await bcrypt.hash(login==='sysadmin'?password:crypto.randomBytes(32).toString('hex'),12);
        await client.query('INSERT INTO system_users(login,last_name,first_name,password_hash,role_id,is_active) VALUES($1,$2,$3,$4,$5,$6)',[login,'Сотрудник',login,hash,role,active]);
      }
      await client.query("UPDATE rooms SET status='доступен' WHERE status='занят'");
    }
    await client.query('COMMIT');
  } catch(e) { await client.query('ROLLBACK'); throw e; } finally {client.release();}
  const marker = await db.query("SELECT to_regclass('public.cloud_setup_complete') AS existing");
  if (marker.rows[0].existing) return;
  await db.ensureSchema();
  for(const script of ['apply-logic.js','seed-images.js']) execFileSync(process.execPath,[path.join(__dirname,script)],{stdio:'inherit'});
  await db.query('CREATE TABLE IF NOT EXISTS cloud_setup_complete (completed_at timestamptz DEFAULT now())');
}
run().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>db.pool.end());
