-- Жильцы в брони (ФИО и паспорт)
CREATE TABLE IF NOT EXISTS booking_residents (
  resident_id SERIAL PRIMARY KEY,
  booking_id INT NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE,
  last_name VARCHAR(100) NOT NULL,
  first_name VARCHAR(100) NOT NULL,
  middle_name VARCHAR(100),
  passport VARCHAR(50) NOT NULL,
  phone VARCHAR(30),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE
);

-- Спецуслуги
CREATE TABLE IF NOT EXISTS special_services (
  service_id SERIAL PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  description TEXT,
  price NUMERIC(10,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS booking_services (
  booking_id INT NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE,
  service_id INT NOT NULL REFERENCES special_services(service_id),
  PRIMARY KEY (booking_id, service_id)
);

INSERT INTO special_services (code, name, description, price) VALUES
('BREAKFAST', 'Завтрак в номер', 'Завтрак в номер', 2500),
('LATE_OUT', 'Поздний выезд', 'Выезд до 16:00', 3500),
('TRANSFER', 'Трансфер', 'Встреча и трансфер до отеля', 4500)
ON CONFLICT (code) DO NOTHING;

