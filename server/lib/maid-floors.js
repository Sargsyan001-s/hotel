const { ROLES } = require('./roles');

const WEEKDAYS_RU = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

/** Этаж из номера: 101 → 1, 203 → 2, 401 → 4 */
function floorFromRoomNumber(roomNumber) {
  const n = String(roomNumber || '').replace(/\D/g, '');
  if (!n) return null;
  if (n.length >= 3) return Number(n.slice(0, -2)) || null;
  return Number(n[0]) || null;
}

/** Пн=0 … Вс=6 по Москве */
function moscowWeekdayIndex(date = new Date()) {
  const wd = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Moscow',
    weekday: 'short'
  }).format(date);
  const map = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  return map[wd] ?? 0;
}

function moscowYmdLabel(date = new Date()) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: 'numeric',
    month: 'long'
  }).format(date);
}

/**
 * Недельный график: каждый день один этаж (крутится 1→2→3→4→…).
 * У разных горничных сдвиг, чтобы в один день не все на одном этаже.
 */
function floorForDay(allFloors, dayIndex, maidIndex = 0) {
  const floors = [...new Set((allFloors || []).filter((f) => f != null))].sort((a, b) => a - b);
  if (!floors.length) return null;
  return floors[(dayIndex + maidIndex) % floors.length];
}

function weekPlanForMaid(allFloors, maidIndex, todayIndex) {
  return WEEKDAYS_RU.map((label, day) => ({
    day,
    label,
    floor: floorForDay(allFloors, day, maidIndex),
    today: day === todayIndex
  }));
}

function assignTodayFloors(maidUsers, allFloors, todayIndex) {
  const maids = [...(maidUsers || [])].sort((a, b) => a.user_id - b.user_id);
  const map = new Map();
  maids.forEach((m, i) => {
    const floor = floorForDay(allFloors, todayIndex, i);
    map.set(m.user_id, floor != null ? [floor] : []);
  });
  return map;
}

async function loadMaidShift(db, userId) {
  const { rows: maids } = await db.query(
    `SELECT u.user_id, u.last_name, u.first_name
     FROM system_users u
     JOIN roles r ON r.role_id = u.role_id
     WHERE r.name = $1 AND COALESCE(u.is_active, TRUE) = TRUE
     ORDER BY u.user_id`,
    [ROLES.MAID]
  );
  const { rows: rooms } = await db.query(
    `SELECT room_id, room_number, status FROM rooms ORDER BY room_number`
  );
  const floors = [
    ...new Set(rooms.map((r) => floorFromRoomNumber(r.room_number)).filter(Boolean))
  ].sort((a, b) => a - b);

  const todayIndex = moscowWeekdayIndex();
  const assignment = assignTodayFloors(maids, floors, todayIndex);
  const maidIndex = Math.max(
    0,
    maids.findIndex((m) => m.user_id === Number(userId))
  );
  const myFloors = assignment.get(Number(userId)) || [];
  const myFloorSet = new Set(myFloors);
  const weekPlan = weekPlanForMaid(floors, maidIndex >= 0 ? maidIndex : 0, todayIndex);

  const myRooms = rooms.filter((r) => myFloorSet.has(floorFromRoomNumber(r.room_number)));
  const todayTasks = myRooms
    .filter((r) => r.status === 'требует_уборки')
    .map((r) => ({
      ...r,
      floor: floorFromRoomNumber(r.room_number),
      task: 'уборка после выезда'
    }));

  const byFloor = {};
  myFloors.forEach((f) => {
    byFloor[f] = todayTasks.filter((t) => t.floor === f);
  });

  const team = maids.map((m, i) => ({
    user_id: m.user_id,
    name: `${m.last_name} ${m.first_name}`.trim(),
    floors: assignment.get(m.user_id) || [],
    weekPlan: weekPlanForMaid(floors, i, todayIndex),
    mine: m.user_id === Number(userId)
  }));

  const tomorrowFloor = floorForDay(floors, (todayIndex + 1) % 7, maidIndex >= 0 ? maidIndex : 0);

  return {
    myFloors,
    myRooms,
    todayTasks,
    byFloor,
    team,
    allFloors: floors,
    weekPlan,
    todayLabel: moscowYmdLabel(),
    tomorrowFloor,
    weekdayLabel: WEEKDAYS_RU[todayIndex]
  };
}

function roomOnMaidFloors(roomNumber, myFloors) {
  const floor = floorFromRoomNumber(roomNumber);
  return Boolean(floor && (myFloors || []).includes(floor));
}

module.exports = {
  floorFromRoomNumber,
  floorForDay,
  weekPlanForMaid,
  assignTodayFloors,
  loadMaidShift,
  roomOnMaidFloors,
  moscowWeekdayIndex
};
