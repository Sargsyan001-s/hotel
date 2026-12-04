-- Роли
-- Связи: роли 1──∞ пользователи_системы

CREATE TABLE roles (
    role_id     SERIAL PRIMARY KEY,          -- код роли
    name        VARCHAR(80) NOT NULL UNIQUE, -- наименование роли
    description TEXT                         -- описание прав
);

-- Пользователи системы
-- Связи: роли 1──∞ пользователи_системы

CREATE TABLE system_users (
    user_id       SERIAL PRIMARY KEY,              -- код пользователя системы
    login         VARCHAR(50) NOT NULL UNIQUE,     -- логин
    last_name     VARCHAR(100) NOT NULL,           -- фамилия
    first_name    VARCHAR(100) NOT NULL,           -- имя
    middle_name   VARCHAR(100),                    -- отчество
    password_hash VARCHAR(255) NOT NULL,            -- хэш пароля
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,   -- активен
    role_id       INT NOT NULL REFERENCES roles(role_id) -- код роли (FK → роли)
);

-- Гости
-- Связи: гости 1──∞ бронирования

CREATE TABLE guests (
    guest_id          SERIAL PRIMARY KEY,              -- код гостя
    email             VARCHAR(150) UNIQUE,             -- электронная почта
    login             VARCHAR(50) NOT NULL UNIQUE,     -- логин
    last_name         VARCHAR(100) NOT NULL,           -- фамилия
    first_name        VARCHAR(100) NOT NULL,           -- имя
    middle_name       VARCHAR(100),                    -- отчество
    passport          VARCHAR(50) UNIQUE,              -- паспорт
    phone             VARCHAR(30),                     -- телефон
    password_hash     VARCHAR(255) NOT NULL,            -- хэш пароля
    is_active         BOOLEAN NOT NULL DEFAULT TRUE,   -- активен
    registration_date DATE NOT NULL DEFAULT CURRENT_DATE, -- дата регистрации
    last_login_date   TIMESTAMP                        -- дата последнего входа
);

-- Категории номеров
-- Связи: категории_номеров 1──∞ номера

CREATE TABLE room_categories (
    category_id SERIAL PRIMARY KEY,              -- код категории номера
    name        VARCHAR(100) NOT NULL UNIQUE,    -- наименование
    description TEXT,                            -- описание
    base_price  NUMERIC(10,2) NOT NULL            -- базовая цена
);

-- Номера
-- Связи: категории_номеров 1──∞ номера

CREATE TABLE rooms (
    room_id     SERIAL PRIMARY KEY,              -- код номера
    room_number VARCHAR(20) NOT NULL UNIQUE,     -- номер комнаты
    category_id INT NOT NULL REFERENCES room_categories(category_id), -- код категории (FK)
    status      VARCHAR(30) NOT NULL DEFAULT 'доступен'
        CHECK (status IN ('доступен', 'занят', 'требует_уборки', 'заблокирован', 'на_ремонте')), -- статус
    description TEXT,                            -- описание
    updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP -- дата обновления
);

-- Тарифы
-- Связи: категории_номеров 1──∞ тарифы

CREATE TABLE tariffs (
    tariff_id     SERIAL PRIMARY KEY,            -- код тарифа
    price_per_day NUMERIC(10,2) NOT NULL,        -- цена за сутки
    start_date    DATE NOT NULL,                 -- дата начала
    end_date      DATE NOT NULL,                 -- дата окончания
    is_active     BOOLEAN NOT NULL DEFAULT TRUE, -- активен
    category_id   INT NOT NULL REFERENCES room_categories(category_id), -- код категории (FK)
    CONSTRAINT tariffs_dates_ok CHECK (end_date > start_date)
);

-- Промокоды
-- Связи: категории_номеров 1──∞ промокоды

CREATE TABLE promo_codes (
    promo_id       SERIAL PRIMARY KEY,           -- код промокода
    code           VARCHAR(50) NOT NULL UNIQUE,  -- код акции
    discount_type  VARCHAR(20) NOT NULL
        CHECK (discount_type IN ('процент', 'фикс')), -- тип скидки
    discount_value NUMERIC(10,2) NOT NULL,       -- значение скидки
    start_date     DATE NOT NULL,                -- дата начала
    end_date       DATE NOT NULL,                -- дата окончания
    usage_limit    INT NOT NULL DEFAULT 1,       -- лимит использования
    times_used     INT NOT NULL DEFAULT 0,       -- использовано раз
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,-- активен
    created_by     INT REFERENCES system_users(user_id), -- создан кем (FK)
    category_id    INT REFERENCES room_categories(category_id), -- применим к категории (FK)
    CONSTRAINT promo_dates_ok CHECK (end_date >= start_date)
);

-- Бронирования
-- Связи: гости 1──∞ бронирования

CREATE TABLE bookings (
    booking_id     SERIAL PRIMARY KEY,           -- код бронирования
    booking_number VARCHAR(30) NOT NULL UNIQUE,  -- номер бронирования
    check_in_date  DATE NOT NULL,                -- дата заезда
    check_out_date DATE NOT NULL,                -- дата выезда
    room_id        INT NOT NULL REFERENCES rooms(room_id), -- код номера (FK)
    guest_id       INT NOT NULL REFERENCES guests(guest_id), -- код гостя (FK)
    guest_count    INT NOT NULL DEFAULT 1,       -- количество гостей
    user_id        INT REFERENCES system_users(user_id), -- кто оформил (FK)
    status         VARCHAR(30) NOT NULL DEFAULT 'ожидает'
        CHECK (status IN (
            'ожидает', 'подтверждена', 'заселён', 'выселен',
            'закрыта', 'отменена', 'гость_не_явился'
        )),                                      -- статус брони
    price          NUMERIC(10,2) NOT NULL,       -- цена
    promo_id       INT REFERENCES promo_codes(promo_id), -- код промокода (FK)
    currency       VARCHAR(10) NOT NULL DEFAULT 'RUB', -- валюта
    created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, -- время создания
    CONSTRAINT bookings_dates_ok CHECK (check_out_date > check_in_date)
);

-- Проживающие в брони
-- Связи: бронирования 1──∞ проживающие

CREATE TABLE booking_residents (
    resident_id SERIAL PRIMARY KEY,              -- код проживающего
    booking_id  INT NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE, -- код брони (FK)
    last_name   VARCHAR(100) NOT NULL,           -- фамилия
    first_name  VARCHAR(100) NOT NULL,           -- имя
    middle_name VARCHAR(100),                    -- отчество
    passport    VARCHAR(50) NOT NULL,            -- паспорт
    phone       VARCHAR(30),                     -- телефон
    is_primary  BOOLEAN NOT NULL DEFAULT FALSE   -- основной гость
);

-- Проживания
-- Связи: бронирования 1──1 проживания

CREATE TABLE stays (
    stay_id          SERIAL PRIMARY KEY,         -- код проживания
    actual_check_in  TIMESTAMP,                  -- фактический заезд
    actual_check_out TIMESTAMP,                  -- фактический выезд
    user_id          INT NOT NULL REFERENCES system_users(user_id), -- кто заселил (FK)
    key_issued       BOOLEAN NOT NULL DEFAULT FALSE, -- ключ выдан
    key_issue_date   TIMESTAMP,                  -- дата выдачи ключа
    booking_id       INT NOT NULL UNIQUE REFERENCES bookings(booking_id) -- код брони (FK, 1:1)
);

-- Платежи
-- Связи: бронирования 1──∞ платежи

CREATE TABLE payments (
    payment_id     SERIAL PRIMARY KEY,           -- код платежа
    amount         NUMERIC(10,2) NOT NULL,       -- сумма
    payment_date   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, -- дата платежа
    method         VARCHAR(20) NOT NULL
        CHECK (method IN ('наличные', 'карта', 'СБП', 'онлайн')), -- способ оплаты
    type           VARCHAR(20) NOT NULL
        CHECK (type IN ('предоплата', 'полная', 'частичная', 'возврат')), -- тип платежа
    booking_id     INT NOT NULL REFERENCES bookings(booking_id), -- код бронирования (FK)
    transaction_id VARCHAR(100)                  -- идентификатор транзакции
);

-- Согласия
-- Связи: бронирования 1──∞ согласия

CREATE TABLE consents (
    consent_id  SERIAL PRIMARY KEY,              -- код согласия
    rules_text  TEXT NOT NULL,                   -- текст правил
    signed_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, -- время подписания
    booking_id  INT NOT NULL REFERENCES bookings(booking_id), -- код бронирования (FK)
    guest_id    INT NOT NULL REFERENCES guests(guest_id)      -- код гостя (FK)
);

-- Отзывы
-- Связи: бронирования 1──∞ отзывы

CREATE TABLE reviews (
    review_id  SERIAL PRIMARY KEY,               -- код отзыва
    booking_id INT NOT NULL REFERENCES bookings(booking_id), -- код бронирования (FK)
    guest_id   INT NOT NULL REFERENCES guests(guest_id),     -- код гостя (FK)
    rating     INT NOT NULL CHECK (rating BETWEEN 1 AND 5),  -- оценка
    comment    TEXT,                             -- комментарий
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP -- дата отзыва
);

-- Склад
-- Связи: склад 1──∞ журнал_обслуживания

CREATE TABLE warehouse (
    item_id           SERIAL PRIMARY KEY,        -- код склада
    name              VARCHAR(150) NOT NULL,     -- наименование
    category          VARCHAR(50) NOT NULL,      -- категория
    stock_quantity    INT NOT NULL DEFAULT 0,    -- количество на складе
    unit              VARCHAR(20) NOT NULL,      -- единица измерения
    min_stock         INT NOT NULL DEFAULT 0,    -- минимальный остаток
    last_restock_date DATE                       -- дата последнего пополнения
);

-- Журнал обслуживания
-- Связи: номера 1──∞ журнал_обслуживания

CREATE TABLE maintenance_logs (
    log_id        SERIAL PRIMARY KEY,            -- код журнала обслуживания
    record_type   VARCHAR(30) NOT NULL
        CHECK (record_type IN ('уборка', 'заявка_на_ремонт', 'ежедневная_уборка')), -- тип записи
    entry_date    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, -- дата записи
    room_id       INT NOT NULL REFERENCES rooms(room_id),       -- код номера (FK)
    user_id       INT NOT NULL REFERENCES system_users(user_id),-- сотрудник (FK)
    description   TEXT,                          -- описание
    status        VARCHAR(30) NOT NULL DEFAULT 'открыта'
        CHECK (status IN ('открыта', 'в_работе', 'выполнена', 'отменена')), -- статус
    item_id       INT REFERENCES warehouse(item_id), -- код склада (FK)
    quantity_used INT DEFAULT 0                  -- количество списано
);

-- Резервные копии
-- Связи: пользователи_системы 1──∞ резервные_копии

CREATE TABLE backups (
    backup_id      SERIAL PRIMARY KEY,           -- код резервной копии
    backup_date    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, -- дата копирования
    backup_type    VARCHAR(20) NOT NULL
        CHECK (backup_type IN ('полная', 'дифференциальная', 'журнальная')), -- тип копии
    status         VARCHAR(20) NOT NULL
        CHECK (status IN ('успех', 'ошибка', 'в_процессе')), -- статус
    file_size      BIGINT,                       -- размер файла
    file_path      VARCHAR(500),                 -- путь к файлу
    user_id        INT NOT NULL REFERENCES system_users(user_id), -- кто создал (FK)
    retention_days INT NOT NULL DEFAULT 30       -- срок хранения дней
);

-- Журнал аудита
-- Связи: пользователи_системы 1──∞ журнал_аудита

CREATE TABLE audit_log (
    audit_id       SERIAL PRIMARY KEY,           -- код журнала аудита
    user_id        INT NOT NULL REFERENCES system_users(user_id), -- кто сделал (FK)
    backup_id      INT REFERENCES backups(backup_id), -- код резервной копии (FK, NULL)
    action_date    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, -- дата действия
    operation_type VARCHAR(50) NOT NULL,         -- тип операции
    object_name    VARCHAR(100) NOT NULL,        -- название объекта
    old_value      TEXT,                         -- старое значение
    new_value      TEXT,                         -- новое значение
    ip_address     VARCHAR(45)                   -- IP-адрес
);

-- Индексы
CREATE INDEX idx_rooms_status ON rooms(status);
CREATE INDEX idx_rooms_category ON rooms(category_id);
CREATE INDEX idx_bookings_room ON bookings(room_id);
CREATE INDEX idx_bookings_guest ON bookings(guest_id);
CREATE INDEX idx_bookings_dates ON bookings(check_in_date, check_out_date);
CREATE INDEX idx_bookings_status ON bookings(status);
CREATE INDEX idx_payments_booking ON payments(booking_id);
CREATE INDEX idx_maintenance_room ON maintenance_logs(room_id);
CREATE INDEX idx_audit_user ON audit_log(user_id);
CREATE INDEX idx_audit_date ON audit_log(action_date);


INSERT INTO roles (name, description) VALUES
('Администратор системы', 'Настройка базы данных на сервере, настройка ролей пользователей, назначение ролей пользователям, создание резервных копий (бэкапов) и настройка правил резервного копирования, восстановление данных из резервных копий, создание архивных копий, очистка базы данных от устаревших данных, предоставление доступа к историческим и обновлённым данным, просмотр и анализ журнала действий пользователей, настройка алгоритмов защиты данных и правил безопасности, получение данных о скорости чтения/записи/запросов к БД.'),
('Администратор отеля',   'Управление номерным фондом и финансами: номера и категории, статусы, тарифы и сезоны цен; акции и промокоды; контроль задолженностей, кассовые и финансовые отчёты, возвраты и перерасчёты, отчёты по промокодам, экспорт для бухгалтерии; поиск и отбор по реестрам.'),
('Администратор ресепшена','Работа на ресепшене: приём гостей, заселение и выселение, оформление бронирований (ФИО, паспорт, контакты проживающих), выдача ключей, промокоды, приём оплат (наличные, карта, СБП), лист заездов/выездов, отчёты по броням; поиск по ФИО, датам, статусам, номерам, телефонам.'),
('Горничная',             'Уборка после выселения и ежедневная уборка, контроль поломок, заявки на ремонт, смена статуса с требует_уборки на доступен, учёт расходников на складе, отчёт об уборках за смену; поиск по номерам, статусам и датам.'),
('Гость',                 'Личный кабинет: поиск и бронирование номеров, онлайн-оплата, инструктаж о правилах проживания, история броней, чеки и счета, отзывы.');

INSERT INTO room_categories (name, description, base_price) VALUES
('Стандарт',  'Уютный номер с кроватью и рабочей зоной', 8900),
('Люкс',      'Просторный номер с гостиной зоной', 14900),
('Семейный',  'Номер для семьи с двумя спальными местами', 12900),
('Делюкс',    'Премиум-номер с панорамным видом', 18900);

INSERT INTO tariffs (price_per_day, start_date, end_date, is_active, category_id) VALUES
(8900,  CURRENT_DATE - 60, CURRENT_DATE + 300, TRUE, 1),
(14900, CURRENT_DATE - 60, CURRENT_DATE + 300, TRUE, 2),
(12900, CURRENT_DATE - 60, CURRENT_DATE + 300, TRUE, 3),
(18900, CURRENT_DATE - 60, CURRENT_DATE + 300, TRUE, 4),
(10900, CURRENT_DATE + 301, CURRENT_DATE + 400, TRUE, 1),
(17900, CURRENT_DATE + 301, CURRENT_DATE + 400, TRUE, 2);

INSERT INTO rooms (room_number, category_id, status, description) VALUES
('101', 1, 'доступен',       'Стандарт, 1 этаж, вид во двор'),
('102', 1, 'занят',          'Стандарт, 1 этаж'),
('103', 1, 'требует_уборки', 'Стандарт, 1 этаж'),
('201', 2, 'доступен',       'Люкс, 2 этаж'),
('202', 2, 'занят',          'Люкс, 2 этаж, угол'),
('203', 2, 'на_ремонте',     'Люкс, 2 этаж — ремонт кондиционера'),
('301', 3, 'доступен',       'Семейный, 3 этаж'),
('302', 3, 'доступен',       'Семейный, 3 этаж'),
('401', 4, 'доступен',       'Делюкс, 4 этаж'),
('402', 4, 'заблокирован',   'Делюкс временно снят с продажи');

INSERT INTO warehouse (name, category, stock_quantity, unit, min_stock, last_restock_date) VALUES
('Постельное бельё',     'бельё',       40, 'компл', 10, CURRENT_DATE - 5),
('Полотенца банные',     'бельё',       60, 'шт',    15, CURRENT_DATE - 5),
('Моющее средство',      'мойка',       25, 'л',      5, CURRENT_DATE - 2),
('Средство для стёкол',  'мойка',       12, 'л',      3, CURRENT_DATE - 2),
('Губки и салфетки',     'расходники', 100, 'шт',    20, CURRENT_DATE - 1),
('Мешки для мусора',     'расходники',  80, 'шт',    25, CURRENT_DATE - 1);
