-- Представления, функции, процедуры и триггеры

-- Представление. Список активных бронирований: гость, номер, даты, статус.
CREATE OR REPLACE VIEW v_active_bookings AS
SELECT
    b.booking_id,                                   -- код брони
    b.booking_number,                               -- номер брони
    b.check_in_date,                                -- заезд
    b.check_out_date,                               -- выезд
    b.status,                                       -- статус
    b.price,                                        -- цена
    b.currency,                                     -- валюта
    r.room_number,                                  -- номер комнаты
    c.name AS category_name,                        -- категория
    g.last_name || ' ' || g.first_name AS guest_name, -- ФИО гостя
    g.phone AS guest_phone                          -- телефон
FROM bookings b
JOIN rooms r ON r.room_id = b.room_id               -- связать номер
JOIN room_categories c ON c.category_id = r.category_id  -- категория
JOIN guests g ON g.guest_id = b.guest_id            -- гость
WHERE b.status IN ('ожидает', 'подтверждена', 'заселён');  -- только активные

-- Представление. Все номера с категорией и ценой по текущему тарифу.
CREATE OR REPLACE VIEW v_room_availability AS
SELECT
    r.room_id,                                      -- код номера
    r.room_number,                                  -- номер комнаты
    r.status,                                       -- статус номера
    c.category_id,                                  -- код категории
    c.name AS category_name,                        -- название категории
    c.base_price,                                   -- базовая цена
    t.price_per_day AS current_tariff               -- тариф на сегодня
FROM rooms r
JOIN room_categories c ON c.category_id = r.category_id
LEFT JOIN LATERAL (
    SELECT price_per_day                            -- взять актуальный тариф
    FROM tariffs
    WHERE category_id = c.category_id
      AND is_active = TRUE
      AND CURRENT_DATE BETWEEN start_date AND end_date
    ORDER BY tariff_id DESC
    LIMIT 1
) t ON TRUE;

-- Представление. Сколько денег поступило сегодня (без возвратов).
CREATE OR REPLACE VIEW v_revenue_today AS
SELECT
    COUNT(*)::int AS payments_count,                -- число платежей
    COALESCE(SUM(amount), 0) AS total_amount        -- сумма за день
FROM payments
WHERE payment_date::date = CURRENT_DATE             -- только сегодня
  AND type <> 'возврат';                            -- без возвратов

-- Представление. Незакрытые задачи уборки и ремонта по номерам.
CREATE OR REPLACE VIEW v_open_maintenance AS
SELECT
    m.log_id,                                       -- код записи
    m.record_type,                                  -- тип (уборка/ремонт)
    m.entry_date,                                   -- дата
    m.status,                                       -- статус задачи
    m.description,                                  -- описание
    r.room_number,                                  -- номер комнаты
    u.last_name || ' ' || u.first_name AS staff_name, -- сотрудник
    w.name AS item_name,                            -- расходник
    m.quantity_used                                 -- сколько использовали
FROM maintenance_logs m
JOIN rooms r ON r.room_id = m.room_id
JOIN system_users u ON u.user_id = m.user_id
LEFT JOIN warehouse w ON w.item_id = m.item_id      -- расходник может отсутствовать
WHERE m.status IN ('открыта', 'в_работе');          -- только незакрытые

-- Функция. Проверяет, свободен ли номер на указанные даты.
CREATE OR REPLACE FUNCTION fn_is_room_available(
    p_room_id INT,              -- код номера
    p_check_in DATE,            -- дата заезда
    p_check_out DATE,           -- дата выезда
    p_exclude_booking INT DEFAULT NULL  -- бронь, которую не учитывать (при правке)
) RETURNS BOOLEAN               -- да/нет: свободен
LANGUAGE plpgsql
AS $$
DECLARE
    v_status VARCHAR(30);       -- текущий статус номера
    v_conflict INT;             -- сколько пересекающихся броней
BEGIN
    -- взять статус номера
    SELECT status INTO v_status FROM rooms WHERE room_id = p_room_id;
    -- номера нет → занят/недоступен
    IF v_status IS NULL THEN
        RETURN FALSE;
    END IF;
    -- ремонт или блок → нельзя бронировать
    IF v_status IN ('заблокирован', 'на_ремонте') THEN
        RETURN FALSE;
    END IF;

    -- посчитать чужие брони, пересекающиеся по датам
    SELECT COUNT(*) INTO v_conflict
    FROM bookings
    WHERE room_id = p_room_id
      AND status NOT IN ('отменена', 'закрыта', 'гость_не_явился', 'выселен')  -- только живые брони
      AND (p_exclude_booking IS NULL OR booking_id <> p_exclude_booking)       -- свою бронь пропускаем
      AND check_in_date < p_check_out                                          -- пересечение дат
      AND check_out_date > p_check_in;

    -- свободно, если пересечений нет
    RETURN v_conflict = 0;
END;
$$;

-- Функция. Считает стоимость проживания по тарифу и промокоду.
CREATE OR REPLACE FUNCTION fn_calc_booking_price(
    p_room_id INT,              -- код номера
    p_check_in DATE,            -- дата заезда
    p_check_out DATE,           -- дата выезда
    p_promo_code VARCHAR DEFAULT NULL  -- промокод (можно пусто)
) RETURNS NUMERIC               -- итоговая сумма
LANGUAGE plpgsql
AS $$
DECLARE
    v_category INT;             -- категория номера
    v_price_per_day NUMERIC(10,2); -- цена за сутки
    v_nights INT;               -- число ночей
    v_total NUMERIC(10,2);      -- сумма до округления
    v_promo RECORD;             -- найденный промокод
BEGIN
    -- выезд не может быть раньше или в день заезда
    IF p_check_out <= p_check_in THEN
        RAISE EXCEPTION 'Дата выезда должна быть позже даты заезда';
    END IF;

    -- узнать категорию номера
    SELECT category_id INTO v_category FROM rooms WHERE room_id = p_room_id;
    -- нет такого номера
    IF v_category IS NULL THEN
        RAISE EXCEPTION 'Номер не найден';
    END IF;

    -- взять активный тариф на дату заезда
    SELECT price_per_day INTO v_price_per_day
    FROM tariffs
    WHERE category_id = v_category          -- та же категория
      AND is_active = TRUE                  -- тариф включён
      AND p_check_in BETWEEN start_date AND end_date  -- действует в эти даты
      AND price_per_day > 0                 -- цена разумная
      AND price_per_day < 100000
    ORDER BY start_date DESC, tariff_id DESC  -- самый свежий
    LIMIT 1;

    -- тарифа нет → базовая цена категории
    IF v_price_per_day IS NULL THEN
        SELECT base_price INTO v_price_per_day
        FROM room_categories WHERE category_id = v_category;
    END IF;

    -- сколько ночей (минимум 1)
    v_nights := GREATEST(p_check_out - p_check_in, 1);
    -- сутки × ночи
    v_total := v_price_per_day * v_nights;

    -- если передан промокод — ищем и применяем
    IF p_promo_code IS NOT NULL AND LENGTH(TRIM(p_promo_code)) > 0 THEN
        SELECT * INTO v_promo
        FROM promo_codes
        WHERE UPPER(code) = UPPER(TRIM(p_promo_code))  -- код совпал
          AND is_active = TRUE                         -- промо активно
          AND CURRENT_DATE BETWEEN start_date AND end_date  -- срок не вышел
          AND times_used < usage_limit                 -- лимит не исчерпан
          AND (category_id IS NULL OR category_id = v_category);  -- для всех или этой категории

        -- промо нашлось
        IF FOUND THEN
            -- скидка процентом
            IF v_promo.discount_type = 'процент' THEN
                v_total := v_total * (1 - v_promo.discount_value / 100.0);
            ELSE
                -- скидка фиксированной суммой (не ниже нуля)
                v_total := GREATEST(v_total - v_promo.discount_value, 0);
            END IF;
        END IF;
    END IF;

    -- вернуть сумму с двумя знаками после запятой
    RETURN ROUND(v_total, 2);
END;
$$;

-- Процедуры ниже выполняются как одна транзакция: при ошибке всё откатывается.

-- Процедура. Создаёт бронирование, учитывает промокод и предоплату.
CREATE OR REPLACE PROCEDURE sp_create_booking(
    p_guest_id INT,             -- код гостя
    p_room_id INT,              -- код номера
    p_check_in DATE,            -- дата заезда
    p_check_out DATE,           -- дата выезда
    p_guest_count INT,          -- число гостей
    p_user_id INT,              -- кто оформил (сотрудник / online)
    p_promo_code VARCHAR,       -- промокод (можно пусто)
    p_prepay_amount NUMERIC,    -- сумма предоплаты
    p_payment_method VARCHAR,   -- способ оплаты
    INOUT p_booking_id INT DEFAULT NULL,       -- наружу: id созданной брони
    INOUT p_booking_number VARCHAR DEFAULT NULL -- наружу: номер брони
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_price NUMERIC(10,2);   -- итоговая цена брони
    v_promo_id INT;          -- код промокода, если есть
    v_number VARCHAR(30);    -- сгенерированный номер брони
BEGIN
    -- гостей должно быть хотя бы один
    IF p_guest_count IS NULL OR p_guest_count < 1 THEN
        RAISE EXCEPTION 'Количество гостей должно быть >= 1';
    END IF;

    -- проверить свободность номера
    IF NOT fn_is_room_available(p_room_id, p_check_in, p_check_out, NULL) THEN
        RAISE EXCEPTION 'Номер недоступен на выбранные даты';
    END IF;

    -- посчитать цену (с промо, если передали)
    v_price := fn_calc_booking_price(p_room_id, p_check_in, p_check_out, p_promo_code);

    -- найти id действующего промокода
    SELECT promo_id INTO v_promo_id
    FROM promo_codes
    WHERE p_promo_code IS NOT NULL
      AND UPPER(code) = UPPER(TRIM(p_promo_code))
      AND is_active = TRUE
      AND CURRENT_DATE BETWEEN start_date AND end_date
      AND times_used < usage_limit
    LIMIT 1;

    -- собрать уникальный номер вида LOE-дата-случайное
    v_number := 'LOE-' || TO_CHAR(NOW(), 'YYMMDDHH24MISS') || '-' ||
                LPAD((FLOOR(RANDOM() * 9000) + 1000)::INT::TEXT, 4, '0');

    -- записать бронь в таблицу
    INSERT INTO bookings (
        booking_number, check_in_date, check_out_date, room_id, guest_id,
        guest_count, user_id, status, price, promo_id, currency
    ) VALUES (
        v_number, p_check_in, p_check_out, p_room_id, p_guest_id,
        p_guest_count, p_user_id, 'подтверждена', v_price, v_promo_id, 'RUB'
    )
    -- вернуть id и номер брони наружу
    RETURNING booking_id, booking_number INTO p_booking_id, p_booking_number;

    -- отметить, что промокод использовали ещё раз
    IF v_promo_id IS NOT NULL THEN
        UPDATE promo_codes SET times_used = times_used + 1 WHERE promo_id = v_promo_id;
    END IF;

    -- если есть предоплата — записать платёж
    IF p_prepay_amount IS NOT NULL AND p_prepay_amount > 0 THEN
        -- предоплата не может быть больше цены
        IF p_prepay_amount > v_price THEN
            RAISE EXCEPTION 'Предоплата больше стоимости брони';
        END IF;
        -- добавить платёж к брони
        INSERT INTO payments (amount, method, type, booking_id)
        VALUES (
            p_prepay_amount,
            COALESCE(p_payment_method, 'онлайн'),  -- способ оплаты
            CASE WHEN p_prepay_amount >= v_price THEN 'полная' ELSE 'предоплата' END,  -- тип платежа
            p_booking_id
        );
    END IF;

EXCEPTION
    -- любая ошибка → откат всей процедуры
    WHEN OTHERS THEN
        RAISE;  -- отдать ошибку вызывающему коду
END;
$$;

-- Процедура. Оформляет заезд: статус брони, проживание, номер становится занят.
CREATE OR REPLACE PROCEDURE sp_check_in(
    p_booking_id INT,
    p_user_id INT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_status VARCHAR(30);       -- статус брони
    v_room_id INT;              -- код номера
BEGIN
    -- взять бронь и заблокировать строку до конца операции
    SELECT status, room_id INTO v_status, v_room_id
    FROM bookings WHERE booking_id = p_booking_id FOR UPDATE;

    -- брони нет
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Бронирование не найдено';
    END IF;
    -- заселить можно только из ожидания/подтверждения
    IF v_status NOT IN ('ожидает', 'подтверждена') THEN
        RAISE EXCEPTION 'Нельзя заселить бронь со статусом %', v_status;
    END IF;

    -- пометить бронь как заселённую
    UPDATE bookings SET status = 'заселён' WHERE booking_id = p_booking_id;

    -- создать или обновить запись проживания и выдать ключ
    INSERT INTO stays (actual_check_in, user_id, key_issued, key_issue_date, booking_id)
    VALUES (NOW(), p_user_id, TRUE, NOW(), p_booking_id)
    ON CONFLICT (booking_id) DO UPDATE
    SET actual_check_in = NOW(),
        user_id = EXCLUDED.user_id,
        key_issued = TRUE,
        key_issue_date = NOW();

    -- номер теперь занят
    UPDATE rooms SET status = 'занят', updated_at = NOW() WHERE room_id = v_room_id;
END;
$$;

-- Процедура. Оформляет выезд, ставит номер на уборку и создаёт задачу горничной.
CREATE OR REPLACE PROCEDURE sp_check_out(
    p_booking_id INT,           -- код брони
    p_user_id INT               -- кто оформил выезд
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_status VARCHAR(30);       -- статус брони
    v_room_id INT;              -- код номера
BEGIN
    -- взять и заблокировать бронь
    SELECT status, room_id INTO v_status, v_room_id
    FROM bookings WHERE booking_id = p_booking_id FOR UPDATE;

    -- брони нет
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Бронирование не найдено';
    END IF;
    -- выезд только если уже заселён
    IF v_status <> 'заселён' THEN
        RAISE EXCEPTION 'Выселение возможно только из статуса «заселён»';
    END IF;

    -- бронь → выселен
    UPDATE bookings SET status = 'выселен' WHERE booking_id = p_booking_id;

    -- записать фактическое время выезда
    UPDATE stays
    SET actual_check_out = NOW()
    WHERE booking_id = p_booking_id;

    -- номер ждёт уборки
    UPDATE rooms
    SET status = 'требует_уборки', updated_at = NOW()
    WHERE room_id = v_room_id;

    -- создать задачу уборки для горничной
    INSERT INTO maintenance_logs (record_type, room_id, user_id, description, status, quantity_used)
    VALUES (
        'уборка',
        v_room_id,
        p_user_id,
        'Автозадача после выезда',
        'открыта',
        0
    );
END;
$$;

-- Процедура. Отменяет бронирование, если гость ещё не заселён.
CREATE OR REPLACE PROCEDURE sp_cancel_booking(
    p_booking_id INT,           -- код брони
    p_user_id INT               -- кто отменяет
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_status VARCHAR(30);       -- текущий статус
BEGIN
    -- взять статус и заблокировать строку
    SELECT status INTO v_status FROM bookings WHERE booking_id = p_booking_id FOR UPDATE;
    -- брони нет
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Бронирование не найдено';
    END IF;
    -- уже заселён/выселен/закрыт — отменять нельзя
    IF v_status IN ('заселён', 'выселен', 'закрыта') THEN
        RAISE EXCEPTION 'Нельзя отменить бронь со статусом %', v_status;
    END IF;

    -- поставить статус «отменена»
    UPDATE bookings SET status = 'отменена' WHERE booking_id = p_booking_id;
END;
$$;

-- Процедура. Закрывает задачу уборки и возвращает номер в свободные.
CREATE OR REPLACE PROCEDURE sp_complete_cleaning(
    p_log_id INT,               -- код записи в журнале
    p_user_id INT               -- кто закрыл задачу
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_room_id INT;              -- номер комнаты
    v_item_id INT;              -- расходник (если был)
    v_qty INT;                  -- сколько списали раньше
BEGIN
    -- взять задачу уборки и заблокировать
    SELECT room_id, item_id, COALESCE(quantity_used, 0)
    INTO v_room_id, v_item_id, v_qty
    FROM maintenance_logs
    WHERE log_id = p_log_id
    FOR UPDATE;

    -- записи нет
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Запись журнала не найдена';
    END IF;

    -- отметить задачу выполненной
    UPDATE maintenance_logs
    SET status = 'выполнена', user_id = p_user_id
    WHERE log_id = p_log_id;

    -- номер снова свободен (только если ждал уборки)
    UPDATE rooms
    SET status = 'доступен', updated_at = NOW()
    WHERE room_id = v_room_id
      AND status = 'требует_уборки';
END;
$$;

-- Триггер. Пишет в журнал аудита создание брони и смену её статуса.
CREATE OR REPLACE FUNCTION trg_bookings_audit_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- смена статуса брони → запись «обновление»
    IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
        INSERT INTO audit_log (user_id, operation_type, object_name, old_value, new_value)
        VALUES (
            COALESCE(NEW.user_id, OLD.user_id, 1),  -- кто изменил
            'ОБНОВЛЕНИЕ',
            'бронирования',
            'статус=' || OLD.status,                -- было
            'статус=' || NEW.status || '; ' || NEW.booking_number  -- стало
        );
    -- новая бронь → запись «создание»
    ELSIF TG_OP = 'INSERT' THEN
        INSERT INTO audit_log (user_id, operation_type, object_name, new_value)
        VALUES (
            COALESCE(NEW.user_id, 1),
            'СОЗДАНИЕ',
            'бронирования',
            NEW.booking_number
        );
    END IF;
    -- продолжить операцию с новой строкой
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bookings_audit ON bookings;
-- после вставки/обновления брони вызвать функцию аудита
CREATE TRIGGER trg_bookings_audit
AFTER INSERT OR UPDATE ON bookings
FOR EACH ROW EXECUTE PROCEDURE trg_bookings_audit_fn();

-- Триггер. При изменении номера автоматически обновляет дату правки.
CREATE OR REPLACE FUNCTION trg_rooms_touch_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := NOW();    -- поставить текущее время правки
    RETURN NEW;                 -- сохранить изменённую строку
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_touch ON rooms;
-- перед обновлением номера вызвать функцию
CREATE TRIGGER trg_rooms_touch
BEFORE UPDATE ON rooms
FOR EACH ROW EXECUTE PROCEDURE trg_rooms_touch_fn();

-- Триггер. Если на складе остаток ниже минимума — автоматически пополняет.
CREATE OR REPLACE FUNCTION trg_warehouse_min_stock_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_target INT;               -- до какого остатка пополнить
BEGIN
    -- остаток упал до минимума или ниже
    IF NEW.stock_quantity <= NEW.min_stock THEN
        v_target := GREATEST(NEW.min_stock * 2, NEW.min_stock + 10);  -- новый остаток
        NEW.stock_quantity := v_target;           -- пополнить
        NEW.last_restock_date := CURRENT_DATE;    -- дата пополнения
        -- записать в аудит
        INSERT INTO audit_log (user_id, operation_type, object_name, old_value, new_value)
        VALUES (
            1,
            'АВТОПОПОЛНЕНИЕ',
            'склад',
            'остаток ниже минимума',
            NEW.name || ' → ' || v_target
        );
    END IF;
    RETURN NEW;                 -- сохранить строку склада
END;
$$;

DROP TRIGGER IF EXISTS trg_warehouse_min_stock ON warehouse;
-- перед сменой остатка на складе вызвать функцию
CREATE TRIGGER trg_warehouse_min_stock
BEFORE UPDATE OF stock_quantity ON warehouse
FOR EACH ROW EXECUTE PROCEDURE trg_warehouse_min_stock_fn();

-- Функция. Создаёт бронирование (тот же смысл, что процедура создания брони).
CREATE OR REPLACE FUNCTION fn_create_booking(
    p_guest_id INT,
    p_room_id INT,
    p_check_in DATE,
    p_check_out DATE,
    p_guest_count INT,
    p_user_id INT,
    p_promo_code VARCHAR,
    p_prepay_amount NUMERIC,
    p_payment_method VARCHAR
) RETURNS TABLE(out_booking_id INT, out_booking_number VARCHAR)
LANGUAGE plpgsql
AS $$
DECLARE
    v_id INT;                   -- id созданной брони
    v_num VARCHAR;              -- номер брони
BEGIN
    -- вызвать процедуру создания брони
    CALL sp_create_booking(
        p_guest_id, p_room_id, p_check_in, p_check_out, p_guest_count,
        p_user_id, p_promo_code, p_prepay_amount, p_payment_method,
        v_id, v_num
    );
    out_booking_id := v_id;     -- вернуть id
    out_booking_number := v_num; -- вернуть номер
    RETURN NEXT;                -- отдать строку результата
END;
$$;

