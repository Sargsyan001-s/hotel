/** RBAC: роли как в жизни отеля */
const ROLES = {
  SYS: 'Администратор системы',
  HOTEL: 'Администратор отеля',
  RECEPTION: 'Администратор ресепшена',
  MAID: 'Горничная',
  GUEST: 'Гость'
};

/**
 * Разделы панели.
 * Адм. отеля — номерной фонд, тарифы, промо, финансы и отчёты по ним.
 * Ресепшен — брони, гости, заезд/выезд, приём оплат, лист заездов.
 * Горничная — обслуживание (уборка) и склад расходников.
 * Адм. системы — пользователи, аудит, бэкапы, архив, безопасность, БД.
 */
const SECTIONS = {
  dashboard: [ROLES.SYS, ROLES.HOTEL, ROLES.RECEPTION, ROLES.MAID],
  rooms: [ROLES.HOTEL, ROLES.RECEPTION],
  bookings: [ROLES.RECEPTION],
  guests: [ROLES.RECEPTION],
  tariffs: [ROLES.HOTEL],
  promos: [ROLES.HOTEL],
  payments: [ROLES.HOTEL, ROLES.RECEPTION],
  reports: [ROLES.HOTEL, ROLES.RECEPTION, ROLES.MAID],
  maintenance: [ROLES.MAID],
  warehouse: [ROLES.MAID],
  users: [ROLES.SYS],
  audit: [ROLES.SYS],
  backups: [ROLES.SYS],
  archive: [ROLES.SYS],
  security: [ROLES.SYS],
  dbstats: [ROLES.SYS]
};

/**
 * Ручная смена статусов — только адм. отеля (фонд).
 * Ресепшен: автосмена при заезде/выезде (sp_check_in / sp_check_out).
 * Горничная: уборка → «доступен».
 */
const ROOM_STATUSES = {
  [ROLES.HOTEL]: ['доступен', 'занят', 'требует_уборки', 'заблокирован', 'на_ремонте'],
  [ROLES.RECEPTION]: []
};

const HOTEL_ONLY_ROOM_STATUSES = ['заблокирован', 'на_ремонте'];

function canAccess(roleName, section) {
  const list = SECTIONS[section];
  return Boolean(list && list.includes(roleName));
}

function roomStatusesFor(roleName) {
  return ROOM_STATUSES[roleName] || [];
}

/** Ручная смена только у администратора отеля */
function canChangeRoomStatus(roleName, currentStatus, nextStatus) {
  if (roleName !== ROLES.HOTEL) return false;
  return roomStatusesFor(ROLES.HOTEL).includes(nextStatus);
}

function navForRole(roleName) {
  const items = [
    { href: '/panel', label: 'Дашборд', section: 'dashboard' },
    // Ресепшен: живая работа с гостями
    { href: '/panel/bookings', label: 'Бронирования', section: 'bookings' },
    { href: '/panel/guests', label: 'Гости', section: 'guests' },
    // Общее: номера и платежи (смысл разный по роли)
    { href: '/panel/rooms', label: 'Номера', section: 'rooms' },
    { href: '/panel/payments', label: 'Платежи', section: 'payments' },
    // Адм. отеля: фонд и маркетинг
    { href: '/panel/tariffs', label: 'Тарифы', section: 'tariffs' },
    { href: '/panel/promos', label: 'Промокоды', section: 'promos' },
    { href: '/panel/reports', label: 'Отчёты', section: 'reports' },
    // Горничная / контроль фонда
    { href: '/panel/maintenance', label: 'Обслуживание', section: 'maintenance' },
    { href: '/panel/warehouse', label: 'Склад', section: 'warehouse' },
    // Адм. системы
    { href: '/panel/users', label: 'Пользователи', section: 'users' },
    { href: '/panel/archive', label: 'Архив', section: 'archive' },
    { href: '/panel/audit', label: 'Аудит', section: 'audit' },
    { href: '/panel/backups', label: 'Резервные копии', section: 'backups' },
    { href: '/panel/security', label: 'Безопасность', section: 'security' },
    { href: '/panel/db-stats', label: 'БД и нагрузка', section: 'dbstats' }
  ];
  return items.filter((i) => canAccess(roleName, i.section));
}

module.exports = {
  ROLES,
  SECTIONS,
  ROOM_STATUSES,
  HOTEL_ONLY_ROOM_STATUSES,
  canAccess,
  roomStatusesFor,
  canChangeRoomStatus,
  navForRole
};
