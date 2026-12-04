-- Проверочные тесты логики базы. При ошибке выполнение останавливается.
-- Ниже: проверка свободности номера, расчёта цены и скидки по промокоду.

DO $$
DECLARE
    v_ok BOOLEAN;
    v_price NUMERIC;
    v_base NUMERIC;
    v_disc NUMERIC;
    v_item INT;
    v_before INT;
BEGIN
    -- Тест 1. Заблокированный номер 402 не должен считаться свободным.
    RAISE NOTICE '=== TEST 1: fn_is_room_available — заблокированный номер ===';
    SELECT fn_is_room_available(
        (SELECT room_id FROM rooms WHERE room_number = '402'),
        CURRENT_DATE + 30,
        CURRENT_DATE + 32,
        NULL
    ) INTO v_ok;
    IF v_ok THEN
        RAISE EXCEPTION 'FAIL: заблокированный 402 не должен быть доступен';
    END IF;
    RAISE NOTICE 'PASS: 402 недоступен';

    -- Тест 2. Цена бронирования должна получиться больше нуля.
    RAISE NOTICE '=== TEST 2: fn_calc_booking_price — положительная цена ===';
    SELECT fn_calc_booking_price(
        (SELECT room_id FROM rooms WHERE room_number = '101'),
        CURRENT_DATE + 40,
        CURRENT_DATE + 42,
        NULL
    ) INTO v_price;
    IF v_price IS NULL OR v_price <= 0 THEN
        RAISE EXCEPTION 'FAIL: цена брони должна быть > 0, получено %', v_price;
    END IF;
    RAISE NOTICE 'PASS: цена = %', v_price;

    -- Тест 3. Промокод EARTH30 должен уменьшить цену по сравнению с ценой без него.
    RAISE NOTICE '=== TEST 3: fn_calc_booking_price — промо EARTH30 уменьшает цену ===';
    SELECT fn_calc_booking_price(
        (SELECT room_id FROM rooms WHERE room_number = '101'),
        CURRENT_DATE + 50,
        CURRENT_DATE + 53,
        NULL
    ) INTO v_base;
    SELECT fn_calc_booking_price(
        (SELECT room_id FROM rooms WHERE room_number = '101'),
        CURRENT_DATE + 50,
        CURRENT_DATE + 53,
        'EARTH30'
    ) INTO v_disc;
    IF v_disc >= v_base THEN
        RAISE EXCEPTION 'FAIL: промо должно уменьшить цену (% >= %)', v_disc, v_base;
    END IF;
    RAISE NOTICE 'PASS: без промо % → с EARTH30 %', v_base, v_disc;

    -- Тест 4. Берём позицию склада и запоминаем остаток до попытки списания.
    RAISE NOTICE '=== TEST 4: транзакция склада — откат при нехватке ===';
    SELECT item_id, stock_quantity INTO v_item, v_before
    FROM warehouse ORDER BY item_id LIMIT 1;

    -- Пытаемся списать больше, чем есть: должна быть ошибка, остаток не меняется.
    BEGIN
        PERFORM fn_warehouse_consume(v_item, v_before + 1000);
        RAISE EXCEPTION 'FAIL: ожидался откат при нехватке склада';
    EXCEPTION
        WHEN OTHERS THEN
            IF SQLERRM NOT LIKE '%Недостаточно%' AND SQLERRM NOT LIKE '%не может быть отрицательным%' THEN
                RAISE EXCEPTION 'FAIL: неожиданная ошибка: %', SQLERRM;
            END IF;
            RAISE NOTICE 'PASS: откат при нехватке (% )', SQLERRM;
    END;

    IF (SELECT stock_quantity FROM warehouse WHERE item_id = v_item) <> v_before THEN
        RAISE EXCEPTION 'FAIL: остаток склада изменился после отката';
    END IF;
    RAISE NOTICE 'PASS: остаток склада не изменился (%)', v_before;

    -- Тест 5. Все представления открываются без ошибки.
    RAISE NOTICE '=== TEST 5: представления существуют и отдают строки ===';
    PERFORM 1 FROM v_room_availability LIMIT 1;
    PERFORM 1 FROM v_active_bookings LIMIT 1;
    PERFORM 1 FROM v_revenue_today;
    PERFORM 1 FROM v_open_maintenance LIMIT 1;
    RAISE NOTICE 'PASS: представления доступны';

    RAISE NOTICE '=== ВСЕ SQL UNIT-ТЕСТЫ ПРОЙДЕНЫ ===';
END;
$$;
