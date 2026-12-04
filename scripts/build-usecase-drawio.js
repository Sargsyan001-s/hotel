/**
 * Генератор UML Use Case (draw.io) для отеля Life on Earth
 * Запуск: node scripts/build-usecase-drawio.js
 */
const fs = require('fs');
const path = require('path');

const actorStyle =
  'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;fontFamily=Times New Roman;fontSize=12;';
const ucStyle =
  'ellipse;whiteSpace=wrap;html=1;fontFamily=Times New Roman;fontSize=12;spacing=2;';
const edgeStyle = 'endArrow=none;html=1;rounded=0;fontFamily=Times New Roman;strokeWidth=1;';

let seq = 2;
const cells = [];
const nid = () => `n${seq++}`;

function actor(name, x, y) {
  const id = nid();
  cells.push({ id, type: 'actor', value: name, x, y, w: 40, h: 70 });
  return id;
}

function uc(name, x, y, w = 150, h = 56) {
  const id = nid();
  cells.push({ id, type: 'uc', value: name, x, y, w, h });
  return id;
}

function link(source, target) {
  const id = nid();
  cells.push({ id, type: 'edge', source, target });
  return id;
}

function br(s) {
  return String(s).replace(/\n/g, '&lt;br&gt;');
}

// Общий прецедент
const auth = uc('Авторизоваться', 1180, 980, 140, 70);

// ===== Гость =====
const guest = actor('Гость', 60, 420);
[
  uc('Зарегистрироваться', 260, 180),
  uc('Просмотреть номера\nи наличие', 260, 260),
  uc('Забронировать номер', 260, 340),
  uc('Просмотреть\nличный кабинет', 260, 420),
  uc('Изменить пароль', 260, 500),
  uc('Отменить\nсвоё бронирование', 260, 580),
  uc('Добавить проживающих', 260, 660),
  uc('Заказать\nдоп. услуги', 260, 740),
  uc('Оставить отзыв', 480, 300),
  uc('Поставить лайк\nотзыву', 480, 380),
  uc('Просмотреть\nсвои бронирования', 480, 460)
].forEach((u) => link(guest, u));
link(guest, auth);

// ===== Администратор ресепшена =====
const reception = actor('Администратор\nресепшена', 60, 1100);
[
  uc('Просмотреть\nбронирования', 260, 900),
  uc('Оформить заезд', 260, 980),
  uc('Оформить выезд', 260, 1060),
  uc('Отменить\nбронирование гостя', 260, 1140),
  uc('Создать карточку\nгостя', 480, 900),
  uc('Редактировать\nданные гостя', 480, 980),
  uc('Блокировать /\nразблокировать гостя', 480, 1060),
  uc('Просмотреть номера', 480, 1140),
  uc('Принять / просмотреть\nплатежи', 700, 980),
  uc('Просмотреть лист\nзаездов и выездов', 700, 1060)
].forEach((u) => link(reception, u));
link(reception, auth);

// ===== Горничная =====
const maid = actor('Горничная', 60, 1580);
[
  uc('Просмотреть задачи\nобслуживания', 260, 1380),
  uc('Выполнить уборку\nномера', 260, 1460),
  uc('Создать заявку\nна ремонт', 260, 1540),
  uc('Закрыть задачу\nобслуживания', 260, 1620),
  uc('Просмотреть склад\nрасходников', 480, 1460),
  uc('Пополнить склад', 480, 1540),
  uc('Автопополнение\nсклада', 480, 1620),
  uc('Просмотреть отчёт\nпо уборкам', 700, 1540)
].forEach((u) => link(maid, u));
link(maid, auth);

// ===== Администратор отеля =====
const hotel = actor('Администратор\nотеля', 2480, 700);
[
  uc('Просмотреть дашборд\nзанятости фонда', 2080, 180),
  uc('Просмотреть\nупущенную выручку', 2260, 180),
  uc('Просмотреть номера', 2080, 280),
  uc('Изменить статус\nномера', 2260, 280),
  uc('Заблокировать номер\n/ отправить в ремонт', 2080, 380),
  uc('Создать тариф', 2260, 380),
  uc('Просмотреть тарифы', 2080, 480),
  uc('Создать промокод', 2260, 480),
  uc('Просмотреть промокоды', 2080, 580),
  uc('Просмотреть платежи', 2260, 580),
  uc('Просмотреть\nфинансовые отчёты', 2080, 680),
  uc('Просмотреть\nзадолженности гостей', 2260, 680),
  uc('Выгрузить отчёт PDF', 2170, 780)
].forEach((u) => link(hotel, u));
link(hotel, auth);

// ===== Администратор системы =====
const sys = actor('Администратор\nсистемы', 1280, 1680);
[
  uc('Создать пользователя', 960, 1180),
  uc('Изменить роль\nпользователя', 1140, 1180),
  uc('Блокировать /\nразблокировать сотрудника', 1320, 1180),
  uc('Блокировать /\nразблокировать гостя', 1500, 1180),
  uc('Просмотреть список\nучётных записей', 960, 1280),
  uc('Просмотреть журнал\nаудита', 1140, 1280),
  uc('Создать резервную\nкопию', 1320, 1280),
  uc('Просмотреть\nрезервные копии', 1500, 1280),
  uc('Восстановить данные\nиз резервной копии', 960, 1380),
  uc('Настроить расписание\nрезервного копирования', 1140, 1380),
  uc('Просмотреть архив\nустаревших данных', 1320, 1380),
  uc('Архивировать / очистить\nустаревшие данные', 1500, 1380),
  uc('Настроить параметры\nбезопасности', 1050, 1480),
  uc('Просмотреть статистику\nБД и нагрузки', 1320, 1480)
].forEach((u) => link(sys, u));
link(sys, auth);

const boundary = nid();
const lines = [];
lines.push(
  '<mxfile host="app.diagrams.net" modified="2026-11-21T00:00:00.000Z" agent="Hotel-Life-on-Earth" version="22.0.0">'
);
lines.push('  <diagram name="Use Case — Life on Earth" id="loe-usecase-1">');
lines.push(
  '    <mxGraphModel dx="1400" dy="900" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="3500" pageHeight="2200" math="0" shadow="0">'
);
lines.push('      <root>');
lines.push('        <mxCell id="0" />');
lines.push('        <mxCell id="1" parent="0" />');
lines.push(
  '        <mxCell id="title1" parent="1" style="text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;fontFamily=Times New Roman;fontSize=20;fontStyle=1" value="Диаграмма вариантов использования — отель Life on Earth" vertex="1"><mxGeometry x="900" y="40" width="700" height="40" as="geometry" /></mxCell>'
);
lines.push(
  `        <mxCell id="${boundary}" parent="1" style="rounded=0;whiteSpace=wrap;html=1;fillColor=none;strokeColor=#000000;fontFamily=Times New Roman;fontSize=14;verticalAlign=top;align=center;spacingTop=8;" value="ИС «Life on Earth»" vertex="1"><mxGeometry x="200" y="120" width="2140" height="1720" as="geometry" /></mxCell>`
);

for (const c of cells) {
  if (c.type === 'actor') {
    lines.push(
      `        <mxCell id="${c.id}" parent="1" style="${actorStyle}" value="${br(c.value)}" vertex="1"><mxGeometry x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" as="geometry" /></mxCell>`
    );
  } else if (c.type === 'uc') {
    lines.push(
      `        <mxCell id="${c.id}" parent="1" style="${ucStyle}" value="${br(c.value)}" vertex="1"><mxGeometry x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" as="geometry" /></mxCell>`
    );
  } else if (c.type === 'edge') {
    lines.push(
      `        <mxCell id="${c.id}" parent="1" style="${edgeStyle}" edge="1" source="${c.source}" target="${c.target}"><mxGeometry relative="1" as="geometry" /></mxCell>`
    );
  }
}

lines.push('      </root>');
lines.push('    </mxGraphModel>');
lines.push('  </diagram>');
lines.push('</mxfile>');

const outMain = path.join('c:', 'Users', 'user', 'Desktop', 'Pain', 'Kyrcovaz', '2026.drawio');
const outDocs = path.join(__dirname, '..', 'docs', 'usecase_life_on_earth.drawio');
const xml = lines.join('\n');
fs.writeFileSync(outMain, xml, 'utf8');
fs.writeFileSync(outDocs, xml, 'utf8');
console.log('Wrote', outMain);
console.log('Wrote', outDocs);
console.log('Elements:', cells.length);
