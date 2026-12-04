-- Дополнительные триггеры, проверка данных, склад и заезд с оплатой

-- Триггер. Пишет в журнал аудита каждый новый и изменённый платёж.
CREATE OR REPLACE FUNCTION trg_payments_audit_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- новый платёж
    IF TG_OP = 'INSERT' THEN
        INSERT INTO audit_log (user_id, operation_type, object_name, new_value)
        VALUES (
            1,
            'СОЗДАНИЕ',
            'платежи',
            format('booking_id=%s; amount=%s; method=%s; type=%s',
                   NEW.booking_id, NEW.amount, NEW.method, NEW.type)  -- что создали
        );
    -- изменение платежа
    ELSIF TG_OP = 'UPDATE' THEN
        INSERT INTO audit_log (user_id, operation_type, object_name, old_value, new_value)
        VALUES (
            1,
            'ОБНОВЛЕНИЕ',
            'платежи',
            format('amount=%s; type=%s', OLD.amount, OLD.type),           -- было
            format('amount=%s; type=%s; payment_id=%s', NEW.amount, NEW.type, NEW.payment_id)  -- стало
        );
    END IF;
    RETURN NEW;                 -- продолжить операцию
END;
$$;

DROP TRIGGER IF EXISTS trg_payments_audit ON payments;
-- после вставки/обновления платежа вызвать аудит
CREATE TRIGGER trg_payments_audit
AFTER INSERT OR UPDATE ON payments
FOR EACH ROW EXECUTE PROCEDURE trg_payments_audit_fn();

-- Триггер. Пишет в журнал аудита задачи уборки и ремонта.
CREATE OR REPLACE FUNCTION trg_maintenance_audit_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- новая задача
    IF TG_OP = 'INSERT' THEN
        INSERT INTO audit_log (user_id, operation_type, object_name, new_value)
        VALUES (
            COALESCE(NEW.user_id, 1),
            'СОЗДАНИЕ',
            'журнал_обслуживания',
            format('тип=%s; room_id=%s; статус=%s', NEW.record_type, NEW.room_id, NEW.status)
        );
    -- сменился статус задачи
    ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
        INSERT INTO audit_log (user_id, operation_type, object_name, old_value, new_value)
        VALUES (
            COALESCE(NEW.user_id, OLD.user_id, 1),
            'ОБНОВЛЕНИЕ',
            'журнал_обслуживания',
            'статус=' || OLD.status,                                    -- было
            format('статус=%s; log_id=%s', NEW.status, NEW.log_id)      -- стало
        );
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_maintenance_audit ON maintenance_logs;
-- после вставки/обновления журнала обслуживания вызвать аудит
CREATE TRIGGER trg_maintenance_audit
AFTER INSERT OR UPDATE ON maintenance_logs
FOR EACH ROW EXECUTE PROCEDURE trg_maintenance_audit_fn();

-- Триггер. Не даёт остатку на складе уйти в минус.
CREATE OR REPLACE FUNCTION trg_warehouse_no_negative_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- остаток отрицательный — запретить
    IF NEW.stock_quantity < 0 THEN
        RAISE EXCEPTION 'Остаток склада не может быть отрицательным (%): %',
            NEW.name, NEW.stock_quantity;
    END IF;
    RETURN NEW;                 -- остаток нормальный — сохранить
END;
$$;

DROP TRIGGER IF EXISTS trg_warehouse_no_negative ON warehouse;
-- перед записью остатка проверить, что не минус
CREATE TRIGGER trg_warehouse_no_negative
BEFORE INSERT OR UPDATE OF stock_quantity ON warehouse
FOR EACH ROW EXECUTE PROCEDURE trg_warehouse_no_negative_fn();

-- Триггер. Проверяет корректность промокода (скидка и лимит использования).
CREATE OR REPLACE FUNCTION trg_promo_validate_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- скидка должна быть больше нуля
    IF NEW.discount_value <= 0 THEN
        RAISE EXCEPTION 'Скидка промокода должна быть > 0';
    END IF;
    -- процент не больше 100
    IF NEW.discount_type = 'процент' AND NEW.discount_value > 100 THEN
        RAISE EXCEPTION 'Процент скидки не может превышать 100';
    END IF;
    -- лимит использований хотя бы 1
    IF NEW.usage_limit < 1 THEN
        RAISE EXCEPTION 'Лимит использования промокода должен быть >= 1';
    END IF;
    -- счётчик не может быть отрицательным
    IF NEW.times_used < 0 THEN
        RAISE EXCEPTION 'Счётчик использований не может быть < 0';
    END IF;
    RETURN NEW;                 -- данные корректны
END;
$$;

DROP TRIGGER IF EXISTS trg_promo_validate ON promo_codes;
-- перед сохранением промокода проверить поля
CREATE TRIGGER trg_promo_validate
BEFORE INSERT OR UPDATE ON promo_codes
FOR EACH ROW EXECUTE PROCEDURE trg_promo_validate_fn();

-- Триггер. Разрешает только допустимые статусы номера.
CREATE OR REPLACE FUNCTION trg_rooms_status_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- статус не из списка — ошибка
    IF NEW.status NOT IN ('доступен', 'занят', 'требует_уборки', 'заблокирован', 'на_ремонте') THEN
        RAISE EXCEPTION 'Недопустимый статус номера: %', NEW.status;
    END IF;
    RETURN NEW;                 -- статус допустим
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_status ON rooms;
-- перед сменой статуса номера проверить значение
CREATE TRIGGER trg_rooms_status
BEFORE INSERT OR UPDATE OF status ON rooms
FOR EACH ROW EXECUTE PROCEDURE trg_rooms_status_fn();

-- Функция. Списывает расходники со склада; если не хватает — откатывает операцию.
CREATE OR REPLACE FUNCTION fn_warehouse_consume(
    p_item_id INT,              -- код позиции склада
    p_qty INT                   -- сколько списать
) RETURNS INT                   -- остаток после списания
LANGUAGE plpgsql
AS $$
DECLARE
    v_left INT;                 -- остаток после списания
BEGIN
    -- количество должно быть положительным
    IF p_qty IS NULL OR p_qty <= 0 THEN
        RAISE EXCEPTION 'Количество списания должно быть > 0';
    END IF;

    -- списать только если на складе хватает
    UPDATE warehouse
    SET stock_quantity = stock_quantity - p_qty
    WHERE item_id = p_item_id
      AND stock_quantity >= p_qty
    RETURNING stock_quantity INTO v_left;

    -- не хватило — ошибка и откат
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Недостаточно расходников на складе (item_id=%)', p_item_id;
    END IF;

    RETURN v_left;              -- вернуть новый остаток
END;
$$;

-- Процедура. Заезд и оплата вместе: если оплата не прошла, отменяется и заезд.
CREATE OR REPLACE PROCEDURE sp_check_in_with_payment(
    p_booking_id INT,           -- код брони
    p_user_id INT,              -- кто заселяет
    p_amount NUMERIC,           -- сумма оплаты
    p_method VARCHAR            -- способ оплаты
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_price NUMERIC;            -- цена брони
    v_paid NUMERIC;             -- уже оплачено
BEGIN
    -- сначала заезд (при ошибке ниже откатится и он)
    CALL sp_check_in(p_booking_id, p_user_id);

    -- если передали сумму — принять платёж
    IF p_amount IS NOT NULL AND p_amount > 0 THEN
        -- цена брони
        SELECT price INTO v_price FROM bookings WHERE booking_id = p_booking_id;
        -- сколько уже заплатили (возвраты вычитаем)
        SELECT COALESCE(SUM(CASE WHEN type = 'возврат' THEN -amount ELSE amount END), 0)
          INTO v_paid
          FROM payments WHERE booking_id = p_booking_id;

        -- нельзя принять больше долга
        IF p_amount > (v_price - v_paid) + 0.01 THEN
            RAISE EXCEPTION 'Сумма оплаты больше остатка по брони';
        END IF;

        -- записать платёж
        INSERT INTO payments (amount, method, type, booking_id)
        VALUES (
            p_amount,
            COALESCE(p_method, 'наличные'),  -- способ по умолчанию
            CASE WHEN (v_paid + p_amount) >= v_price THEN 'полная' ELSE 'частичная' END,  -- тип
            p_booking_id
        );
    END IF;
END;
$$;
