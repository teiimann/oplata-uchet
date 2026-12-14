(() => {
  'use strict';
  const KEY = 'oplata.v1';
  const $ = (s) => document.querySelector(s);
  const uid = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const now = new Date();
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const currentPeriod = () => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthName = (period) => new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(new Date(`${period}-01T12:00:00`));
  const money = (n) => `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(YetImport.round(n || 0))} ₸`;
  const fmtDate = (s) => s ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${s}T12:00:00`)) : '';
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const withSections = (d) => { for (const k of ['buildings', 'premises', 'leases', 'history']) d[k] ||= []; return d; };
  const fresh = () => withSections({ version: 1, clients: [], items: [], invoices: [], payments: [], dueDay: 10 });
  let data = load();
  let view = 'overview';
  let period = [currentPeriod(), ...data.invoices.map(i => i.period)].sort().at(-1);
  let clientId = null;
  let search = '';
  let filter = 'all';
  let toastTimer;
  const SYNC_STORE = 'oplata.sync';
  const sync = loadSync();
  let syncing = null, syncAgain = false, syncState = '';
  let pending = null;
  let onDate = today(), premiseSearch = '', suggested = [], openPremise = null, listMode = 'tenants', focusTenant = null, roster = null;
  const CLIENT_FIELDS = { name: 'Название', bin: 'БИН/ИИН', contact: 'Контактное лицо', phone: 'Телефон', email: 'Email', bank: 'Банковский счёт', note: 'Примечание' };
  const LEASE_FIELDS = { clientId: 'Арендатор', area: 'Площадь, м²', from: 'Начало', to: 'Окончание', number: '№ договора', rentType: 'Расчёт ставки', rent: 'Ставка, ₸', note: 'Условия' };

  function load() {
    try {
      const parsed = JSON.parse(localStorage.getItem(KEY));
      return valid(parsed) ? withSections(parsed) : fresh();
    } catch { return fresh(); }
  }
  function valid(d) {
    return d && d.version === 1 && ['clients', 'items', 'invoices', 'payments'].every(k => Array.isArray(d[k])) && Number.isInteger(d.dueDay) && d.dueDay >= 1 && d.dueDay <= 28;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch { toast('Не удалось сохранить данные. Выгрузите резервную копию.'); }
    render();
    syncNow();
  }
  function loadSync() {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(SYNC_STORE)) || {}; } catch {}
    const fromLink = location.hash.match(/^#sync=([A-Za-z0-9_-]{43})$/)?.[1];
    const key = fromLink || stored.key;
    if (!key) return null;
    return { key, base: key === stored.key && valid(stored.base) ? stored.base : null };
  }
  function storeSync() {
    try { localStorage.setItem(SYNC_STORE, JSON.stringify(sync)); } catch {}
  }
  function setSyncState(text) {
    syncState = text;
    const el = $('#sync-state'); el.textContent = text || 'Учёт поступлений'; el.classList.toggle('live', Boolean(text));
  }
  async function syncApi() {
    const id = await YetSync.idFor(sync.key);
    const call = (options = {}) => fetch('api/sync', { ...options, cache: 'no-store', headers: { 'x-sync-id': id, 'content-type': 'application/json' } });
    return {
      async pull() { const r = await call(); if (!r.ok) throw Error(`Sync ${r.status}`); return r.json(); },
      async push(rev, payload) { const r = await call({ method: 'PUT', body: JSON.stringify({ rev, payload }) }); if (r.status === 409) return false; if (r.status === 426) throw Error('Outdated'); if (!r.ok) throw Error(`Sync ${r.status}`); return true; }
    };
  }
  function syncNow() {
    if (!sync) return;
    if (syncing) { syncAgain = true; return; }
    syncing = (async () => {
      try {
        setSyncState('Сохраняю…');
        const local = structuredClone(data);
        const result = await YetSync.cycle({ key: sync.key, api: await syncApi(), base: sync.base, local });
        // Пока шёл запрос, могли добавить новую запись.
        const next = YetSync.same(data, local) ? result.data : YetSync.merge(local, data, result.data);
        if (!valid(next)) throw Error('Invalid cloud data');
        const changed = !YetSync.same(next, data);
        sync.base = result.base;
        if (changed) {
          const latest = [currentPeriod(), ...data.invoices.map(i => i.period)].sort().at(-1);
          data = withSections(next);
          if (period === latest) period = [currentPeriod(), ...data.invoices.map(i => i.period)].sort().at(-1);
          localStorage.setItem(KEY, JSON.stringify(data));
          if (!$('#main').contains(document.activeElement) || !document.activeElement.matches('input, select')) render();
        }
        storeSync();
        if (result.base && !YetSync.same(next, result.base)) syncAgain = true;
        setSyncState('Сохранено в облаке ✓');
      } catch (error) {
        setSyncState(error.message === 'Outdated' ? 'Обновите страницу' : 'Нет связи с облаком');
      }
    })().finally(() => { syncing = null; if (syncAgain) { syncAgain = false; syncNow(); } });
  }
  function toast(message) {
    const el = $('#toast'); el.textContent = message;
    if (el.showPopover) { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); }
    el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
  }
  function invoicePaid(inv) { return data.payments.filter(p => p.invoiceId === inv.id).reduce((s, p) => s + Number(p.amount), 0); }
  function invoiceDue(inv) { return Math.max(0, YetImport.round(Number(inv.amount) - invoicePaid(inv))); }
  function status(inv) {
    if (invoiceDue(inv) <= 0) return ['Оплачено', 'paid'];
    if (invoicePaid(inv) > 0) return ['Частично', 'partial'];
    if (inv.dueDate && inv.dueDate < today()) return ['Просрочено', 'overdue'];
    return ['Ожидается', 'unpaid'];
  }
  function sum(arr, key) { return arr.reduce((s, x) => s + Number(key(x) || 0), 0); }
  function clientName(id) { return data.clients.find(c => c.id === id)?.name || 'Удалённый плательщик'; }
  function invoiceName(inv) { return inv.title || data.items.find(i => i.id === inv.itemId)?.title || 'Счёт'; }
  function monthOptions() {
    const periods = new Set([currentPeriod(), period, ...data.invoices.map(i => i.period)]);
    for (let offset = -2; offset <= 1; offset++) {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      periods.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    return [...periods].sort().reverse().map(p => `<option value="${p}" ${p === period ? 'selected' : ''}>${esc(monthName(p))}</option>`).join('');
  }
  function pageHead(title, subtitle = '', actions = '') {
    return `<div class="page-head"><div><p class="eyebrow">${esc(monthName(period))}</p><h1>${title}</h1>${subtitle ? `<p class="subline">${subtitle}</p>` : ''}</div>${actions ? `<div class="head-actions">${actions}</div>` : ''}</div>`;
  }
  function empty(icon, title, description, action = '') {
    return `<div class="panel empty"><span class="empty-icon" aria-hidden="true">${icon}</span><h2>${title}</h2><p>${description}</p>${action}</div>`;
  }
  function row(inv) {
    const due = invoiceDue(inv), st = status(inv);
    return `<div class="row"><div class="row-main"><p class="row-title">${esc(clientName(inv.clientId))}</p><p class="row-sub">${esc(invoiceName(inv))}${inv.dueDate ? ` · до ${esc(fmtDate(inv.dueDate))}` : ' · срок не указан'}</p></div><div class="row-right"><div class="money">${money(due ? due : inv.amount)}</div><span class="status ${st[1]}">${st[0]}</span></div><button type="button" class="btn btn-light row-action" data-action="invoice" data-id="${inv.id}" aria-label="Открыть счёт ${esc(clientName(inv.clientId))}">Открыть</button></div>`;
  }
  function ring(done, left, caption, names) {
    return `<div class="panel ring-card"><div class="ring" style="--done:${done}" role="img" aria-label="${esc(names[0])} ${done}%, ${esc(names[1].toLowerCase())} ${left}%"><strong>${done}%</strong><span>${esc(caption)}</span></div><dl class="ring-legend"><div><dt><i class="dot done"></i>${esc(names[0])}</dt><dd>${done}%</dd></div><div><dt><i class="dot"></i>${esc(names[1])}</dt><dd>${left}%</dd></div></dl></div>`;
  }
  function paidRing(billed, paid) {
    // Округляем вниз, чтобы 100% появлялось только при полной оплате.
    const done = billed ? Math.floor(Math.min(1, paid / billed) * 100 + 1e-9) : 0;
    return ring(done, billed ? 100 - done : 0, 'оплачено', ['Оплачено', 'Остаток']);
  }
  function occupiedRing(busy, total) {
    const done = total ? Math.floor(Math.min(1, busy / total) * 100 + 1e-9) : 0;
    return ring(done, total ? 100 - done : 0, 'занято', ['Занято', 'Свободно']);
  }
  function payerRow(r) {
    const c = r.client;
    const state = r.due > 0 ? ['', money(r.due), 'к оплате'] : r.billed ? ['paid', money(r.billed), 'оплачено'] : ['none', '—', 'нет начислений'];
    const detail = [r.kinds.map(k => YetImport.TITLES[k]).join(', '), c.active ? '' : 'архив'].filter(Boolean).join(' · ');
    return `<div class="row payer"><button type="button" class="payer-open" data-action="client" data-id="${esc(c.id)}"><span class="row-title">${esc(c.name)}</span>${detail ? `<span class="row-sub">${esc(detail)}</span>` : ''}${r.earlier > 0 ? `<span class="row-sub debt">Долг за прошлые месяцы ${money(r.earlier)}</span>` : ''}</button><div class="row-right"><div class="money">${state[1]}</div><span class="status ${state[0]}">${state[2]}</span></div>${r.due > 0 ? `<button type="button" class="btn btn-light row-action" data-action="pay-all" data-id="${esc(c.id)}">Оплатил</button>` : ''}</div>`;
  }
  function payerList() {
    const rows = YetLedger.summary(data, period).filter(r => r.client.name.toLowerCase().includes(search.trim().toLowerCase()) && (filter === 'all' || (filter === 'debt') === (r.due + r.earlier > 0) && (filter === 'debt' || r.billed > 0)));
    if (rows.length) return `<div class="panel">${rows.map(payerRow).join('')}</div>`;
    return data.clients.length ? empty('▤', 'Никого не найдено', 'Попробуйте другое имя или фильтр.') : empty('▤', 'Пока никого нет', 'Загрузите Excel или добавьте плательщика.');
  }
  function overview() {
    const invoices = data.invoices.filter(i => i.period === period);
    const billed = sum(invoices, i => i.amount), paid = sum(invoices, invoicePaid), due = sum(invoices, invoiceDue);
    // Кнопка нужна только когда есть что начислять.
    const missing = data.items.some(item => item.active && data.clients.find(c => c.id === item.clientId)?.active && !data.invoices.some(i => (i.itemId === item.id || i.itemId === `rent:${item.clientId}`) && i.period === period));
    let content = `<div class="home-head"><select id="period-select" aria-label="Месяц">${monthOptions()}</select><button type="button" class="btn btn-primary" data-action="load-photos">Фото</button><button type="button" class="btn btn-outline" data-action="load-file">Excel</button></div>`;
    content += paidRing(billed, paid);
    content += `<div class="totals"><span>Начислено<b>${money(billed)}</b></span><span>Получено<b>${money(paid)}</b></span><span>Осталось<b>${money(due)}</b></span></div>`;
    if (missing) content += `<button type="button" class="btn btn-light wide" data-action="generate">Создать начисления за ${esc(monthName(period))}</button>`;
    content += `<div class="toolbar"><input id="client-search" type="search" placeholder="Найти плательщика" value="${esc(search)}" aria-label="Найти плательщика"><button type="button" class="btn btn-outline" data-action="add-client">+ Плательщик</button></div>`;
    content += `<div class="chips">${[['all', 'Все'], ['debt', 'Должны'], ['paid', 'Оплатили']].map(([value, title]) => `<button type="button" class="chip" data-action="filter" data-id="${value}" aria-pressed="${filter === value}">${title}</button>`).join('')}</div>`;
    content += `<div id="payers">${payerList()}</div>`;
    return content;
  }
  function payAll(id) {
    const added = YetLedger.payments(data, id, period, today());
    if (!added.length || !confirm(`${clientName(id)}: записать оплату ${money(sum(added, p => p.amount))} за ${monthName(period)}?`)) return;
    data.payments.push(...added); save(); toast('Оплата записана.');
  }
  function lineText(line, kind) {
    const unit = kind === 'gas' ? 'м³' : 'кВт';
    const meters = line.before !== null && line.before !== undefined && line.now !== null ? `${line.before} → ${line.now} · ` : line.share ? `${line.share}% · ` : '';
    return `<li><span><strong>${esc(line.room)}</strong><small>${esc(meters)}${line.qty === null ? '' : `${esc(line.qty)} ${unit}`}${line.tariff === null ? '' : ` × ${esc(line.tariff)}`}</small></span><b>${money(line.amount)}</b></li>`;
  }
  function chargeSection(kind, invoices) {
    const list = invoices.filter(i => (i.kind ?? 'rent') === kind).sort((a, b) => b.period.localeCompare(a.period));
    const debt = sum(list, invoiceDue);
    const body = list.map(inv => { const st = status(inv); return `<div class="charge"><div class="charge-head"><div><strong>${esc(monthName(inv.period))}</strong><small>${esc(invoiceName(inv))} · оплачено ${money(invoicePaid(inv))}</small></div><div class="row-right"><div class="money">${money(inv.amount)}</div><span class="status ${st[1]}">${st[0]}</span></div><button type="button" class="btn btn-light row-action" data-action="invoice" data-id="${inv.id}">Открыть</button></div>${inv.lines?.length ? `<ul class="lines">${inv.lines.map(l => lineText(l, kind)).join('')}</ul>` : ''}</div>`; }).join('');
    return `<section class="detail-section"><div class="section-title"><h2>${YetImport.TITLES[kind]}</h2><span class="muted">${list.length ? `Долг ${money(debt)}` : ''}</span></div>${list.length ? `<div class="panel">${body}</div>` : `<p class="hint">Начислений пока нет.</p>`}</section>`;
  }
  function clientCard() {
    const c = data.clients.find(x => x.id === clientId);
    if (!c) return '';
    const items = data.items.filter(i => i.clientId === c.id);
    const invoices = data.invoices.filter(i => i.clientId === c.id);
    const billed = sum(invoices, i => i.amount), paid = sum(invoices, invoicePaid);
    let content = `<div class="modal-head"><div><h2 id="card-title">${esc(c.name)}</h2><p class="subline">${esc([YetPremises.status(data, c, today()) || (c.active ? 'Активный плательщик' : 'Архив'), c.phone || c.note].filter(Boolean).join(' · '))}</p></div><button class="close" type="button" data-action="close-card" aria-label="Закрыть">×</button></div><div class="card-body">`;
    content += `<div class="detail-top"><button class="btn btn-outline" data-action="edit-client" data-id="${c.id}">Изменить</button><button class="btn btn-light" data-action="add-item" data-id="${c.id}">+ Ежемесячный счёт</button></div>`;
    content += `<div class="detail-summary"><div class="stat"><span class="stat-label">Начислено всего</span><span class="stat-value">${money(billed)}</span></div><div class="stat"><span class="stat-label">Оплачено</span><span class="stat-value">${money(paid)}</span></div><div class="stat"><span class="stat-label">Долг</span><span class="stat-value">${money(sum(invoices, invoiceDue))}</span></div></div>`;
    content += ['rent', 'electricity', 'gas'].map(kind => chargeSection(kind, invoices)).join('');
    content += items.length ? `<section class="detail-section"><div class="section-title"><h2>Ежемесячные счета</h2></div><div class="panel">${items.map(i => `<div class="line-item"><div><div class="line-title">${esc(i.title)} ${!i.active ? '<span class="status unpaid">Архив</span>' : ''}</div><div class="line-meta">${esc(i.contract ? `Договор ${i.contract} · ` : '')}${money(i.amount)} в месяц</div></div><div class="line-actions"><button class="mini-button" data-action="edit-item" data-id="${i.id}">Изменить</button></div></div>`).join('')}</div></section>` : '';
    const leases = data.leases.filter(l => l.clientId === c.id);
    content += `<section class="detail-section"><div class="section-title"><h2>Помещения и договоры</h2><button type="button" class="btn btn-text" data-action="client-lease" data-id="${esc(c.id)}">+ Аренда</button></div>${leases.length ? leaseList(leases, l => premiseName(l.premiseId)) : `<p class="hint">Помещения не привязаны.</p>`}</section>`;
    const details = ['bin', 'contact', 'phone', 'email', 'bank', 'note'].filter(k => c[k]);
    content += details.length ? `<section class="detail-section"><div class="section-title"><h2>Реквизиты</h2></div>${details.map(k => `<p class="hint">${CLIENT_FIELDS[k]}: <strong>${esc(c[k])}</strong></p>`).join('')}</section>` : '';
    content += historyList([c.id, ...leases.map(l => l.id)], { ...CLIENT_FIELDS, ...LEASE_FIELDS });
    return `${content}</div>`;
  }
  function historyPage() {
    const all = data.invoices;
    const billed = sum(all, i => i.amount), paid = sum(all, invoicePaid);
    const periods = [...new Set(all.map(i => i.period))].sort().reverse();
    let content = pageHead('История', 'Сводка по всем созданным начислениям', `<button class="btn btn-outline" data-action="csv">Скачать CSV</button>`);
    content += `<div class="stats"><div class="stat primary"><span class="stat-label">Всего получено</span><span class="stat-value">${money(paid)}</span><span class="stat-foot">За всё время</span></div><div class="stat"><span class="stat-label">Всего начислено</span><span class="stat-value">${money(billed)}</span></div><div class="stat"><span class="stat-label">Остаток</span><span class="stat-value">${money(billed-paid)}</span></div></div>`;
    content += periods.length ? periods.map(p => { const invoices = all.filter(i => i.period === p); return `<section class="history-month"><div class="section-title"><h2>${esc(monthName(p))}</h2><span class="history-totals">${money(sum(invoices,invoicePaid))} из ${money(sum(invoices,i=>i.amount))}</span></div><div class="panel">${invoices.sort((a,b) => clientName(a.clientId).localeCompare(clientName(b.clientId),'ru')).map(row).join('')}</div></section>`; }).join('') : empty('▤', 'История пока пуста', 'Создайте начисления за первый месяц, чтобы видеть сводку за всё время.');
    return content;
  }
  function settingsPage() {
    return pageHead('Данные и копии', 'Управление сроками и резервными копиями') + `<div class="notice">${sync ? 'Записи сохраняются в облаке в зашифрованном виде и видны на всех устройствах, где открыта ваша личная ссылка. Не пересылайте её посторонним: по ней можно смотреть и менять данные.' : 'Данные хранятся только в этом браузере на этом устройстве. Чтобы они сохранялись в облаке, откройте приложение по личной ссылке.'}</div><div class="settings-list"><div class="settings-card"><h2>Срок оплаты</h2><p>День месяца, до которого должны оплатить новые счета.</p><form id="due-form"><div class="field"><label for="due-day">День месяца</label><input id="due-day" name="dueDay" type="number" min="1" max="28" value="${data.dueDay}" required></div><button class="btn btn-primary" type="submit">Сохранить</button></form></div><div class="settings-card"><h2>Резервная копия</h2><p>Сохраните все плательщиков, счета и оплаты одним файлом JSON.</p><button class="btn btn-primary" data-action="backup">Скачать копию</button></div><div class="settings-card"><h2>Восстановить данные</h2><p>Загрузка копии заменит текущие записи${sync ? ' на всех устройствах' : ' на этом устройстве'}.</p><button class="btn btn-outline" data-action="import">Загрузить JSON</button></div><div class="settings-card"><h2>Список арендаторов</h2><p>Файл со списком арендаторов заполнит помещения, строения и договоры. Перед сохранением покажется проверка.</p><button class="btn btn-outline" data-action="load-roster">Загрузить список</button></div><div class="settings-card"><h2>Таблица для Excel</h2><p>Выгрузите начисления, поступления и остатки в CSV.</p><button class="btn btn-outline" data-action="csv">Скачать CSV</button></div></div>`;
  }
  const dateText = (l) => `${l.from ? `с ${fmtDate(l.from)}` : 'дата начала не указана'}${l.to ? ` по ${fmtDate(l.to)}` : ''}`;
  const areaText = (n) => `${new Intl.NumberFormat('ru-RU').format(n)} м²`;
  const premiseName = (id) => data.premises.find(p => p.id === id)?.name || 'Удалённое помещение';
  const tenantName = (l) => l.clientId ? clientName(l.clientId) : 'Временно недоступно';
  const byName = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  function rentText(l) {
    if (!l.rent) return '';
    if (l.rentType !== 'sqm') return `${money(l.rent)} в месяц`;
    const area = l.area ?? data.premises.find(p => p.id === l.premiseId)?.area;
    return `${money(l.rent)} за м²${area ? ` · ${money(l.rent * area)} в месяц` : ''}`;
  }
  function premiseRows() {
    const query = premiseSearch.trim().toLowerCase();
    const matches = (r) => [r.premise.name, ...r.leases.map(tenantName)].some(text => text.toLowerCase().includes(query));
    const states = { free: ['Свободно', 'none'], partial: ['Частично', 'partial'], busy: ['Занято', 'paid'], blocked: ['Недоступно', 'unpaid'] };
    const line = (r) => {
      const [label, css] = r.over ? ['Превышение', 'overdue'] : states[r.state];
      return `<div class="row payer"><button type="button" class="payer-open" data-action="premise" data-id="${esc(r.premise.id)}"><span class="row-title">${esc(r.premise.name)}</span><span class="row-sub">${esc(r.leases.map(tenantName).join(', ') || 'Никем не занято')}</span></button><div class="row-right"><div class="money">${r.premise.area === null ? '—' : areaText(r.premise.area)}</div><span class="status ${css}">${label}${r.state === 'partial' ? ` · свободно ${areaText(r.free)}` : ''}</span></div></div>`;
    };
    const content = YetPremises.byBuilding(data, onDate).map(g => {
      const rows = g.rows.filter(matches).sort((a, b) => a.premise.name.localeCompare(b.premise.name, 'ru', { numeric: true }));
      if (!rows.length && (query || !g.building)) return '';
      const panel = rows.length ? `<div class="panel">${rows.map(line).join('')}</div>` : `<p class="hint">Помещения не добавлены.</p>`;
      if (!data.buildings.length) return panel;
      const sub = g.building ? [g.area === null ? 'площадь не указана' : areaText(g.area), `занято ${g.busy} из ${g.count}`, g.known && !g.complete ? `по помещениям внесено ${areaText(g.known)}` : ''].filter(Boolean).join(' · ') : 'в итоги по строениям не входят';
      return `<section class="detail-section"><div class="section-title"><h2>${esc(g.building?.name ?? 'Без строения')}</h2>${g.building ? `<button type="button" class="btn btn-text" data-action="edit-building" data-id="${esc(g.building.id)}">Изменить</button>` : ''}</div><p class="hint building-sub">${esc(sub)}</p>${g.over ? `<p class="warn">⚠ Сумма по помещениям больше площади строения.</p>` : ''}${panel}</section>`;
    }).join('');
    return content || empty('▦', data.premises.length ? 'Ничего не найдено' : 'Помещений пока нет', data.premises.length ? 'Попробуйте другой номер или имя.' : 'Добавьте строение с номерами складов или возьмите помещения из коммуналки.');
  }
  function siteMap() {
    return YetSiteMap.render({ rows: YetPremises.occupancy(data, onDate).rows, tenantName, focus: focusTenant });
  }
  function monthlyRent(l) {
    if (!l.rent) return 0;
    if (l.rentType !== 'sqm') return Number(l.rent);
    return Number(l.rent) * (l.area ?? data.premises.find(p => p.id === l.premiseId)?.area ?? 0);
  }
  // Кто что занял: арендатор, его помещения, площадь и справочная сумма в месяц.
  function tenantRows() {
    const query = premiseSearch.trim().toLowerCase();
    const active = data.leases.filter(l => l.clientId && YetPremises.activeOn(l, onDate));
    const groups = byName(data.clients.filter(c => active.some(l => l.clientId === c.id))).map(client => {
      const leases = active.filter(l => l.clientId === client.id).sort((a, b) => premiseName(a.premiseId).localeCompare(premiseName(b.premiseId), 'ru', { numeric: true }));
      return { client, leases, area: sum(leases, l => l.area ?? data.premises.find(p => p.id === l.premiseId)?.area), rent: sum(leases, monthlyRent) };
    }).filter(g => !query || [g.client.name, ...g.leases.map(l => premiseName(l.premiseId))].some(t => t.toLowerCase().includes(query)));
    if (!groups.length) return empty('▦', active.length ? 'Ничего не найдено' : 'Арендаторов пока нет', active.length ? 'Попробуйте другой номер или имя.' : 'Загрузите список арендаторов в разделе «Данные» или добавьте аренду в помещение.');
    const total = `<p class="hint">Арендаторов: ${groups.length} · ${areaText(YetImport.round(sum(groups, g => g.area)))} · ${money(sum(groups, g => g.rent))} в месяц по ставкам</p>`;
    return total + `<div class="panel">${groups.map(g => `<div class="row payer tenant-row${g.client.id === focusTenant ? ' focused' : ''}"><button type="button" class="payer-open" data-action="focus-tenant" data-id="${esc(g.client.id)}" aria-pressed="${g.client.id === focusTenant}"><span class="row-title">${esc(g.client.name)}</span><span class="row-sub">${g.leases.map(l => esc(premiseName(l.premiseId))).join(' · ')}</span></button><div class="row-right"><div class="money">${g.rent ? money(g.rent) : '—'}</div><span class="status paid">${g.area ? areaText(YetImport.round(g.area)) : `${g.leases.length} шт.`}</span></div></div>`).join('')}</div>`;
  }
  // Домик у парковки на схеме: офисы, антенны и всё, что не нарисовано отдельным складом.
  function officesModal() {
    const states = { free: ['Свободно', 'none'], partial: ['Частично', 'partial'], busy: ['Занято', 'paid'], blocked: ['Недоступно', 'unpaid'] };
    const rows = YetPremises.occupancy(data, onDate).rows.filter(r => !YetSiteMap.has(r.premise.name)).sort((a, b) => a.premise.name.localeCompare(b.premise.name, 'ru', { numeric: true }));
    const line = (r) => `<div class="row payer"><button type="button" class="payer-open" data-action="premise" data-id="${esc(r.premise.id)}"><span class="row-title">${esc(r.premise.name)}</span><span class="row-sub">${esc(r.leases.map(tenantName).join(', ') || 'Никем не занято')}</span></button><div class="row-right"><div class="money">${r.premise.area === null ? '—' : areaText(r.premise.area)}</div><span class="status ${states[r.state][1]}">${states[r.state][0]}</span></div></div>`;
    modal('Офисы и прочее', `<p class="subline">Офисы, антенны и территория — всё, что не отмечено на схеме отдельным складом.</p>${rows.length ? `<div class="panel">${rows.map(line).join('')}</div>` : '<p class="hint">Пока ничего не заведено.</p>'}<div class="form-actions"><button class="btn btn-primary" type="button" data-action="close">Закрыть</button></div>`);
  }
  function rosterModal() {
    const tenants = roster.tenants;
    const known = new Set(data.premises.map(p => YetPremises.roomKey(p.name)));
    const fresh = [...new Set([...roster.file.rows.map(r => r.room), ...(roster.file.buildings ?? []).flatMap(b => b.rooms)])].filter(n => !known.has(YetPremises.roomKey(n))).length;
    const clientOptions = (t) => `<option value="">+ Новый: ${esc(t.name)}</option>` + byName(data.clients).map(c => `<option value="${esc(c.id)}" ${c.id === t.clientId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    const rows = (t) => roster.file.rows.filter(r => r.tenant === t.name).map(r => `${r.room}${r.area ? ` ${r.area} м²` : ''}`).join(' · ');
    modal('Список арендаторов', `<div class="notice">Список на ${esc(fmtDate(roster.file.asOf))}: ${roster.file.rows.length} строк, новых помещений ${fresh}. Проверьте, кому из плательщиков относится каждая строка. Пока не нажмёте «Заполнить», ничего не меняется.</div>${tenants.map((t, n) => `<div class="review-row${t.clientId ? '' : ' flagged'}"><strong>${esc(t.name)}</strong><p class="row-sub">${esc(rows(t))}</p><select data-roster="${n}" aria-label="Плательщик для ${esc(t.name)}">${clientOptions(t)}</select></div>`).join('')}<div class="form-actions"><button class="btn btn-outline" type="button" data-action="close">Отмена</button><button class="btn btn-primary" type="button" data-action="apply-roster">Заполнить</button></div>`);
  }
  function applyRoster() {
    const { data: next, report } = YetPremises.applyRoster(data, roster.file, roster.tenants, { uid, at: new Date().toISOString() });
    data = withSections(next); roster = null; view = 'premises'; listMode = 'tenants';
    close(); save();
    toast(`Договоров: ${report.leases} новых, ${report.updated} обновлено · помещений +${report.premises} · плательщиков +${report.clients}${report.conflicts.length ? ` · пропущено ${report.conflicts.length}` : ''}`);
    if (report.conflicts.length) modal('Не внесено', `<div class="notice">Эти строки конфликтуют с уже записанной арендой. Поправьте вручную в карточке помещения.</div>${report.conflicts.map(c => `<p class="warn">⚠ ${esc(c)}</p>`).join('')}<div class="form-actions"><button class="btn btn-primary" type="button" data-action="close">Понятно</button></div>`);
  }
  function premiseTotals() {
    const tile = (title, value) => `<span>${title}<b>${value}</b></span>`;
    if (data.buildings.length) {
      // Без площади каждого склада свободные метры неизвестны, поэтому считаем помещения.
      const groups = YetPremises.byBuilding(data, onDate).filter(g => g.building);
      const total = (key) => sum(groups, g => g[key]);
      return `${occupiedRing(total('busy'), total('count'))}<div class="totals">${tile('Площадь строений', areaText(total('area')))}${tile('Занято', `${total('busy')} из ${total('count')}`)}${tile('Свободно', total('free'))}</div>`;
    }
    const { totals } = YetPremises.occupancy(data, onDate);
    return `${occupiedRing(totals.busy, totals.area)}<div class="totals">${tile('Всего', areaText(totals.area))}${tile(`Занято · ${totals.percent}%`, areaText(totals.busy))}${tile('Свободно', areaText(totals.free))}</div>${totals.blocked ? `<p class="hint">Временно недоступно: ${areaText(totals.blocked)}.</p>` : ''}${totals.noArea ? `<p class="warn">⚠ Без площади: ${totals.noArea}. Они не входят в итоги.</p>` : ''}`;
  }
  function premisesPage() {
    // Схема — главное на экране; управление помещениями убрано вниз.
    const offer = YetPremises.suggest(data).filter(r => r.include).length;
    const rows = YetPremises.occupancy(data, onDate).rows;
    const onMap = rows.filter(r => YetSiteMap.has(r.premise.name));
    const busy = onMap.filter(r => r.state !== 'free').length;
    const blank = !data.leases.length;
    let content = `<div class="page-head"><div><p class="eyebrow">на ${esc(fmtDate(onDate))}</p><h1>Схема объекта</h1><p class="subline">${blank ? 'Склады пока не заполнены' : `Складов занято ${busy} из 24 · свободно ${24 - busy}`}</p></div></div>`;
    if (blank) content += `<div class="notice">Чтобы на схеме появились арендаторы, загрузите список: «Данные» → «Загрузить список».</div>`;
    content += `<div class="panel map-panel" id="site-map">${siteMap()}</div><p class="hint map-legend"><i class="key busy"></i>занято <i class="key partial"></i>частично <i class="key free"></i>свободно <i class="key missing"></i>нет в базе${focusTenant ? ` <button type="button" class="btn btn-text" data-action="focus-tenant" data-id="">Показать всех</button>` : ''}</p>`;
    content += `<p class="hint">Нажмите на склад, чтобы открыть его, или на арендатора ниже, чтобы подсветить его склады.</p>`;
    content += `<div class="chips" role="group" aria-label="Список"><button type="button" class="chip" data-action="list-mode" data-id="tenants" aria-pressed="${listMode === 'tenants'}">Кто что занял</button><button type="button" class="chip" data-action="list-mode" data-id="rooms" aria-pressed="${listMode === 'rooms'}">Все помещения</button></div>`;
    content += `<div class="toolbar"><input id="premise-search" type="search" placeholder="Номер или арендатор" value="${esc(premiseSearch)}" aria-label="Поиск помещения"></div>`;
    content += `<div id="premises">${listMode === 'tenants' ? tenantRows() : premiseRows()}</div>`;
    content += `<details class="detail-section manage"><summary>Управление: дата, помещения, строения</summary><div class="home-head"><input id="on-date" type="date" value="${onDate}" aria-label="Занятость на дату"><button type="button" class="btn btn-outline" data-action="add-premise">+ Помещение</button><button type="button" class="btn btn-outline" data-action="add-building">+ Строение</button></div>${premiseTotals()}${offer ? `<button type="button" class="btn btn-light wide" data-action="suggest-premises">Добавить из коммуналки: ${offer}</button>` : ''}</details>`;
    return content;
  }
  function buildingForm(id) {
    const b = data.buildings.find(x => x.id === id);
    const rooms = byName(data.premises.filter(p => b && p.buildingId === b.id)).map(p => p.name.replace(/^Скл\s*№\s*/, '')).join(', ');
    modal(b ? 'Изменить строение' : 'Новое строение', `<form id="building-form"><input type="hidden" name="id" value="${esc(id || '')}">${field('name', 'Название *', b?.name, 'required maxlength="100" placeholder="Кирпичные строения"')}${field('area', 'Площадь строения, м²', b?.area, 'type="number" min="0.01" step="0.01" inputmode="decimal"')}${field('rooms', 'Номера складов через запятую', rooms, 'maxlength="400" placeholder="1, 1А, 2А"')}<p class="hint">Уже заведённые помещения перейдут в это строение, остальные создадутся.</p>${formButtons(b ? 'Сохранить' : 'Добавить', b ? `<button type="button" class="btn btn-danger" data-action="delete-building" data-id="${esc(id)}">Удалить</button>` : '')}</form>`);
  }
  function saveBuilding(f) {
    const name = String(f.get('name')).trim();
    if (!name) return;
    const building = { id: String(f.get('id')) || uid(), name, area: f.get('area') ? Number(f.get('area')) : null };
    // Порядок строений на экране не должен меняться после правки.
    const order = data.buildings.map(b => b.id);
    data = YetPremises.saveBuilding(data, building, f.get('rooms'));
    if (order.includes(building.id)) data.buildings.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    afterSave('Строение сохранено.');
  }
  function leaseList(leases, title) {
    return `<div class="panel">${[...leases].sort((a, b) => b.from.localeCompare(a.from)).map(l => `<div class="line-item"><div><div class="line-title">${esc(title(l))}</div><div class="line-meta">${esc([dateText(l), l.area === null ? 'всё помещение' : areaText(l.area), rentText(l), l.number ? `договор ${l.number}` : '', l.note].filter(Boolean).join(' · '))}</div></div><div class="line-actions"><button type="button" class="mini-button" data-action="edit-lease" data-id="${esc(l.id)}">Изменить</button></div></div>`).join('')}</div>`;
  }
  function historyList(refs, labels) {
    const rows = data.history.filter(h => refs.includes(h.ref)).sort((a, b) => b.at.localeCompare(a.at));
    const shown = (field, value) => value === '' || value === null ? '—' : field === 'clientId' ? clientName(value) : field === 'from' || field === 'to' ? fmtDate(value) : value;
    return rows.length ? `<details class="detail-section"><summary>История изменений · ${rows.length}</summary>${rows.map(h => `<p class="hint">${esc(fmtDate(h.at.slice(0, 10)))} · ${esc(labels[h.field] || h.field)}: ${esc(shown(h.field, h.from))} → ${esc(shown(h.field, h.to))}</p>`).join('')}</details>` : '';
  }
  function premiseModal(id) {
    const p = data.premises.find(x => x.id === id);
    if (!p) { openPremise = null; close(); return; }
    openPremise = id;
    const leases = data.leases.filter(l => l.premiseId === id);
    modal(esc(p.name), `<p class="subline">${p.area === null ? 'Площадь не указана' : areaText(p.area)}${p.note ? ` · ${esc(p.note)}` : ''}</p><div class="detail-top"><button type="button" class="btn btn-primary" data-action="add-lease">+ Аренда</button><button type="button" class="btn btn-outline" data-action="edit-premise" data-id="${esc(id)}">Изменить</button></div>${leases.length ? leaseList(leases, tenantName) : `<p class="hint">Аренды ещё не было.</p>`}${historyList([id, ...leases.map(l => l.id)], { ...LEASE_FIELDS, name: 'Название', area: 'Площадь, м²' })}`);
  }
  const field = (name, label, value, attrs = '') => `<div class="field"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" value="${esc(value ?? '')}" ${attrs}></div>`;
  const options = (list, selected) => list.map(([value, title]) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(title)}</option>`).join('');
  const formButtons = (submit, extra = '') => `<div class="form-actions">${extra}<button class="btn btn-outline" type="button" data-action="close">Отмена</button><button class="btn btn-primary" type="submit">${submit}</button></div>`;
  function premiseForm(id, name = '') {
    const p = data.premises.find(x => x.id === id);
    const removable = p && !data.leases.some(l => l.premiseId === id);
    modal(p ? 'Изменить помещение' : 'Новое помещение', `<form id="premise-form"><input type="hidden" name="id" value="${esc(id || '')}">${field('name', 'Номер или название *', p?.name ?? name, 'required maxlength="100" placeholder="Склад №4"')}<div class="field"><label for="f-buildingId">Строение</label><select id="f-buildingId" name="buildingId">${options([['', 'Без строения'], ...data.buildings.map(b => [b.id, b.name])], p?.buildingId ?? '')}</select></div>${field('area', 'Площадь для сдачи, м²', p?.area, 'type="number" min="0.01" step="0.01" inputmode="decimal"')}${field('note', 'Объект, примечание', p?.note, 'maxlength="200"')}${formButtons(p ? 'Сохранить' : 'Добавить', removable ? `<button type="button" class="btn btn-danger" data-action="delete-premise" data-id="${esc(id)}">Удалить</button>` : '')}</form>`);
  }
  function leaseForm(id, premiseId = '', owner = '') {
    const l = data.leases.find(x => x.id === id);
    if (!data.premises.length) { toast('Сначала добавьте помещение в разделе «Помещения».'); return; }
    const premises = byName(data.premises).map(p => [p.id, p.area === null ? p.name : `${p.name} · ${areaText(p.area)}`]);
    const tenants = [['', '— Временно недоступно'], ...byName(data.clients).map(c => [c.id, c.name])];
    modal(l ? 'Изменить аренду' : 'Новая аренда', `<form id="lease-form"><input type="hidden" name="id" value="${esc(id || '')}"><div class="field"><label for="f-premiseId">Помещение</label><select id="f-premiseId" name="premiseId" ${l ? 'disabled' : ''}>${options(premises, l?.premiseId ?? premiseId)}</select></div><div class="field"><label for="f-clientId">Арендатор</label><select id="f-clientId" name="clientId">${options(tenants, l ? l.clientId ?? '' : owner)}</select></div>${field('area', 'Площадь, м² (пусто — всё помещение)', l?.area, 'type="number" min="0.01" step="0.01" inputmode="decimal"')}<div class="field-row">${field('from', 'Начало', l?.from, 'type="date"')}${field('to', 'Окончание', l?.to, 'type="date"')}</div>${field('number', '№ договора', l?.number, 'maxlength="50"')}<div class="field-row"><div class="field"><label for="f-rentType">Расчёт ставки</label><select id="f-rentType" name="rentType">${options([['fixed', 'За месяц'], ['sqm', 'За м²']], l?.rentType ?? 'fixed')}</select></div>${field('rent', 'Ставка, ₸', l?.rent, 'type="number" min="0" step="0.01" inputmode="decimal"')}</div>${field('note', 'Условия коммуналки, примечание', l?.note, 'maxlength="300"')}${l ? field('since', 'Новые условия действуют с даты', '', 'type="date"') + '<p class="hint">Укажите дату, если условия поменялись: прежние останутся в списке. Оставьте пустой, чтобы исправить ошибку.</p>' : ''}<p class="hint">Ставка пока справочная: на начисления она не влияет.</p>${formButtons(l ? 'Сохранить' : 'Добавить', l ? `<button type="button" class="btn btn-danger" data-action="delete-lease" data-id="${esc(id)}">Удалить</button>` : '')}</form>`);
  }
  function suggestModal() {
    suggested = YetPremises.suggest(data);
    modal('Помещения из коммуналки', `<div class="notice">Проверьте список. Площадь можно вписать сейчас или позже. Пока не нажмёте «Добавить», ничего не меняется.</div>${suggested.map((r, n) => `<div class="review-row${r.hints.length ? ' flagged' : ''}"><label class="check"><input type="checkbox" data-suggest="${n}" data-field="include" ${r.include ? 'checked' : ''}><strong>${esc(r.name)}</strong></label><div class="field-row"><span class="row-sub">${esc(clientName(r.clientId))}</span><input type="number" min="0" step="0.01" inputmode="decimal" data-suggest="${n}" data-field="area" value="${r.area ?? ''}" placeholder="м²" aria-label="Площадь ${esc(r.name)}, м²"></div>${r.hints.map(h => `<p class="warn">⚠ ${esc(h)}</p>`).join('')}</div>`).join('')}<div class="form-actions"><button class="btn btn-outline" type="button" data-action="close">Отмена</button><button class="btn btn-primary" type="button" data-action="apply-suggested">Добавить</button></div>`);
  }
  const log = (ref, before, after) => data.history.push(...YetPremises.changes(ref, before, after, new Date().toISOString(), uid));
  function afterSave(message) {
    close(); save(); toast(message);
    if (openPremise) premiseModal(openPremise);
  }
  function savePremise(f) {
    const id = String(f.get('id')), name = String(f.get('name')).trim(), area = f.get('area') ? Number(f.get('area')) : null, note = String(f.get('note')).trim(), buildingId = String(f.get('buildingId'));
    if (!name) return;
    if (data.premises.some(p => p.id !== id && YetPremises.roomKey(p.name) === YetPremises.roomKey(name))) { toast('Помещение с таким названием уже есть.'); return; }
    const old = data.premises.find(p => p.id === id);
    if (!old) { data.premises.push({ id: uid(), name, area, note, buildingId }); afterSave('Помещение добавлено.'); return; }
    // Новая площадь не должна оказаться меньше уже сданной.
    const trial = { ...data, premises: data.premises.map(p => p.id === id ? { ...p, area } : p) };
    const problem = data.leases.filter(l => l.premiseId === id).map(l => YetPremises.conflict(trial, l)).find(Boolean);
    if (problem) { toast(problem); return; }
    log(id, old, { name, area, note }); Object.assign(old, { name, area, note, buildingId }); afterSave('Помещение сохранено.');
  }
  function saveLease(f) {
    const old = data.leases.find(l => l.id === f.get('id'));
    const number = (name) => f.get(name) ? Number(f.get(name)) : null;
    const values = { clientId: f.get('clientId') || null, area: number('area'), from: String(f.get('from')), to: String(f.get('to')), number: String(f.get('number')).trim(), rentType: String(f.get('rentType')), rent: number('rent'), note: String(f.get('note')).trim() };
    const since = String(f.get('since') || '');
    let next, lease;
    if (old && since) {
      const { from, to, ...patch } = values;
      try { next = YetPremises.changeTerms(data, old.id, since, patch, uid()); } catch (error) { toast(error.message); return; }
      lease = next.leases.at(-1);
    } else {
      lease = old ? { ...old, ...values } : { id: uid(), premiseId: String(f.get('premiseId')), ...values };
      if (lease.from && lease.to && lease.to < lease.from) { toast('Окончание раньше начала.'); return; }
      next = { ...data, leases: [...data.leases.filter(l => l.id !== lease.id), lease] };
    }
    const problem = YetPremises.conflict(next, lease);
    if (problem) { toast(problem); return; }
    if (old && !since) log(old.id, old, values);
    data.leases = next.leases;
    afterSave(old && since ? 'Новые условия сохранены, прежние остались в списке.' : 'Аренда сохранена.');
  }
  function render() {
    $('#main').innerHTML = ({overview, premises:premisesPage, history:historyPage, settings:settingsPage})[view]();
    document.querySelectorAll('.nav-button').forEach(b => { const active = b.dataset.view === view; b.classList.toggle('active', active); b.setAttribute('aria-current', active ? 'page' : 'false'); });
    renderCard();
  }
  function renderCard() {
    const card = $('#card');
    if (!card.open) return;
    const html = clientCard();
    if (!html) { card.close(); return; }
    const top = card.querySelector('.card-body')?.scrollTop || 0;
    $('#card-content').innerHTML = html;
    card.querySelector('.card-body').scrollTop = top;
  }
  function openCard(id) {
    clientId = id;
    const card = $('#card');
    if (!card.open) card.showModal();
    renderCard();
    card.querySelector('.card-body')?.scrollTo(0, 0);
  }
  function modal(title, body) {
    if ($('#modal').open) $('#modal').close();
    $('#modal-content').innerHTML = `<div class="modal-head"><h2>${title}</h2><button class="close" type="button" data-action="close" aria-label="Закрыть">×</button></div><div class="modal-body">${body}</div>`;
    $('#modal').showModal();
  }
  function close() { $('#modal').close(); }
  function clientForm(id) {
    const c = data.clients.find(x => x.id === id);
    modal(c ? 'Изменить плательщика' : 'Новый плательщик', `<form id="client-form"><input type="hidden" name="id" value="${esc(id || '')}"><div class="field"><label for="client-name">Название *</label><input id="client-name" name="name" required maxlength="100" value="${esc(c?.name || '')}" placeholder="Например, ТОО Меридиан"></div><div class="field"><label for="client-phone">Телефон</label><input id="client-phone" name="phone" type="tel" maxlength="60" value="${esc(c?.phone || '')}" placeholder="+7 ..."></div>${field('bin', 'БИН/ИИН', c?.bin, 'maxlength="12" inputmode="numeric"')}${field('contact', 'Контактное лицо', c?.contact, 'maxlength="100"')}${field('email', 'Email', c?.email, 'type="email" maxlength="100"')}${field('bank', 'Банковский счёт (IBAN) и банк', c?.bank, 'maxlength="100"')}<div class="field"><label for="client-note">Примечание</label><textarea id="client-note" name="note" maxlength="300" placeholder="Контакт или важная деталь">${esc(c?.note || '')}</textarea></div>${c ? `<div class="field"><label for="client-active">Состояние</label><select id="client-active" name="active"><option value="true" ${c.active ? 'selected':''}>Активный</option><option value="false" ${!c.active ? 'selected':''}>В архиве</option></select></div>` : ''}<div class="form-actions"><button class="btn btn-outline" type="button" data-action="close">Отмена</button><button class="btn btn-primary" type="submit">${c ? 'Сохранить' : 'Добавить'}</button></div></form>`);
  }
  function itemForm(id, ownerId) {
    const item = data.items.find(i => i.id === id);
    modal(item ? 'Изменить ежемесячный счёт' : 'Новый ежемесячный счёт', `<form id="item-form"><input type="hidden" name="id" value="${esc(id || '')}"><input type="hidden" name="clientId" value="${esc(item?.clientId || ownerId)}"><div class="field"><label for="item-title">Счёт или объект *</label><input id="item-title" name="title" required maxlength="100" value="${esc(item?.title || '')}" placeholder="Например, перевозка / склад №4"></div><div class="field-row"><div class="field"><label for="item-contract">№ договора</label><input id="item-contract" name="contract" maxlength="50" value="${esc(item?.contract || '')}" placeholder="01/26"></div><div class="field"><label for="item-amount">Сумма в месяц, ₸ *</label><input id="item-amount" name="amount" type="number" min="1" step="1" required value="${esc(item?.amount || '')}"></div></div>${item ? `<div class="field"><label for="item-active">Состояние</label><select id="item-active" name="active"><option value="true" ${item.active ? 'selected':''}>Активный</option><option value="false" ${!item.active ? 'selected':''}>В архиве</option></select></div>` : ''}<p class="hint">Изменение суммы действует для будущих начислений. История останется прежней.</p><div class="form-actions"><button class="btn btn-outline" type="button" data-action="close">Отмена</button><button class="btn btn-primary" type="submit">Сохранить</button></div></form>`);
  }
  function invoiceModal(id) {
    const inv = data.invoices.find(i => i.id === id); if (!inv) return;
    const paid = invoicePaid(inv), due = invoiceDue(inv);
    const payments = data.payments.filter(p => p.invoiceId === inv.id).sort((a,b) => b.date.localeCompare(a.date));
    modal(`${esc(clientName(inv.clientId))} · ${esc(monthName(inv.period))}`, `<div class="payment-header"><strong>${esc(invoiceName(inv))}</strong><span>Начислено ${money(inv.amount)} · оплачено ${money(paid)} · остаток ${money(due)}</span></div>${due > 0 ? `<form id="payment-form"><input type="hidden" name="invoiceId" value="${inv.id}"><div class="field-row"><div class="field"><label for="payment-amount">Сумма, ₸ *</label><input id="payment-amount" name="amount" type="number" min="0.01" max="${due}" step="0.01" value="${due}" required></div><div class="field"><label for="payment-date">Дата оплаты *</label><input id="payment-date" name="date" type="date" value="${today()}" required></div></div><div class="field"><label for="payment-note">Примечание</label><input id="payment-note" name="note" maxlength="160" placeholder="Например, перевод на карту"></div><button class="btn btn-primary" type="submit">Записать оплату</button></form>` : `<div class="notice">Счёт оплачен полностью.</div>`}<div class="detail-section"><div class="section-title"><h2>Поступления</h2></div>${payments.length ? payments.map(p => `<div class="payment-record"><div><strong>${money(p.amount)}</strong><small>${esc(fmtDate(p.date))}${p.note ? ` · ${esc(p.note)}` : ''}</small></div><button class="mini-button" data-action="delete-payment" data-id="${p.id}">Удалить</button></div>`).join('') : `<p class="hint">Оплат пока нет.</p>`}</div>`);
  }
  function generate() {
    const active = data.items.filter(i => i.active && data.clients.find(c => c.id === i.clientId)?.active);
    if (!active.length) { toast('Сначала добавьте активного плательщика и счёт.'); return; }
    let count = 0;
    active.forEach(item => { if (data.invoices.some(i => (i.itemId === item.id || i.itemId === `rent:${item.clientId}`) && i.period === period)) return; data.invoices.push({ id:uid(), itemId:item.id, clientId:item.clientId, period, amount:item.amount, dueDate:`${period}-${String(data.dueDay).padStart(2,'0')}`, createdAt:today() }); count++; });
    save(); toast(count ? `Создано начислений: ${count}` : 'Все начисления за этот месяц уже созданы.');
  }
  async function loadFile(file) {
    if (!file) return;
    try {
      const parsed = YetImport.parse(await YetImport.readXlsx(await file.arrayBuffer()));
      pending = { parsed, plan: YetImport.plan(parsed, data) };
      reviewModal();
    } catch (error) {
      toast(/Не нашёл|не файл/.test(error.message) ? error.message : 'Не удалось прочитать файл. Нужен Excel (.xlsx).');
    }
    $('#excel-file').value = '';
  }
  // Фото уменьшается на телефоне: сервер принимает до 4 МБ, а мелкий текст таблицы остаётся читаемым.
  async function shrink(file) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = ''; for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }
  async function scanPhoto(file, id) {
    const response = await fetch('api/scan', { method: 'POST', cache: 'no-store', headers: { 'x-sync-id': id, 'content-type': 'application/json' }, body: JSON.stringify({ image: await shrink(file), mediaType: 'image/jpeg' }) });
    if (!response.ok) throw Error(`Scan ${response.status}`);
    return (await response.json()).scan;
  }
  async function loadPhotos(files) {
    $('#photo-file').value = '';
    if (!files.length) return;
    if (!sync) { toast('Фото читаются только в приложении, открытом по личной ссылке.'); return; }
    let done = 0;
    const progress = () => { const el = $('#scan-progress'); if (el) el.textContent = `Готово ${done} из ${files.length}`; };
    modal('Читаю фото', `<div class="notice">Обычно это занимает до минуты. Не закрывайте приложение.</div><p class="hint" id="scan-progress"></p>`);
    progress();
    const id = await YetSync.idFor(sync.key);
    const results = await Promise.all(files.map(file => scanPhoto(file, id).catch(() => null).finally(() => { done++; progress(); })));
    const warnings = [];
    const sheets = results.flatMap((scan, n) => {
      if (!scan) { warnings.push(`Фото ${n + 1}: не удалось прочитать. Попробуйте ещё раз или снимите ровнее.`); return []; }
      if (scan.kind === 'other') { warnings.push(`Фото ${n + 1}: не похоже на расчёт аренды, света или газа.`); return []; }
      return [YetImport.fromScan(scan, today())];
    });
    let parsed;
    try { parsed = YetImport.parse(sheets); }
    catch { close(); toast(warnings[0] || 'На фото не нашлось таблиц.'); return; }
    const plan = YetImport.plan(parsed, data);
    plan.warnings.unshift(...warnings);
    pending = { parsed, plan, photo: true, extra: warnings };
    reviewModal();
  }
  function reviewTotals() {
    const chosen = pending.plan.rows.filter(r => r.include);
    const total = (kind) => money(sum(chosen.filter(r => r.kind === kind), r => r.amount));
    const el = $('#review-totals');
    if (el) el.innerHTML = Object.entries(YetImport.TITLES).filter(([kind]) => pending.plan.rows.some(r => r.kind === kind)).map(([kind, title]) => `<span>${title}: <b>${total(kind)}</b></span>`).join('') + `<span>Отметите оплаченными: <b>${chosen.filter(r => r.paid).length}</b></span>`;
  }
  function reviewModal() {
    const { plan, parsed } = pending;
    const month = (name, label) => plan.periods[name] ? `<div class="field"><label for="period-${name}">${label}</label><input id="period-${name}" type="month" data-period="${name}" value="${plan.periods[name]}"></div>` : '';
    const clientOptions = (r) => `<option value="">+ Новый</option>` + data.clients.map(c => `<option value="${esc(c.id)}" ${c.id === r.clientId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    const card = (r, n) => `<div class="review-row${r.hints.length ? ' flagged' : ''}"><label class="check"><input type="checkbox" data-row="${n}" data-field="include" ${r.include ? 'checked' : ''}><strong>${esc(r.name)}</strong></label><div class="field-row"><select data-row="${n}" data-field="clientId" aria-label="Плательщик">${clientOptions(r)}</select><input type="number" step="0.01" min="0" inputmode="decimal" data-row="${n}" data-field="amount" value="${r.amount ?? ''}" aria-label="Сумма, ₸"></div><label class="check"><input type="checkbox" data-row="${n}" data-field="paid" ${r.paid ? 'checked' : ''}>Оплачено${r.mark ? ' <em>в файле стоит ✓</em>' : ''}</label>${r.hints.map(h => `<p class="warn">⚠ ${esc(h)}</p>`).join('')}</div>`;
    const groups = Object.entries(YetImport.TITLES).map(([kind, title]) => {
      const rows = plan.rows.map((r, n) => [r, n]).filter(([r]) => r.kind === kind);
      return rows.length ? `<h3>${title} · ${rows.length}</h3>${rows.map(([r, n]) => card(r, n)).join('')}` : '';
    }).join('');
    const flagged = plan.rows.filter(r => r.hints.length).length;
    modal('Проверьте перед сохранением', `<div class="field-row">${parsed.rent ? month('rent', 'Аренда за') : ''}${parsed.electricity || parsed.gas ? month('utility', 'Коммуналка за') : ''}</div><div class="notice">${pending.photo ? 'Цифры прочитаны с фото: сверьте с бумагой хотя бы строки с ⚠. ' : ''}Пока не нажмёте «Сохранить», ничего не меняется.${flagged ? ` Строк с ⚠: ${flagged}.` : ' Расхождений не найдено.'}</div>${plan.warnings.map(w => `<p class="warn">⚠ ${esc(w)}</p>`).join('')}${plan.rows.some(r => r.mark) ? `<button type="button" class="btn btn-light" data-action="tick-marked">Отметить оплаченными все с ✓</button>` : ''}${groups}<div id="review-totals" class="payment-header review-totals"></div><div class="form-actions"><button class="btn btn-outline" type="button" data-action="close">Отмена</button><button class="btn btn-primary" type="button" data-action="apply-file">Сохранить</button></div>`);
    reviewTotals();
  }
  function reviewChange(el) {
    if (el.dataset.period) {
      if (!el.value) return;
      pending.plan = YetImport.plan(pending.parsed, data, { ...pending.plan.periods, [el.dataset.period]: el.value });
      pending.plan.warnings.unshift(...(pending.extra ?? []));
      close(); reviewModal(); return;
    }
    const row = pending.plan.rows[el.dataset.row], field = el.dataset.field;
    row[field] = el.type === 'checkbox' ? el.checked : field === 'amount' ? YetImport.round(el.value) : el.value || null;
    reviewTotals();
  }
  function applyFile() {
    const count = pending.plan.rows.filter(r => r.include && r.amount > 0).length;
    if (!count) { toast('Не выбрано ни одной строки.'); return; }
    const { periods } = pending.plan;
    data = YetImport.apply(data, pending.plan, { today: today() });
    period = periods.rent || periods.utility; view = 'overview'; pending = null;
    close(); save(); toast(`Сохранено начислений: ${count}`);
  }
  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], {type}));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function csv() {
    const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Месяц','Плательщик','Счёт','Договор','Начислено, ₸','Оплачено, ₸','Остаток, ₸','Срок оплаты','Статус']];
    data.invoices.slice().sort((a,b) => a.period.localeCompare(b.period)).forEach(i => rows.push([i.period,clientName(i.clientId),invoiceName(i),data.items.find(x=>x.id===i.itemId)?.contract||'',i.amount,invoicePaid(i),invoiceDue(i),i.dueDate,status(i)[0]]));
    download(`oplata-${today()}.csv`, '\ufeff' + rows.map(r => r.map(quote).join(';')).join('\r\n'), 'text/csv;charset=utf-8');
  }
  function backup() { download(`oplata-backup-${today()}.json`, JSON.stringify(data,null,2), 'application/json'); }
  async function importData(file) {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed?.kind === 'yet-roster') {
        if (!Array.isArray(parsed.rows) || !parsed.rows.every(r => typeof r.tenant === 'string' && typeof r.room === 'string')) throw Error('Invalid roster');
        roster = { file: parsed, tenants: YetPremises.rosterTenants(data, parsed) };
        $('#import-file').value = '';
        rosterModal(); return;
      }
      if (!valid(parsed) || !parsed.clients.every(c => typeof c.id === 'string' && typeof c.name === 'string') || !parsed.items.every(i => typeof i.id === 'string' && typeof i.clientId === 'string' && Number.isFinite(Number(i.amount))) || !parsed.invoices.every(i => typeof i.id === 'string' && typeof i.period === 'string' && Number.isFinite(Number(i.amount))) || !parsed.payments.every(p => typeof p.id === 'string' && typeof p.invoiceId === 'string' && Number.isFinite(Number(p.amount)))) throw Error('Неверный формат');
      if (!confirm('Заменить все текущие данные содержимым резервной копии?')) return;
      data = withSections(parsed); view = 'overview'; period = [currentPeriod(), ...data.invoices.map(i => i.period)].sort().at(-1); save(); toast('Данные восстановлены.');
    } catch { toast('Не удалось загрузить файл. Проверьте резервную копию.'); }
    $('#import-file').value = '';
  }
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-view]'); if (nav) { openPremise = null; view = nav.dataset.view; render(); scrollTo(0,0); return; }
    const b = e.target.closest('[data-action]'); if (!b) return;
    const id = b.dataset.id;
    switch (b.dataset.action) {
      case 'close': close(); openPremise = null; break;
      case 'premise': premiseModal(id); break;
      case 'add-premise': openPremise = null; premiseForm(); break;
      case 'edit-premise': premiseForm(id); break;
      case 'delete-premise': if (confirm('Удалить помещение?')) { data.premises = data.premises.filter(p => p.id !== id); openPremise = null; close(); save(); toast('Помещение удалено.'); } break;
      case 'add-lease': leaseForm(null, openPremise); break;
      case 'client-lease': openPremise = null; leaseForm(null, '', id); break;
      case 'edit-lease': if ($('#card').open && !$('#modal').open) openPremise = null; leaseForm(id); break;
      case 'delete-lease': if (confirm('Удалить запись об аренде? Это нужно только для ошибочных записей.')) { data.leases = data.leases.filter(l => l.id !== id); afterSave('Запись об аренде удалена.'); } break;
      case 'add-building': openPremise = null; buildingForm(); break;
      case 'edit-building': openPremise = null; buildingForm(id); break;
      case 'delete-building': if (confirm('Удалить строение? Помещения и аренда останутся.')) { data.buildings = data.buildings.filter(b => b.id !== id); data.premises.forEach(p => { if (p.buildingId === id) p.buildingId = ''; }); close(); save(); toast('Строение удалено.'); } break;
      case 'suggest-premises': openPremise = null; suggestModal(); break;
      case 'apply-suggested': { const before = data.premises.length; data = YetPremises.addSuggested(data, suggested); close(); save(); toast(`Добавлено помещений: ${data.premises.length - before}`); break; }
      case 'map-room': if (id) premiseModal(id); else { openPremise = null; premiseForm(null, b.dataset.name); } break;
      case 'map-offices': openPremise = null; officesModal(); break;
      case 'focus-tenant': focusTenant = id && id !== focusTenant ? id : null; render(); if (focusTenant) $('#site-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); break;
      case 'list-mode': listMode = id; render(); break;
      case 'load-roster': $('#import-file').click(); break;
      case 'apply-roster': applyRoster(); break;
      case 'generate': generate(); break;
      case 'load-file': $('#excel-file').click(); break;
      case 'load-photos': $('#photo-file').click(); break;
      case 'tick-marked': pending.plan.rows.forEach(r => { if (r.mark && r.include) r.paid = true; }); reviewModal(); break;
      case 'apply-file': applyFile(); break;
      case 'add-client': clientForm(); break;
      case 'edit-client': clientForm(id); break;
      case 'client': openCard(id); break;
      case 'close-card': $('#card').close(); break;
      case 'filter': filter = id; render(); break;
      case 'pay-all': payAll(id); break;
      case 'add-item': itemForm(null,id); break;
      case 'edit-item': itemForm(id); break;
      case 'invoice': invoiceModal(id); break;
      case 'delete-payment': if (confirm('Удалить эту запись об оплате?')) { const invoiceId = data.payments.find(p=>p.id===id)?.invoiceId; data.payments = data.payments.filter(p=>p.id!==id); save(); invoiceModal(invoiceId); toast('Оплата удалена.'); } break;
      case 'backup': backup(); break;
      case 'csv': csv(); break;
      case 'import': $('#import-file').click(); break;
    }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'period-select') { period = e.target.value; render(); }
    if (e.target.id === 'on-date' && e.target.value) { onDate = e.target.value; render(); }
    if (e.target.dataset.suggest !== undefined) { const el = e.target, row = suggested[el.dataset.suggest]; row[el.dataset.field] = el.type === 'checkbox' ? el.checked : el.value ? Number(el.value) : null; }
    if (e.target.id === 'import-file') importData(e.target.files[0]);
    if (roster && e.target.dataset.roster !== undefined) roster.tenants[e.target.dataset.roster].clientId = e.target.value || null;
    if (e.target.id === 'excel-file') loadFile(e.target.files[0]);
    if (e.target.id === 'photo-file') loadPhotos([...e.target.files]);
    if (pending && (e.target.dataset.row !== undefined || e.target.dataset.period)) reviewChange(e.target);
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'client-search') { search = e.target.value; $('#payers').innerHTML = payerList(); }
    if (e.target.id === 'premise-search') { premiseSearch = e.target.value; $('#premises').innerHTML = listMode === 'tenants' ? tenantRows() : premiseRows(); }
  });
  document.addEventListener('submit', e => {
    e.preventDefault(); const form = e.target, f = new FormData(form);
    if (form.getAttribute('id') === 'client-form') {
      let created; const id = f.get('id'); const payload = Object.fromEntries(Object.keys(CLIENT_FIELDS).map(k => [k, String(f.get(k) ?? '').trim()])); if (!payload.name) return;
      if (id) { const old = data.clients.find(c=>c.id===id); if (old) { log(id, old, payload); Object.assign(old, payload, {active:f.get('active')==='true'}); } }
      else { const c={id:uid(),...payload,active:true}; data.clients.push(c); created=c.id; }
      close(); save(); if (created) openCard(created); toast(id ? 'Плательщик обновлён.' : 'Плательщик добавлен. Теперь добавьте счёт.');
    }
    if (form.getAttribute('id') === 'item-form') {
      const id=f.get('id'), amount=Number(f.get('amount'));
      if (!Number.isSafeInteger(amount) || amount <= 0) { toast('Введите целую сумму больше нуля.'); return; }
      const payload={title:String(f.get('title')).trim(),contract:String(f.get('contract')).trim(),amount}; if (!payload.title) return;
      if (id) Object.assign(data.items.find(i=>i.id===id) || {},payload,{active:f.get('active')==='true'});
      else data.items.push({id:uid(),clientId:String(f.get('clientId')),...payload,active:true});
      close(); save(); toast('Ежемесячный счёт сохранён.');
    }
    if (form.getAttribute('id') === 'payment-form') {
      const invoiceId=String(f.get('invoiceId')), inv=data.invoices.find(i=>i.id===invoiceId), amount=Number(f.get('amount')), date=String(f.get('date'));
      if (!inv || !(amount > 0) || YetImport.round(amount) !== amount || amount > invoiceDue(inv) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast('Проверьте сумму и дату оплаты.'); return; }
      data.payments.push({id:uid(),invoiceId,amount,date,note:String(f.get('note')).trim()}); save(); invoiceModal(invoiceId); toast('Оплата записана.');
    }
    if (form.getAttribute('id') === 'building-form') saveBuilding(f);
    if (form.getAttribute('id') === 'premise-form') savePremise(f);
    if (form.getAttribute('id') === 'lease-form') saveLease(f);
    if (form.getAttribute('id') === 'due-form') {
      const day=Number(f.get('dueDay')); if (!Number.isInteger(day)||day<1||day>28) return;
      data.dueDay=day; save(); toast('Срок для новых начислений сохранён.');
    }
  });
  async function loadSharedSeed() {
    const encodedKey = location.hash.match(/^#data=([A-Za-z0-9_-]{43})$/)?.[1];
    if (sync || !encodedKey || data.clients.length) return;
    const bytes = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    try {
      const response = await fetch('seed.enc.json');
      if (!response.ok) throw Error('Seed unavailable');
      const encrypted = await response.json();
      const key = await crypto.subtle.importKey('raw', bytes(encodedKey), 'AES-GCM', false, ['decrypt']);
      const plain = await crypto.subtle.decrypt({name:'AES-GCM', iv:bytes(encrypted.iv)}, key, bytes(encrypted.data));
      const imported = JSON.parse(new TextDecoder().decode(plain));
      if (!valid(imported)) throw Error('Invalid seed');
      data = withSections(imported);
      period = [currentPeriod(), ...data.invoices.map(i => i.period)].sort().at(-1);
      save();
      toast('Реестр загружен.');
    } catch {
      toast('Не удалось открыть данные по ссылке.');
    }
  }
  // Склады на схеме — кнопки: открываются и с клавиатуры.
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.map-room')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
  // Ссылка #roster=<ключ> открывает зашифрованный список арендаторов на проверку.
  async function loadRosterLink() {
    const key = location.hash.match(/^#roster=([A-Za-z0-9_-]{43})$/)?.[1];
    if (!key) return;
    history.replaceState(null, '', location.pathname + location.search);
    // Сначала берём свежие данные из облака, чтобы не завести арендаторов второй раз.
    if (syncing) await syncing.catch(() => {});
    try {
      const response = await fetch('roster.enc.json', { cache: 'no-store' });
      if (!response.ok) throw Error('Roster unavailable');
      const file = await YetSync.decrypt(key, await response.json());
      roster = { file, tenants: YetPremises.rosterTenants(data, file) };
      view = 'premises'; render(); rosterModal();
    } catch { toast('Не удалось открыть список арендаторов по ссылке.'); }
  }
  // Нажатие на затемнение закрывает карточку.
  $('#card').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $('#modal').addEventListener('cancel', () => { openPremise = null; });
  render();
  loadSharedSeed();
  if (sync) {
    storeSync();
    syncNow();
    addEventListener('online', syncNow);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
    setInterval(() => { if (!document.hidden) syncNow(); }, 30000);
  }
  loadRosterLink();
  addEventListener('hashchange', () => { if (location.hash.startsWith('#sync=')) location.reload(); else if (location.hash.startsWith('#roster=')) loadRosterLink(); });
})();
