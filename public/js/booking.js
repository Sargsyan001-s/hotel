(function () {
  const form = document.getElementById('booking-form');
  if (!form) return;

  const pricePerDay = Number(form.dataset.price) || 0;
  const roomId = (form.getAttribute('action') || '').split('/').pop();
  const list = document.getElementById('resident-list');
  const addWrap = document.getElementById('add-resident-wrap');
  const addBtn = document.getElementById('add-resident');
  const guestCountInput = document.getElementById('guest_count');
  const template = document.getElementById('resident-template');
  const checkIn = document.getElementById('check_in_date');
  const checkOut = document.getElementById('check_out_date');
  const promoInput = document.getElementById('promo_code');
  const promoApplyBtn = document.getElementById('promo-apply-btn');
  const promoHint = document.getElementById('promo-apply-hint');
  const promoTicket = document.getElementById('promo-ticket');
  const earthUsed = promoInput?.dataset.earthUsed === '1';

  const fmt = (n) => Math.round(n).toLocaleString('ru-RU') + ' ₽';
  let quoteTimer = null;

  function setPromoHint(message) {
    if (!promoHint) return;
    const text = String(message || '').trim();
    promoHint.textContent = text;
    promoHint.hidden = !text;
  }

  function markEarthTicketUsed(message) {
    if (promoTicket) {
      promoTicket.classList.add('is-used');
      promoTicket.setAttribute('aria-disabled', 'true');
      promoTicket.title = 'EARTH30 уже использован';
    }
    if (message) setPromoHint(message);
  }

  function clearBlockedPromo(message) {
    if (promoInput) {
      promoInput.value = '';
      promoInput.disabled = false;
      promoInput.focus();
    }
    if (promoApplyBtn) {
      promoApplyBtn.disabled = false;
      promoApplyBtn.textContent = 'Применить';
    }
    setPromoHint(message || 'Этот промокод недоступен — введите другой.');
  }

  function applyPromoCode(code) {
    if (!promoInput) return;
    const value = String(code || promoInput.value || '').trim();
    const normalized = value.toLocaleUpperCase('ru-RU');
    if (!normalized) {
      setPromoHint('');
      promoInput.focus();
      return;
    }
    if (normalized === 'EARTH30' && earthUsed) {
      markEarthTicketUsed('EARTH30 уже использован — введите другой промокод (например ФИКС1500).');
      promoInput.value = '';
      return;
    }
    promoInput.disabled = false;
    promoInput.value = normalized;
    if (promoApplyBtn) {
      promoApplyBtn.disabled = false;
      promoApplyBtn.textContent = 'Применить';
    }
    setPromoHint('');
    promoInput.focus();
    scheduleQuote();
  }

  // только визуально гасим билет EARTH30, чужие промокоды не трогаем
  if (earthUsed) markEarthTicketUsed();

  function isoOf(el) {
    const raw = el && el.value ? el.value : '';
    return typeof window.dateToIso === 'function' ? window.dateToIso(raw) : raw;
  }

  function parseYmd(value) {
    const iso = typeof window.dateToIso === 'function' ? window.dateToIso(value) : value;
    if (!iso) return NaN;
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }

  function nightsCount() {
    const inn = isoOf(checkIn);
    const out = isoOf(checkOut);
    if (!inn || !out) return 0;
    const n = Math.round((parseYmd(out) - parseYmd(inn)) / 86400000);
    return n > 0 ? n : 0;
  }

  function paymentMethod() {
    return form.querySelector('input[name="payment_method"]:checked')?.value || 'ONLINE';
  }

  function selectedExtras() {
    return [...form.querySelectorAll('input[name="services[]"]:checked')];
  }

  function extrasSum() {
    return selectedExtras().reduce((sum, el) => sum + (Number(el.dataset.price) || 0), 0);
  }

  function setExtrasUi(extras, checkinPay) {
    const servicesEl = document.getElementById('sum-services');
    const checkinEl = document.getElementById('sum-checkin');
    if (servicesEl) servicesEl.textContent = fmt(extras);
    if (checkinEl) checkinEl.textContent = fmt(checkinPay);
  }

  function fallbackSummary() {
    const nights = nightsCount();
    const stay = pricePerDay * nights;
    const extras = extrasSum();
    const prepRate = paymentMethod() === 'ONLINE' ? 0.3 : 0.7;
    const prepay = stay * prepRate;
    const stayBalance = stay - prepay;
    const checkinPay = stayBalance + extras;
    document.getElementById('sum-nights').textContent = nights || '—';
    document.getElementById('sum-stay').textContent = nights ? fmt(stay) : '—';
    document.getElementById('sum-discount').textContent = 'нет';
    document.getElementById('sum-total').textContent = nights ? fmt(stay) : '—';
    setExtrasUi(extras, nights ? checkinPay : 0);
    document.getElementById('sum-prepay-label').textContent = nights
      ? `К оплате сейчас (${Math.round(prepRate * 100)}% проживания)`
      : 'К оплате сейчас';
    document.getElementById('sum-prepay').textContent = nights ? fmt(prepay) : '—';
    document.getElementById('sum-discount')?.closest('.summary-row')?.classList.remove('is-on');
  }

  async function updateSummary() {
    const nights = nightsCount();
    if (!nights || !roomId) {
      fallbackSummary();
      return;
    }
    const params = new URLSearchParams({
      room_id: roomId,
      check_in: isoOf(checkIn),
      check_out: isoOf(checkOut),
      payment_method: paymentMethod()
    });
    if ((promoInput.value || '').trim() && !promoInput.disabled) {
      params.set('promo', promoInput.value.trim());
    }
    selectedExtras().forEach((el) => params.append('services', el.value));

    try {
      const res = await fetch('/api/quote?' + params.toString());
      const json = await res.json();
      if (!res.ok || !json.data) throw new Error(json.error || 'quote');
      const d = json.data;
      document.getElementById('sum-nights').textContent = d.nights || '—';
      document.getElementById('sum-stay').textContent = fmt(d.base);
      const discountEl = document.getElementById('sum-discount');
      const pct = d.base > 0 && d.discount > 0
        ? Math.round((d.discount / d.base) * 100)
        : 0;
      discountEl.textContent = d.discount
        ? (pct ? `−${pct}% · −${fmt(d.discount)}` : `−${fmt(d.discount)}`)
        : 'нет';
      discountEl.closest('.summary-row')?.classList.toggle('is-on', Boolean(d.discount));
      document.getElementById('sum-total').textContent = fmt(d.stay);
      setExtrasUi(d.services, d.balance);
      document.getElementById('sum-prepay-label').textContent =
        `К оплате сейчас (${Math.round(d.prepay_rate * 100)}% проживания)`;
      document.getElementById('sum-prepay').textContent = fmt(d.prepay);
      if (d.promo_blocked) {
        const code = String(d.promo_code || '').toLocaleUpperCase('ru-RU');
        if (code === 'EARTH30') markEarthTicketUsed();
        // не затираем поле, если гость уже вводит другой код
        setPromoHint(
          `Промокод ${code || ''} уже использован — скидка не применяется, введите другой (ФИКС1500 / ЛЮКС10).`
        );
        if (promoInput && String(promoInput.value || '').toLocaleUpperCase('ru-RU') === code) {
          promoInput.value = '';
        }
      }
      const example = document.getElementById('promo-example');
      if (example) {
        if (d.discount > 0) {
          example.textContent = `Сейчас: ${fmt(d.base)} → ${fmt(d.stay)}`;
        } else {
          example.textContent = `Например: 44 700 ₽ → 31 290 ₽`;
        }
      }
    } catch {
      fallbackSummary();
    }
  }

  function scheduleQuote() {
    clearTimeout(quoteTimer);
    quoteTimer = setTimeout(updateSummary, 250);
  }

  function syncPartyMode() {
    const mode = form.querySelector('input[name="party_type"]:checked')?.value || 'solo';
    const extras = [...list.querySelectorAll('.resident-card')].slice(1);

    if (mode === 'solo') {
      extras.forEach((el) => el.remove());
      addWrap.hidden = true;
    } else {
      addWrap.hidden = false;
      if (list.querySelectorAll('.resident-card').length < 2) addResident();
    }
    guestCountInput.value = String(list.querySelectorAll('.resident-card').length);
  }

  function addResident() {
    const index = list.querySelectorAll('.resident-card').length;
    if (index >= 4) return;
    const html = template.innerHTML
      .replaceAll('__INDEX__', String(index))
      .replaceAll('__NUM__', String(index + 1));
    const wrap = document.createElement('div');
    wrap.innerHTML = html.trim();
    list.appendChild(wrap.firstElementChild);
    guestCountInput.value = String(list.querySelectorAll('.resident-card').length);
  }

  list.addEventListener('click', (e) => {
    const btn = e.target.closest('.remove-resident');
    if (!btn) return;
    btn.closest('.resident-card')?.remove();
    [...list.querySelectorAll('.resident-card')].forEach((card, i) => {
      if (i === 0) return;
      card.dataset.index = String(i);
      card.querySelector('h3').textContent = `Жилец ${i + 1}`;
      card.querySelectorAll('input[name^="residents["]').forEach((input) => {
        input.name = input.name.replace(/residents\[\d+]/, `residents[${i}]`);
      });
    });
    guestCountInput.value = String(list.querySelectorAll('.resident-card').length);
  });

  form.querySelectorAll('input[name="party_type"]').forEach((el) => {
    el.addEventListener('change', syncPartyMode);
  });
  addBtn?.addEventListener('click', addResident);

  promoApplyBtn?.addEventListener('click', () => {
    applyPromoCode(promoInput?.value || '');
  });
  if (promoTicket) {
    promoTicket.setAttribute('role', 'button');
    promoTicket.tabIndex = earthUsed ? -1 : 0;
    promoTicket.title = earthUsed
      ? 'EARTH30 уже использован'
      : 'Нажмите, чтобы использовать EARTH30';
    promoTicket.setAttribute('aria-label', 'Использовать промокод EARTH30');
    if (earthUsed) {
      promoTicket.classList.add('is-used');
      promoTicket.setAttribute('aria-disabled', 'true');
    }
    promoTicket.addEventListener('click', () => {
      if (earthUsed) {
        markEarthTicketUsed('EARTH30 уже использован — введите другой промокод.');
        return;
      }
      applyPromoCode(promoTicket.dataset.promo || 'EARTH30');
    });
    promoTicket.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (earthUsed) return;
        applyPromoCode(promoTicket.dataset.promo || 'EARTH30');
      }
    });
  }

  [checkIn, checkOut, promoInput].forEach((el) => {
    el?.addEventListener('change', scheduleQuote);
    el?.addEventListener('input', scheduleQuote);
  });
  form.querySelectorAll('input[name="payment_method"]').forEach((el) => {
    el.addEventListener('change', scheduleQuote);
  });
  form.querySelectorAll('input[name="services[]"]').forEach((el) => {
    el.addEventListener('change', scheduleQuote);
  });

  function ensureCheckoutAfterCheckin() {
    const inn = isoOf(checkIn);
    const out = isoOf(checkOut);
    if (!inn) return;
    if (out && out > inn) return;
    const next = new Date(parseYmd(inn) + 86400000);
    if (Number.isNaN(next.getTime())) return;
    const ru = typeof window.isoToDateRu === 'function'
      ? window.isoToDateRu(
        [
          next.getUTCFullYear(),
          String(next.getUTCMonth() + 1).padStart(2, '0'),
          String(next.getUTCDate()).padStart(2, '0')
        ].join('-')
      )
      : '';
    if (ru && checkOut) checkOut.value = ru;
  }

  checkIn?.addEventListener('blur', () => {
    if (typeof window.normalizeDateRu === 'function' && checkIn.value) {
      checkIn.value = window.normalizeDateRu(checkIn.value);
    }
    ensureCheckoutAfterCheckin();
    scheduleQuote();
  });
  checkOut?.addEventListener('blur', () => {
    if (typeof window.normalizeDateRu === 'function' && checkOut.value) {
      checkOut.value = window.normalizeDateRu(checkOut.value);
    }
    scheduleQuote();
  });

  syncPartyMode();
  scheduleQuote();
})();
