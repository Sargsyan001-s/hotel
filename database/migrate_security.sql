CREATE TABLE IF NOT EXISTS security_settings (
    key   VARCHAR(64) PRIMARY KEY,
    value TEXT NOT NULL
);

INSERT INTO security_settings (key, value) VALUES
('bcrypt_rounds', '10'),
('session_hours', '8')
ON CONFLICT (key) DO NOTHING;

