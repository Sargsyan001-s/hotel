-- Архив старше года и причина блокировки доступа

CREATE TABLE IF NOT EXISTS archived_records (
    archive_id   SERIAL PRIMARY KEY,
    source_table VARCHAR(80) NOT NULL,
    source_id    INT NOT NULL,
    archived_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reason       TEXT NOT NULL,
    payload      JSONB NOT NULL,
    archived_by  INT REFERENCES system_users(user_id)
);

CREATE INDEX IF NOT EXISTS idx_archived_at ON archived_records(archived_at DESC);

ALTER TABLE guests ADD COLUMN IF NOT EXISTS block_reason TEXT;
ALTER TABLE guests ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMP;
ALTER TABLE guests ADD COLUMN IF NOT EXISTS blocked_by INT REFERENCES system_users(user_id);

ALTER TABLE system_users ADD COLUMN IF NOT EXISTS block_reason TEXT;
ALTER TABLE system_users ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMP;

