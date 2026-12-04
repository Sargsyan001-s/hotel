-- Хранение изображений сайта в PostgreSQL (BYTEA)

CREATE TABLE IF NOT EXISTS site_images (
    image_id   SERIAL PRIMARY KEY,
    code       VARCHAR(64)  NOT NULL UNIQUE,
    title      VARCHAR(255),
    mime_type  VARCHAR(64)  NOT NULL DEFAULT 'image/jpeg',
    data       BYTEA        NOT NULL,
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_site_images_code ON site_images(code);

ALTER TABLE room_categories
  ADD COLUMN IF NOT EXISTS image_id INT REFERENCES site_images(image_id);

