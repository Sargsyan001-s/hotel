/**
 * Welcome-набор по тарифу/категории — ставится автоматически при заезде.
 * Горничная получает задачу; позиции склада списываются по возможности.
 * Всё включено в тариф (price = 0), гость не выбирает вручную.
 */

const PACKAGE_BY_CATEGORY = {
  стандарт: [
    { code: 'WELCOME_JUICE', warehouse: 'Соки ассорти' },
    { code: 'WELCOME_COFFEE', warehouse: 'Кофе в порциях' },
    { code: 'MINIFRIDGE', warehouse: null }
  ],
  люкс: [
    { code: 'WELCOME_WINE', warehouse: 'Вино welcome' },
    { code: 'WELCOME_JUICE', warehouse: 'Соки ассорти' },
    { code: 'WELCOME_COFFEE', warehouse: 'Кофе в порциях' },
    { code: 'MINIFRIDGE', warehouse: null }
  ],
  семейный: [
    { code: 'WELCOME_JUICE', warehouse: 'Соки ассорти' },
    { code: 'WELCOME_COFFEE', warehouse: 'Кофе в порциях' },
    { code: 'KIDS_SNACK', warehouse: 'Детские снеки' },
    { code: 'MINIFRIDGE', warehouse: null }
  ],
  делюкс: [
    { code: 'WELCOME_WINE', warehouse: 'Вино welcome' },
    { code: 'WELCOME_JUICE', warehouse: 'Соки ассорти' },
    { code: 'WELCOME_COFFEE', warehouse: 'Кофе в порциях' },
    { code: 'PREMIUM_MINIBAR', warehouse: 'Мини-бар премиум' },
    { code: 'MINIFRIDGE', warehouse: null }
  ]
};

const SERVICE_DEFS = [
  {
    code: 'WELCOME_JUICE',
    name: 'Соки в номер',
    description: 'Ассорти соков при заезде · включено в тариф',
    price: 0
  },
  {
    code: 'WELCOME_COFFEE',
    name: 'Кофе в номер',
    description: 'Порционный кофе при заезде · включено в тариф',
    price: 0
  },
  {
    code: 'WELCOME_WINE',
    name: 'Вино welcome',
    description: 'Бутылка вина при заезде · по тарифу Люкс/Делюкс',
    price: 0
  },
  {
    code: 'KIDS_SNACK',
    name: 'Детский набор',
    description: 'Снеки для детей · семейный тариф',
    price: 0
  },
  {
    code: 'MINIFRIDGE',
    name: 'Мини-холодильник',
    description: 'Бесплатно по тарифу · уже в номере',
    price: 0
  },
  {
    code: 'PREMIUM_MINIBAR',
    name: 'Мини-бар премиум',
    description: 'Наполнение мини-бара · Делюкс · включено в тариф',
    price: 0
  }
];

const WAREHOUSE_DEFS = [
  { name: 'Соки ассорти', category: 'минибар', stock_quantity: 40, unit: 'шт', min_stock: 8 },
  { name: 'Кофе в порциях', category: 'минибар', stock_quantity: 60, unit: 'шт', min_stock: 12 },
  { name: 'Вино welcome', category: 'минибар', stock_quantity: 24, unit: 'бут', min_stock: 6 },
  { name: 'Детские снеки', category: 'минибар', stock_quantity: 30, unit: 'наб', min_stock: 6 },
  { name: 'Мини-бар премиум', category: 'минибар', stock_quantity: 20, unit: 'наб', min_stock: 4 }
];

function packageForCategory(categoryName) {
  const key = String(categoryName || '')
    .trim()
    .toLowerCase();
  return PACKAGE_BY_CATEGORY[key] || PACKAGE_BY_CATEGORY.стандарт;
}

function previewForCategory(categoryName) {
  const pack = packageForCategory(categoryName);
  const byCode = Object.fromEntries(SERVICE_DEFS.map((s) => [s.code, s]));
  return pack.map((item) => byCode[item.code]).filter(Boolean);
}

async function ensureAmenityCatalog(client) {
  for (const s of SERVICE_DEFS) {
    await client.query(
      `INSERT INTO special_services (code, name, description, price, is_active)
       VALUES ($1::varchar, $2::varchar, $3::text, $4::numeric, TRUE)
       ON CONFLICT (code) DO UPDATE
       SET name = EXCLUDED.name,
           description = EXCLUDED.description,
           price = EXCLUDED.price,
           is_active = TRUE`,
      [s.code, s.name, s.description, s.price]
    );
  }
  // Платные услуги для ручного заказа при брони / в кабинете (оплата при заселении)
  const paidExtras = [
    {
      code: 'EXTRA_WINE',
      name: 'Доп. вино',
      description: 'Ещё одна бутылка к welcome-набору',
      price: 3200
    },
    {
      code: 'EXTRA_JUICE',
      name: 'Доп. соки',
      description: 'Дополнительный набор соков в номер',
      price: 1200
    },
    {
      code: 'LATE_OUT',
      name: 'Поздний выезд',
      description: 'Выезд до 16:00',
      price: 3500
    },
    {
      code: 'TRANSFER',
      name: 'Трансфер',
      description: 'Встреча и трансфер до отеля',
      price: 4500
    }
  ];
  for (const s of paidExtras) {
    await client.query(
      `INSERT INTO special_services (code, name, description, price, is_active)
       VALUES ($1::varchar, $2::varchar, $3::text, $4::numeric, TRUE)
       ON CONFLICT (code) DO UPDATE
       SET name = EXCLUDED.name,
           description = EXCLUDED.description,
           price = EXCLUDED.price,
           is_active = TRUE`,
      [s.code, s.name, s.description, s.price]
    );
  }
  await client.query(
    `UPDATE special_services SET is_active = FALSE WHERE code = 'BREAKFAST'`
  );
  for (const w of WAREHOUSE_DEFS) {
    await client.query(
      `INSERT INTO warehouse (name, category, stock_quantity, unit, min_stock, last_restock_date)
       SELECT $1::varchar, $2::varchar, $3::int, $4::varchar, $5::int, CURRENT_DATE
       WHERE NOT EXISTS (SELECT 1 FROM warehouse WHERE name = $1::varchar)`,
      [w.name, w.category, w.stock_quantity, w.unit, w.min_stock]
    );
  }
}

/**
 * При заезде: привязать бесплатные услуги к брони + задача горничной + списание склада.
 */
async function applyWelcomeOnCheckIn(client, { bookingId, roomId, categoryName, userId }) {
  await ensureAmenityCatalog(client);
  const pack = packageForCategory(categoryName);
  const codes = pack.map((p) => p.code);

  const { rows: services } = await client.query(
    `SELECT service_id, code, name
     FROM special_services
     WHERE code = ANY($1::text[]) AND is_active = TRUE`,
    [codes]
  );
  const byCode = Object.fromEntries(services.map((s) => [s.code, s]));

  const attached = [];
  for (const item of pack) {
    const svc = byCode[item.code];
    if (!svc) continue;
    await client.query(
      `INSERT INTO booking_services (booking_id, service_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [bookingId, svc.service_id]
    );
    attached.push(svc.name);
  }

  const stockNotes = [];
  for (const item of pack) {
    if (!item.warehouse) continue;
    const { rows: wh } = await client.query(
      `SELECT item_id, name, stock_quantity FROM warehouse WHERE name = $1 LIMIT 1`,
      [item.warehouse]
    );
    if (!wh[0]) continue;
    if (Number(wh[0].stock_quantity) >= 1) {
      await client.query(
        `UPDATE warehouse SET stock_quantity = stock_quantity - 1 WHERE item_id = $1`,
        [wh[0].item_id]
      );
      stockNotes.push(`${wh[0].name} −1`);
      await client.query(
        `INSERT INTO maintenance_logs
           (record_type, room_id, user_id, description, status, item_id, quantity_used)
         VALUES ('ежедневная_уборка', $1, $2, $3, 'открыта', $4, 1)`,
        [
          roomId,
          userId,
          `Welcome-набор · выдать: ${byCode[item.code]?.name || item.code}`,
          wh[0].item_id
        ]
      );
    } else {
      stockNotes.push(`${wh[0].name}: нет на складе`);
      await client.query(
        `INSERT INTO maintenance_logs
           (record_type, room_id, user_id, description, status, item_id, quantity_used)
         VALUES ('ежедневная_уборка', $1, $2, $3, 'открыта', NULL, 0)`,
        [
          roomId,
          userId,
          `Welcome-набор · не хватает на складе: ${wh[0].name}. Доложить ресепшену.`
        ]
      );
    }
  }

  // Мини-холодильник — без склада, одна общая задача-напоминание
  if (pack.some((p) => p.code === 'MINIFRIDGE')) {
    await client.query(
      `INSERT INTO maintenance_logs
         (record_type, room_id, user_id, description, status, quantity_used)
       VALUES ('ежедневная_уборка', $1, $2, $3, 'открыта', 0)`,
      [
        roomId,
        userId,
        `Проверить мини-холодильник и разложить welcome: ${attached.join(', ') || 'по тарифу'}`
      ]
    );
  }

  return { attached, stockNotes, packageLabel: categoryName || 'Стандарт' };
}

module.exports = {
  PACKAGE_BY_CATEGORY,
  SERVICE_DEFS,
  previewForCategory,
  ensureAmenityCatalog,
  applyWelcomeOnCheckIn,
  packageForCategory
};
