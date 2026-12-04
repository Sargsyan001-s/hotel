(function () {
  const data = window.__cabinetCharts;
  if (!data || typeof Chart === 'undefined') return;

  const ink = '#1f1c19';
  const soft = '#4a453f';
  const gold = '#b08a4f';
  const goldDeep = '#8f6d38';
  const sand = 'rgba(176, 138, 79, 0.18)';
  const line = 'rgba(31, 28, 25, 0.1)';

  Chart.defaults.font.family = '"Manrope", "Segoe UI", sans-serif';
  Chart.defaults.color = soft;
  Chart.defaults.borderColor = line;

  const money = (v) =>
    new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(v) + ' ₽';

  const purchaseEl = document.getElementById('chart-purchases');
  if (purchaseEl && data.purchases.labels.length) {
    const ctx = purchaseEl.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 0, 280);
    gradient.addColorStop(0, 'rgba(176, 138, 79, 0.55)');
    gradient.addColorStop(1, 'rgba(176, 138, 79, 0.05)');

    new Chart(ctx, {
      type: 'bar',
      data: {
        labels: data.purchases.labels,
        datasets: [
          {
            type: 'line',
            label: 'Сумма',
            data: data.purchases.amounts,
            borderColor: goldDeep,
            backgroundColor: gradient,
            fill: true,
            tension: 0.35,
            pointRadius: 4,
            pointHoverRadius: 6,
            pointBackgroundColor: '#fffcf8',
            pointBorderColor: goldDeep,
            pointBorderWidth: 2,
            yAxisID: 'y',
            order: 1
          },
          {
            type: 'bar',
            label: 'Число оплат',
            data: data.purchases.counts,
            backgroundColor: sand,
            borderColor: gold,
            borderWidth: 1,
            borderRadius: 4,
            yAxisID: 'y1',
            order: 2,
            barPercentage: 0.45
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 900, easing: 'easeOutQuart' },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: 'rectRounded' }
          },
          tooltip: {
            backgroundColor: ink,
            titleColor: '#f6f1ea',
            bodyColor: '#f6f1ea',
            padding: 12,
            callbacks: {
              label(ctx) {
                if (ctx.dataset.yAxisID === 'y') return ` Сумма: ${money(ctx.parsed.y)}`;
                return ` Оплат: ${ctx.parsed.y}`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { maxRotation: 0, autoSkipPadding: 8 }
          },
          y: {
            position: 'left',
            beginAtZero: true,
            grid: { color: line },
            ticks: { callback: (v) => money(v) }
          },
          y1: {
            position: 'right',
            beginAtZero: true,
            grid: { drawOnChartArea: false },
            ticks: { stepSize: 1, precision: 0 }
          }
        }
      }
    });
  }

  const discountEl = document.getElementById('chart-discounts');
  if (discountEl && data.discounts.labels.length) {
    const ctx = discountEl.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 0, 280);
    gradient.addColorStop(0, 'rgba(143, 109, 56, 0.35)');
    gradient.addColorStop(1, 'rgba(143, 109, 56, 0.02)');

    new Chart(ctx, {
      type: 'line',
      data: {
        labels: data.discounts.labels,
        datasets: [
          {
            label: 'Скидка %',
            data: data.discounts.percents,
            borderColor: goldDeep,
            backgroundColor: gradient,
            fill: true,
            tension: 0.4,
            pointRadius: 5,
            pointHoverRadius: 7,
            pointBackgroundColor: gold,
            pointBorderColor: '#fffcf8',
            pointBorderWidth: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 900, easing: 'easeOutQuart' },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: ink,
            titleColor: '#f6f1ea',
            bodyColor: '#f6f1ea',
            padding: 12,
            callbacks: {
              afterLabel(ctx) {
                const i = ctx.dataIndex;
                const code = data.discounts.codes[i];
                const amount = Number((data.discounts.amounts || [])[i] || 0);
                const before = Number((data.discounts.befores || [])[i] || 0);
                const after = Number((data.discounts.afters || [])[i] || 0);
                const lines = [];
                if (code) lines.push(`Промокод: ${code}`);
                if (before) lines.push(`Без скидки: ${before.toLocaleString('ru-RU')} ₽`);
                if (amount) lines.push(`Скидка: −${amount.toLocaleString('ru-RU')} ₽`);
                if (after) lines.push(`Со скидкой: ${after.toLocaleString('ru-RU')} ₽`);
                return lines;
              },
              label(ctx) {
                return ` −${ctx.parsed.y}%`;
              }
            }
          }
        },
        scales: {
          x: { grid: { display: false } },
          y: {
            beginAtZero: true,
            suggestedMax: Math.max(40, ...data.discounts.percents) + 5,
            grid: { color: line },
            ticks: { callback: (v) => `${v}%` }
          }
        }
      }
    });
  }
})();
