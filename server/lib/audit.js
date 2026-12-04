const db = require('../db');

async function writeAudit({ userId, operationType, objectName, oldValue = null, newValue = null, ip = null, backupId = null }) {
  if (!userId) return;
  try {
    await db.query(
      `INSERT INTO audit_log (user_id, backup_id, operation_type, object_name, old_value, new_value, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, backupId, operationType, objectName, oldValue, newValue, ip]
    );
  } catch (err) {
    console.error('audit:', err.message);
  }
}

function clientIp(req) {
  return req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() || req.socket?.remoteAddress || null;
}

module.exports = { writeAudit, clientIp };
