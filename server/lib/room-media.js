/**
 * У каждого номера своё уникальное фото (без повторов и без дублей файлов).
 * Описание в БД должно соответствовать кадру.
 */
const ROOM_PHOTO_BY_NUMBER = {
  '101': 'room-alt-4',
  '102': 'room-u1',
  '103': 'room-u7',
  '201': 'room-alt-2',
  '202': 'room-alt-3',
  '203': 'room-u5',
  '301': 'room-u2',
  '302': 'room-u4',
  '401': 'room-alt-1',
  '402': 'room-u6'
};

const ROOM_PHOTO_CODES = [...new Set(Object.values(ROOM_PHOTO_BY_NUMBER))];

function roomPhotoCode(room) {
  const num = String(room && room.room_number != null ? room.room_number : '').trim();
  if (ROOM_PHOTO_BY_NUMBER[num]) return ROOM_PHOTO_BY_NUMBER[num];
  const id = Number(room && room.room_id) || 0;
  return ROOM_PHOTO_CODES[Math.abs(id) % ROOM_PHOTO_CODES.length];
}

function withRoomPhoto(room) {
  if (!room) return room;
  return { ...room, image_code: roomPhotoCode(room) };
}

module.exports = { ROOM_PHOTO_BY_NUMBER, ROOM_PHOTO_CODES, roomPhotoCode, withRoomPhoto };
