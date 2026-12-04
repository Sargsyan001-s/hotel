/**
 * Функциональная схема по реальным ролям/функциям Life on Earth
 * node scripts/build-functional-schema.js
 */
const fs = require('fs');
const path = require('path');

const box =
  'rounded=0;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;fontFamily=Times New Roman;fontSize=11;align=center;verticalAlign=middle;';
const boxBold = box + 'fontStyle=1;fontSize=12;';
const edge =
  'endArrow=none;html=1;rounded=0;edgeStyle=none;strokeColor=#000000;strokeWidth=1;fontFamily=Times New Roman;';

const COL_W = 230;
const ROW_H = 34;
const GAP = 10;
const ROLE_H = 44;
const COL_GAP = 72;
const START_Y = 180;
const TITLE_Y = 20;
const AUTH_Y = 100;

const roles = [
  {
    name: 'Гость',
    fns: [
      'Зарегистрироваться',
      'Изменить пароль',
      'Просмотреть личный кабинет',
      'Просмотреть номера и наличие',
      'Отобрать номера по датам и категории',
      'Просмотреть карточку номера',
      'Применить промокод',
      'Рассчитать стоимость проживания',
      'Забронировать номер',
      'Просмотреть свои бронирования',
      'Отобрать свои бронирования',
      'Просмотреть карточку бронирования',
      'Отменить своё бронирование',
      'Добавить проживающих',
      'Удалить проживающего',
      'Заказать доп. услуги',
      'Просмотреть отзывы',
      'Оставить отзыв',
      'Удалить свой отзыв',
      'Поставить лайк отзыву',
      'Выйти из системы'
    ]
  },
  {
    name: 'Администратор ресепшена',
    fns: [
      'Просмотреть дашборд ресепшена',
      'Просмотреть бронирования',
      'Отобрать бронирования',
      'Оформить заезд',
      'Оформить выезд',
      'Отменить бронирование гостя',
      'Просмотреть гостей',
      'Создать карточку гостя',
      'Редактировать данные гостя',
      'Блокировать гостя',
      'Разблокировать гостя',
      'Просмотреть номера',
      'Просмотреть платежи',
      'Отобрать платежи',
      'Просмотреть лист заездов и выездов',
      'Просмотреть отчёты',
      'Выгрузить отчёт PDF',
      'Выйти из системы'
    ]
  },
  {
    name: 'Горничная',
    fns: [
      'Просмотреть дашборд горничной',
      'Просмотреть задачи обслуживания',
      'Выполнить уборку номера',
      'Создать заявку на ремонт',
      'Закрыть задачу обслуживания',
      'Просмотреть склад расходников',
      'Пополнить склад',
      'Автопополнение склада',
      'Просмотреть отчёт по уборкам',
      'Сформировать отчёт',
      'Выгрузить отчёт PDF',
      'Выйти из системы'
    ]
  },
  {
    name: 'Администратор отеля',
    fns: [
      'Просмотреть дашборд занятости фонда',
      'Просмотреть упущенную выручку',
      'Просмотреть номера',
      'Отобрать номера',
      'Изменить статус номера',
      'Заблокировать номер',
      'Отправить номер в ремонт',
      'Создать тариф',
      'Просмотреть тарифы',
      'Создать промокод',
      'Просмотреть промокоды',
      'Просмотреть платежи',
      'Отобрать платежи',
      'Просмотреть финансовые отчёты',
      'Просмотреть задолженности гостей',
      'Просмотреть отчёты по промокодам',
      'Отобрать отчёты по датам',
      'Сформировать отчёт',
      'Выгрузить отчёт PDF',
      'Выйти из системы'
    ]
  },
  {
    name: 'Администратор системы',
    fns: [
      'Просмотреть дашборд системы',
      'Просмотреть список учётных записей',
      'Создать пользователя',
      'Изменить роль пользователя',
      'Блокировать сотрудника',
      'Разблокировать сотрудника',
      'Блокировать гостя',
      'Разблокировать гостя',
      'Просмотреть журнал аудита',
      'Создать резервную копию',
      'Просмотреть резервные копии',
      'Восстановить данные из резервной копии',
      'Настроить расписание резервного копирования',
      'Просмотреть архив устаревших данных',
      'Архивировать устаревшие данные',
      'Очистить устаревшие данные',
      'Настроить параметры безопасности',
      'Просмотреть статистику БД и нагрузки',
      'Выйти из системы'
    ]
  }
];

let id = 1;
const nid = () => `n${id++}`;
const cells = [];

function addVertex(value, x, y, w, h, style) {
  const i = nid();
  cells.push({
    type: 'v',
    id: i,
    value,
    x,
    y,
    w,
    h,
    style
  });
  return i;
}

function addEdge(source, target, points, styleExtra = '') {
  const i = nid();
  cells.push({ type: 'e', id: i, source, target, points, styleExtra });
  return i;
}

const maxFns = Math.max(...roles.map((r) => r.fns.length));
const pageW = 40 + roles.length * (COL_W + COL_GAP) + 80;
const pageH = START_Y + ROLE_H + GAP + maxFns * (ROW_H + GAP) + 80;

const titleId = addVertex(
  'Функциональная схема программного продукта',
  (pageW - 520) / 2,
  TITLE_Y,
  520,
  56,
  boxBold.replace('fontSize=12', 'fontSize=13')
);
const authId = addVertex('Авторизация', (pageW - 180) / 2, AUTH_Y, 180, 40, boxBold);
addEdge(titleId, authId, null, 'exitX=0.5;exitY=1;entryX=0.5;entryY=0;');

const roleMeta = [];
roles.forEach((role, idx) => {
  const x = 40 + idx * (COL_W + COL_GAP);
  const cx = x + COL_W / 2;
  const spineX = x + COL_W + 18;
  const roleId = addVertex(role.name, x, START_Y, COL_W, ROLE_H, boxBold);
  // от Авторизации к роли: вниз и в сторону, без пересечения блоков
  addEdge(
    authId,
    roleId,
    [
      { x: pageW / 2, y: 165 },
      { x: cx, y: 165 }
    ],
    'exitX=0.5;exitY=1;entryX=0.5;entryY=0;'
  );

  // вертикаль СПРАВА от колонки; вход в блок справа — линии не идут через текст
  role.fns.forEach((fn, fi) => {
    const y = START_Y + ROLE_H + GAP + fi * (ROW_H + GAP);
    const midY = y + ROW_H / 2;
    const fid = addVertex(fn, x, y, COL_W, ROW_H, box);
    const dropY = START_Y + ROLE_H + 6;
    addEdge(
      roleId,
      fid,
      [
        { x: cx, y: dropY },
        { x: spineX, y: dropY },
        { x: spineX, y: midY },
        { x: x + COL_W, y: midY }
      ],
      'exitX=0.5;exitY=1;entryX=1;entryY=0.5;'
    );
  });
  roleMeta.push({ roleId });
});

const lines = [];
lines.push(
  '<mxfile host="app.diagrams.net" modified="2026-11-28T00:00:00.000Z" agent="Hotel-Life-on-Earth" version="22.0.0">'
);
lines.push('  <diagram name="Функциональная схема" id="loe-func-1">');
lines.push(
  `    <mxGraphModel dx="1400" dy="900" grid="0" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${Math.ceil(pageW)}" pageHeight="${Math.ceil(pageH)}" background="#ffffff" math="0" shadow="0">`
);
lines.push('      <root>');
lines.push('        <mxCell id="0" />');
lines.push('        <mxCell id="1" parent="0" />');

for (const c of cells) {
  if (c.type === 'v') {
    lines.push(
      `        <mxCell id="${c.id}" parent="1" style="${c.style}" value="${c.value}" vertex="1"><mxGeometry x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" as="geometry" /></mxCell>`
    );
  } else {
    const pts = (c.points || [])
      .map((p) => `              <mxPoint x="${Math.round(p.x)}" y="${Math.round(p.y)}" />`)
      .join('\n');
    const arr = pts
      ? `\n          <mxGeometry relative="1" as="geometry">\n            <Array as="points">\n${pts}\n            </Array>\n          </mxGeometry>`
      : '\n          <mxGeometry relative="1" as="geometry" />';
    const st = edge + (c.styleExtra || 'exitX=0.5;exitY=1;entryX=0.5;entryY=0;');
    lines.push(
      `        <mxCell id="${c.id}" parent="1" style="${st}" edge="1" source="${c.source}" target="${c.target}">${arr}\n        </mxCell>`
    );
  }
}

lines.push('      </root>');
lines.push('    </mxGraphModel>');
lines.push('  </diagram>');
lines.push('</mxfile>');

const xml = lines.join('\n');
const out1 = path.join('c:', 'Users', 'user', 'Desktop', 'Pain', 'Kyrcovaz', 'schema_funkcionalnaya.drawio');
const out2 = path.join(__dirname, '..', 'docs', 'schema_funkcionalnaya.drawio');
fs.writeFileSync(out1, xml, 'utf8');
fs.writeFileSync(out2, xml, 'utf8');
console.log('Saved', out1);
console.log('Saved', out2);
roles.forEach((r) => console.log(`${r.name}: ${r.fns.length} функций`));
