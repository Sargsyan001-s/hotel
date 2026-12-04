const fs = require('fs');
const PDFDocument = require('pdfkit');

/**
 * Отчёт в PDF по ГОСТ 7.32-2017 и подпись по ГОСТ Р 7.0.97-2016:
 * А4, поля 30 / 15 / 20 / 20 мм, Times New Roman 14 пт, интервал 1,5,
 * абзац 1,25 см, «Таблица N — название», номер страницы внизу по центру.
 */

const mm = (value) => (value * 72) / 25.4;
const MARGINS = { top: mm(20), bottom: mm(20), left: mm(30), right: mm(15) };
const BODY = 14;
const TABLE = 12;
const INDENT = mm(12.5);
const LINE_GAP = 7;

const FONT = 'C:\\Windows\\Fonts\\times.ttf';
const FONT_BOLD = 'C:\\Windows\\Fonts\\timesbd.ttf';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function ruDate(value) {
  if (!value) return '—';
  if (value instanceof Date) {
    return `${pad2(value.getDate())}.${pad2(value.getMonth() + 1)}.${value.getFullYear()}`;
  }
  const text = String(value).trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
  const ru = text.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (ru) return `${ru[1]}.${ru[2]}.${ru[3]}`;
  return '—';
}

function ruDateTime(value) {
  if (!value) return '—';
  if (value instanceof Date) {
    return `${ruDate(value)} ${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
  }
  const text = String(value).trim().replace('T', ' ');
  const time = text.match(/(\d{2}):(\d{2})/);
  return time ? `${ruDate(text)} ${time[1]}:${time[2]}` : ruDate(text);
}

function todayRu() {
  const now = new Date();
  const d = String(now.getDate()).padStart(2, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${d}.${m}.${now.getFullYear()}`;
}

function money(value) {
  const num = Number(value || 0);
  const [whole, frac] = num.toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return `${grouped},${frac} руб.`;
}

function plain(value) {
  const text = String(value ?? '').replace(/_/g, ' ').trim();
  return text || '—';
}

function initialsSurname(author) {
  const initials = [author.firstName, author.middleName]
    .filter(Boolean)
    .map((part) => `${String(part).trim().charAt(0)}.`)
    .join(' ');
  return `${initials} ${author.lastName || ''}`.trim() || '—';
}

function buildReportPdf(data) {
  if (!fs.existsSync(FONT) || !fs.existsSync(FONT_BOLD)) {
    return Promise.reject(new Error('Не найден шрифт Times New Roman'));
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: MARGINS,
      bufferPages: true,
      info: {
        Title: `Отчёт за период с ${ruDate(data.from)} по ${ruDate(data.to)}`,
        Author: 'Отель «Life on Earth»',
        Creator: 'Life on Earth'
      }
    });
    doc.registerFont('TNR', FONT);
    doc.registerFont('TNR-Bold', FONT_BOLD);

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    let sectionNo = 0;
    let tableNo = 0;
    const nextSection = () => ++sectionNo;
    const nextTable = () => ++tableNo;

    const contentWidth = () => doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const bottomY = () => doc.page.height - doc.page.margins.bottom;
    const landscape = () => doc.page.width > doc.page.height;

    function addPage(layout) {
      doc.addPage({ size: 'A4', layout, margins: MARGINS });
      doc.font('TNR').fontSize(BODY).lineGap(LINE_GAP).fillColor('#000000');
    }

    function useLayout(layout) {
      const wantLandscape = layout === 'landscape';
      if (wantLandscape !== landscape()) addPage(layout);
    }

    function paragraph(text, { indent = true, bold = false, align = 'justify' } = {}) {
      doc.font(bold ? 'TNR-Bold' : 'TNR').fontSize(BODY).fillColor('#000000').lineGap(LINE_GAP);
      doc.text(text, doc.page.margins.left, doc.y, {
        width: contentWidth(),
        align,
        indent: indent ? INDENT : 0,
        lineGap: LINE_GAP
      });
    }

    function heading(text) {
      if (doc.y + mm(45) > bottomY()) addPage(landscape() ? 'landscape' : 'portrait');
      doc.moveDown(0.7);
      paragraph(text, { bold: true, align: 'left', indent: true });
      doc.moveDown(0.25);
    }

    function center(text, { bold = false, size = BODY } = {}) {
      doc.font(bold ? 'TNR-Bold' : 'TNR').fontSize(size).fillColor('#000000').lineGap(size * 0.5);
      doc.text(text, doc.page.margins.left, doc.y, {
        width: contentWidth(),
        align: 'center',
        lineGap: size * 0.5
      });
    }

    function textHeight(value, width, bold) {
      doc.font(bold ? 'TNR-Bold' : 'TNR').fontSize(TABLE);
      return Math.ceil(doc.heightOfString(String(value), { width: Math.max(8, width - 6), lineGap: 1 })) + 6;
    }

    function paintCell(x, y, w, h, value, { bold, align }) {
      doc.save();
      doc.lineWidth(0.6).strokeColor('#000000').rect(x, y, w, h).stroke();
      doc.restore();
      const cursor = doc.y;
      doc.font(bold ? 'TNR-Bold' : 'TNR').fontSize(TABLE).fillColor('#000000');
      doc.text(String(value), x + 3, y + 2, {
        width: w - 6,
        height: Math.max(8, h - 3),
        align: align || 'left',
        lineGap: 1
      });
      doc.y = cursor;
      doc.x = doc.page.margins.left;
    }

    function drawTable({ title, columns, rows, note }) {
      const number = nextTable();
      const widths = () => {
        const sum = columns.reduce((total, column) => total + column.weight, 0);
        return columns.map((column) => (column.weight / sum) * contentWidth());
      };

      const caption = (continued) => {
        doc.font('TNR').fontSize(BODY).fillColor('#000000').lineGap(LINE_GAP);
        const label = continued ? `Продолжение таблицы ${number}` : `Таблица ${number} — ${title}`;
        doc.text(label, doc.page.margins.left, doc.y, {
          width: contentWidth(),
          align: 'left',
          lineGap: LINE_GAP
        });
        doc.moveDown(0.2);
      };

      const paintHeader = (ws) => {
        const h = Math.max(...columns.map((column, index) => textHeight(column.title, ws[index], true)));
        if (doc.y + h > bottomY()) {
          addPage(landscape() ? 'landscape' : 'portrait');
          caption(true);
        }
        const y = doc.y;
        let x = doc.page.margins.left;
        columns.forEach((column, index) => {
          paintCell(x, y, ws[index], h, column.title, { bold: true, align: 'center' });
          x += ws[index];
        });
        doc.y = y + h;
        doc.x = doc.page.margins.left;
      };

      caption(false);
      let ws = widths();
      paintHeader(ws);

      if (!rows.length) {
        const h = textHeight('Нет записей за период', contentWidth(), false);
        const y = doc.y;
        paintCell(doc.page.margins.left, y, contentWidth(), h, 'Нет записей за период', {
          bold: false,
          align: 'center'
        });
        doc.y = y + h;
      } else {
        rows.forEach((row) => {
          ws = widths();
          const h = Math.max(...row.map((cell, index) => textHeight(cell, ws[index], false)));
          if (doc.y + h > bottomY()) {
            addPage(landscape() ? 'landscape' : 'portrait');
            caption(true);
            ws = widths();
            paintHeader(ws);
          }
          const y = doc.y;
          let x = doc.page.margins.left;
          row.forEach((cell, index) => {
            paintCell(x, y, ws[index], h, cell, { bold: false, align: columns[index].align });
            x += ws[index];
          });
          doc.y = y + h;
          doc.x = doc.page.margins.left;
        });
      }

      if (note) {
        doc.moveDown(0.35);
        paragraph(`Примечание — ${note}`, { indent: true, align: 'justify' });
      }
      doc.moveDown(0.45);
    }

    function signature() {
      const block = mm(38);
      if (doc.y + block > bottomY()) addPage(landscape() ? 'landscape' : 'portrait');
      doc.moveDown(1.2);
      const y = doc.y;
      const left = doc.page.margins.left;
      const width = contentWidth();
      const name = initialsSurname(data.author || {});
      doc.font('TNR').fontSize(BODY).fillColor('#000000').lineGap(LINE_GAP);
      doc.text(data.author?.role || 'Сотрудник', left, y, {
        width: width * 0.4,
        lineGap: LINE_GAP
      });
      const lineX = left + width * 0.46;
      const lineW = width * 0.16;
      doc.moveTo(lineX, y + 14).lineTo(lineX + lineW, y + 14).lineWidth(0.7).strokeColor('#000000').stroke();
      doc.font('TNR').fontSize(BODY).text(name, left + width * 0.64, y, {
        width: width * 0.36,
        align: 'right',
        lineGap: LINE_GAP
      });
      doc.y = Math.max(doc.y, y + 28);
      doc.x = left;
      doc.text(todayRu(), left, doc.y, { width, lineGap: LINE_GAP });
    }

    const period = `с ${ruDate(data.from)} по ${ruDate(data.to)}`;
    let subject = 'о результатах работы отеля';
    if (data.isMaid && !data.isHotel) subject = 'о выполнении работ по уборке и обслуживанию номеров';
    else if (data.isReception && !data.isHotel) subject = 'о заездах и выездах гостей';

    doc.font('TNR').fontSize(BODY).lineGap(LINE_GAP).fillColor('#000000');
    center('Отель «Life on Earth»', { bold: true });
    doc.moveDown(1.4);
    center('ОТЧЁТ', { bold: true, size: 16 });
    doc.moveDown(0.35);
    center(subject);
    center(`за период ${period}`);
    doc.moveDown(0.8);
    paragraph(`Дата составления: ${todayRu()}`, { indent: false, align: 'left' });
    doc.moveDown(0.45);
    paragraph(
      `Настоящий отчёт составлен по данным информационной системы отеля «Life on Earth» за период ${period} включительно.`
    );

    const stats = data.cleaningStats || {};
    // Уборка / ремонт — только отчёт горничной (не адм. отеля и не ресепшен)
    if (data.isMaid) {
      useLayout('portrait');
      heading(`${nextSection()} Показатели обслуживания номерного фонда`);
      drawTable({
        title: 'Показатели обслуживания номерного фонда',
        columns: [
          { title: 'Показатель', weight: 3, align: 'left' },
          { title: 'Значение', weight: 1.2, align: 'center' }
        ],
        rows: [
          ['Уборок выполнено', String(stats.cleaned ?? 0)],
          ['Заявок на ремонт', String(stats.repairs ?? 0)],
          ['Открытых задач', String(stats.open_tasks ?? 0)],
          ['Списано расходников, ед.', String(stats.materials_used ?? 0)]
        ]
      });

      useLayout('landscape');
      heading(`${nextSection()} Журнал уборки и заявок на ремонт`);
      drawTable({
        title: 'Журнал уборки и заявок на ремонт',
        columns: [
          { title: '№', weight: 0.5, align: 'center' },
          { title: 'Дата', weight: 1.5, align: 'center' },
          { title: 'Тип', weight: 1.35, align: 'left' },
          { title: 'Номер', weight: 0.7, align: 'center' },
          { title: 'Статус', weight: 1.1, align: 'left' },
          { title: 'Сотрудник', weight: 1.5, align: 'left' },
          { title: 'Расходник', weight: 1.45, align: 'left' },
          { title: 'Кол-во', weight: 0.7, align: 'center' },
          { title: 'Описание', weight: 1.5, align: 'left' }
        ],
        rows: (data.cleaning || []).map((row, index) => [
          String(index + 1),
          ruDateTime(row.entry_date),
          plain(row.record_type),
          plain(row.room_number),
          plain(row.status),
          plain(`${row.last_name || ''} ${row.first_name || ''}`),
          plain(row.item_name),
          String(row.quantity_used || 0),
          plain(row.description)
        ]),
        note: (data.cleaning || []).length >= 100 ? 'в таблицу включены последние 100 записей журнала.' : ''
      });
    }

    if (data.isHotel) {
      const finance = data.finance || {};
      useLayout('portrait');
      heading(`${nextSection()} Финансовые показатели`);
      drawTable({
        title: 'Финансовые показатели',
        columns: [
          { title: 'Показатель', weight: 3, align: 'left' },
          { title: 'Значение', weight: 1.6, align: 'right' }
        ],
        rows: [
          ['Начислено', money(finance.accrued)],
          ['Оплачено', money(finance.paid)],
          ['Возвраты', money(finance.refunds)],
          ['Средняя цена суток', money(finance.adr)],
          ['Доход на доступный номер в сутки', money(finance.revpar)]
        ]
      });

      heading(`${nextSection()} Касса по способам оплаты`);
      drawTable({
        title: 'Касса по способам оплаты',
        columns: [
          { title: 'Способ оплаты', weight: 2, align: 'left' },
          { title: 'Платежей', weight: 1, align: 'center' },
          { title: 'Сумма', weight: 1.4, align: 'right' }
        ],
        rows: (data.cash || []).map((row) => [plain(row.method), String(row.n), money(row.sum)])
      });

      useLayout('landscape');
      heading(`${nextSection()} Задолженности гостей`);
      drawTable({
        title: 'Задолженности гостей',
        columns: [
          { title: 'Бронь', weight: 1.2, align: 'left' },
          { title: 'Гость', weight: 1.8, align: 'left' },
          { title: 'Телефон', weight: 1.4, align: 'left' },
          { title: 'Цена', weight: 1.2, align: 'right' },
          { title: 'Оплачено', weight: 1.2, align: 'right' },
          { title: 'Долг', weight: 1.2, align: 'right' }
        ],
        rows: (data.debts || []).map((row) => [
          plain(row.booking_number),
          plain(`${row.last_name || ''} ${row.first_name || ''}`),
          plain(row.phone),
          money(row.price),
          money(row.paid),
          money(row.debt)
        ]),
        note: (data.debts || []).length >= 50 ? 'в таблицу включены 50 наибольших задолженностей.' : ''
      });

      heading(`${nextSection()} Применение промокодов`);
      drawTable({
        title: 'Применение промокодов',
        columns: [
          { title: 'Код', weight: 1.1, align: 'left' },
          { title: 'Скидка', weight: 1, align: 'center' },
          { title: 'Использовано', weight: 1.2, align: 'center' },
          { title: 'Броней за период', weight: 1.2, align: 'center' },
          { title: 'Сумма броней', weight: 1.4, align: 'right' },
          { title: 'Активен', weight: 0.8, align: 'center' }
        ],
        rows: (data.promos || []).map((row) => [
          plain(row.code),
          /процент|percent/i.test(String(row.discount_type || ''))
            ? `${row.discount_value} %`
            : money(row.discount_value),
          `${row.times_used} / ${row.usage_limit}`,
          String(row.bookings_in_period),
          money(row.booking_sum),
          row.is_active ? 'да' : 'нет'
        ])
      });
    }

    // Лист заездов — только ресепшен
    if (data.isReception) {
      useLayout('landscape');
      heading(`${nextSection()} Заезды и выезды`);
      drawTable({
        title: 'Заезды и выезды за период',
        columns: [
          { title: 'Бронь', weight: 1.2, align: 'left' },
          { title: 'Гость', weight: 1.6, align: 'left' },
          { title: 'Телефон', weight: 1.3, align: 'left' },
          { title: 'Номер', weight: 0.7, align: 'center' },
          { title: 'Заезд', weight: 1.1, align: 'center' },
          { title: 'Выезд', weight: 1.1, align: 'center' },
          { title: 'Статус', weight: 1.2, align: 'left' }
        ],
        rows: (data.arrivals || []).map((row) => [
          plain(row.booking_number),
          plain(`${row.last_name || ''} ${row.first_name || ''}`),
          plain(row.phone),
          plain(row.room_number),
          ruDate(row.check_in_date),
          ruDate(row.check_out_date),
          plain(row.status)
        ])
      });
    }

    signature();

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const label = String(i + 1);
      doc.font('TNR').fontSize(BODY);
      const width = doc.widthOfString(label);
      doc.text(label, (doc.page.width - width) / 2, doc.page.height - mm(12), { lineBreak: false });
    }

    doc.end();
  });
}

module.exports = { buildReportPdf };
